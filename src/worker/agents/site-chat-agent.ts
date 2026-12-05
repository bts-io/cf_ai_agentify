import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import { launch, type SessionlessBrowser } from "@cloudflare/playwright";
import {
  type Connection,
  type ConnectionContext,
  getAgentByName,
  getCurrentAgent,
  type Schedule,
} from "agents";
import {
  convertToModelMessages,
  type GenerateTextOnFinishCallback,
  isStepCount,
  pruneMessages,
  streamText,
  type ToolSet,
  tool,
} from "ai";
import { createWorkersAI } from "workers-ai-provider";
import { z } from "zod";
import { parseChatInstanceName } from "../api/visitor";
import { kitesurfDriver } from "../recipes/kitesurf";
import { runRecipe } from "../recipes/runner";
import { RecipeSchema } from "../recipes/schema";
import { isWebMcpRef, runWebMcpTool } from "../recipes/webmcp-run";
import { singleDeltaAi } from "./ai-stream";
import { APPROVAL_TTL_MS, APPROVALS_TABLE_SQL, PendingWriteApprovals, sqlApprovalStore } from "./approvals";
import { BrowserSessionHolder } from "./browser-session";
import { applyNote, NOTES_TABLE_SQL, type Note } from "./notes";
import { buildSystemPrompt } from "./prompt";
import { allowChatMessage, clientIp, parseChatFrame, rateLimitedFrame } from "./rate-limit";
import { pendingApprovalsFromMessages, type SiteChatState } from "./state";
import { d1SiteToolWriter, loadSiteSnapshot } from "./tool-store";
import {
  buildSiteTools,
  recordStreamApprovals,
  type SiteToolDeps,
  type SiteToolRecord,
  toToolSummaries,
} from "./tools";

const CHAT_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
const IDLE_SWEEP_KEY = "site-chat:idle-sweep";

type ChatConnectionState = { ip?: string | null };

function siteModel(env: Env) {
  return createWorkersAI({
    binding: singleDeltaAi(env.AI),
    gateway: { id: env.AI_GATEWAY_ID, skipCache: false },
  })("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
}

/**
 * One visitor's chat with one site, named `${siteId}.${visitorId}`. Chat history, pending write approvals
 * and remembered notes live here so no visitor can read or decide another visitor's chat. Site run state
 * and progress stay on the shared SiteAgent.
 */
export class SiteChatAgent extends AIChatAgent<Env, SiteChatState> {
  // The instance name carries the visitor id, which the browser only holds in an HttpOnly cookie.
  static options = { sendIdentityOnConnect: false };

  initialState: SiteChatState = { pendingApprovals: [] };
  maxPersistedMessages = 200;

  private pendingSync = 0;
  private readonly approvals = new PendingWriteApprovals(sqlApprovalStore(this.ctx.storage.sql), Date.now);
  private readonly browser = new BrowserSessionHolder<SessionlessBrowser>({
    connect: () => launch(this.env.BROWSER, { browser: "kitesurf" }),
    allowConnect: async (ip) =>
      (await this.env.RL_BROWSER.limit({ key: `browser:${ip ?? "unknown"}` })).success,
    now: Date.now,
    scheduleCheck: async (seconds) => {
      await this.schedule(seconds, "closeIdleBrowser");
    },
  });

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const inner = this.onMessage.bind(this);
    this.onMessage = async (connection, message) => {
      const frame = parseChatFrame(message);
      if (frame?.type === "cf_agent_use_chat_request") {
        if (typeof frame.id !== "string") return;
        const { ip } = (connection.state ?? {}) as ChatConnectionState;
        if (!(await allowChatMessage(this.env.RL_API, ip ?? null))) {
          connection.send(rateLimitedFrame(frame.id));
          return;
        }
      }
      if (frame?.type === "cf_agent_tool_result") return;
      if (frame?.type === "cf_agent_tool_approval") {
        if (typeof frame.toolCallId !== "string" || typeof frame.approved !== "boolean") return;
        if (!this.approvals.decide(frame.toolCallId, frame.approved)) return;
        await inner(connection, message);
        await this.syncPendingApprovals();
        return;
      }

      return inner(connection, message);
    };
  }

  async onStart() {
    this.ctx.storage.sql.exec(NOTES_TABLE_SQL);
    this.ctx.storage.sql.exec(APPROVALS_TABLE_SQL);
    await this.expireWriteApprovals();
  }

  override async onBeforeSubAgent() {
    return new Response("Not found", { status: 404 });
  }

  onConnect(connection: Connection, ctx: ConnectionContext) {
    connection.setState({ ip: clientIp(ctx.request.headers) });
  }

  validateStateChange(_next: SiteChatState, source: Connection | "server") {
    if (source !== "server") throw new Error("Chat state is managed by the server");
  }

  async onChatMessage(_onFinish: GenerateTextOnFinishCallback<ToolSet>, options?: OnChatMessageOptions) {
    await this.rescheduleIdleSweep();
    const { connection } = getCurrentAgent();
    const { ip } = (connection?.state ?? {}) as ChatConnectionState;
    const { site, records, recipes } = await loadSiteSnapshot(this.env.DB, this.siteId);
    const summaries = toToolSummaries(records, Date.now());
    const { tools, approvalForCall, recordApproval } = buildSiteTools(
      records,
      this.toolDeps(site?.origin ?? null, recipes, ip ?? null, records),
    );
    await this.syncPendingApprovals();
    let rememberName = "remember";
    for (let suffix = 2; Object.hasOwn(tools, rememberName); suffix++) rememberName = `remember_${suffix}`;

    const messages = pruneMessages({
      messages: await convertToModelMessages(this.messages),
      toolCalls: "before-last-2-messages",
    });
    const result = streamText({
      model: siteModel(this.env),
      system: buildSystemPrompt({
        site: { url: site?.url ?? null, title: null },
        tools: summaries,
        notes: this.listNotes().map((note) => note.text),
        rememberName,
      }),
      messages,
      tools: { ...tools, [rememberName]: this.rememberTool() },
      toolApproval: ({ toolCall }) => approvalForCall(toolCall.toolName),
      experimental_transform: recordStreamApprovals(recordApproval, async () => {
        const expiresAt = Math.ceil((Date.now() + APPROVAL_TTL_MS) / 1000) * 1000;
        await this.schedule(new Date(expiresAt), "expireWriteApprovals");
      }),
      stopWhen: isStepCount(6),
      abortSignal: options?.abortSignal,
    });
    return result.toUIMessageStreamResponse();
  }

  protected onChatResponse() {
    return this.syncPendingApprovals();
  }

  async expireWriteApprovals() {
    this.ctx.storage.sql.exec(
      "DELETE FROM site_write_approvals WHERE created_at <= ?",
      Date.now() - APPROVAL_TTL_MS,
    );
    await this.syncPendingApprovals();
  }

  async closeIdleBrowser() {
    await this.browser.closeIfIdle();
  }

  async sweepIdleChat(_payload: unknown, schedule: Schedule<unknown>) {
    await this.ctx.blockConcurrencyWhile(async () => {
      const currentId = await this.ctx.storage.get<string>(IDLE_SWEEP_KEY);
      if (currentId === schedule.id) await this.destroy();
    });
  }

  private async rescheduleIdleSweep() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const previousId = await this.ctx.storage.get<string>(IDLE_SWEEP_KEY);
      if (previousId) await this.cancelSchedule(previousId);
      const expiresAt = Math.ceil((Date.now() + CHAT_IDLE_MS) / 1000) * 1000;
      const schedule = await this.schedule(new Date(expiresAt), "sweepIdleChat");
      await this.ctx.storage.put(IDLE_SWEEP_KEY, schedule.id);
    });
  }

  private get siteId(): string {
    const parsed = parseChatInstanceName(this.name);
    if (!parsed) throw new Error("Chat instance name is not bound to a site and visitor");
    return parsed.siteId;
  }

  private async syncPendingApprovals() {
    const sync = ++this.pendingSync;
    const calls = pendingApprovalsFromMessages(this.messages);
    const valid = await Promise.all(calls.map((call) => this.approvals.isPending(call)));
    if (sync === this.pendingSync) {
      this.setState({ ...this.state, pendingApprovals: calls.filter((_, index) => valid[index]) });
    }
  }

  private listNotes(): Note[] {
    return this.sql<{ id: number; text: string; createdAt: number }>`
      SELECT id, text, created_at AS createdAt FROM site_notes ORDER BY created_at, id
    `;
  }

  private rememberTool() {
    return tool({
      description: "Save a short, useful fact about this site for later visits.",
      inputSchema: z.object({ fact: z.string() }),
      execute: ({ fact }) =>
        this.ctx.storage.transactionSync(() => {
          const now = Date.now();
          const note = applyNote(this.listNotes(), fact, now);
          if (!note.ok) return note;
          for (const id of note.evictIds) this.sql`DELETE FROM site_notes WHERE id = ${id}`;
          this.sql`INSERT INTO site_notes (text, created_at) VALUES (${note.text}, ${now})`;
          return { ok: true };
        }),
    });
  }

  private async reportToolFailed(toolName: string, error: string) {
    try {
      const site = await getAgentByName(this.env.SiteAgent, this.siteId);
      await site.toolFailed(toolName, error);
    } catch (failure) {
      console.warn("Could not report a failed tool to the site agent", failure);
    }
  }

  private toolDeps(
    origin: string | null,
    recipes: ReadonlyMap<string, string>,
    ip: string | null,
    records: readonly SiteToolRecord[] = [],
  ): SiteToolDeps<SessionlessBrowser> {
    const kindOf = (recipe: unknown) => records.find((record) => record.recipe === recipe)?.kind ?? "read";
    const run: SiteToolDeps<SessionlessBrowser>["runner"]["run"] = (recipe, input, browser) =>
      this.browser.use(browser, async () => {
        if (!origin) return { ok: false, error: "Site origin is unavailable" };
        try {
          const driver = kitesurfDriver(this.env.BROWSER, { browser });
          const result = isWebMcpRef(recipe)
            ? await runWebMcpTool(recipe, input, driver, { origin, kind: kindOf(recipe) })
            : await runRecipe(RecipeSchema.parse(recipe), input, driver, { origin });
          return result.ok ? result : { ok: false, error: result.error.message };
        } finally {
          if (!browser.isConnected()) this.browser.invalidate(browser);
        }
      });
    return {
      approvals: this.approvals,
      runner: { run, verify: run },
      store: d1SiteToolWriter(this.env.DB, recipes),
      getBrowser: () => this.browser.acquire(ip),
      now: Date.now,
      onToolFailed: (failed, error) => {
        this.ctx.waitUntil(this.reportToolFailed(failed.name, error));
      },
    };
  }
}
