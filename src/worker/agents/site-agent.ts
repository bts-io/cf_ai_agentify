import { Agent, type Connection } from "agents";
import { ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { sites } from "../db/schema";
import type {
  AgentifySummary,
  AgentifyProgress as WorkflowProgress,
} from "../workflows/agentify-steps/types";
import { normaliseSiteUrl, siteIdForOrigin, UrlRejectedError } from "../workflows/agentify-steps/url";
import {
  applyProgress,
  beginRun,
  initialSiteState,
  markRunFailedToStart,
  markRunRunning,
  pushNotice,
  type SiteAgentState,
} from "./state";
import { loadSiteSnapshot } from "./tool-store";
import { toToolSummaries } from "./tools";

const WORKFLOW = "AGENTIFY_WORKFLOW";

const PROGRESS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS site_progress_events (
    run_id TEXT NOT NULL,
    step TEXT NOT NULL,
    event_index INTEGER NOT NULL,
    status TEXT NOT NULL,
    PRIMARY KEY (run_id, step, event_index, status)
  )
`;

/**
 * Shared per-site agent: run state, live progress and the tool list, synced to everyone viewing the site.
 * It has no chat. Each visitor chats with their own SiteChatAgent.
 */
export class SiteAgent extends Agent<Env, SiteAgentState> {
  initialState = initialSiteState("");

  async onStart() {
    this.ctx.storage.sql.exec(PROGRESS_TABLE_SQL);
    if (this.state.site.id !== this.name) {
      this.setState({ ...this.state, site: { ...this.state.site, id: this.name } });
    }
    await this.refreshSiteTools();
  }

  override async onBeforeSubAgent() {
    return new Response("Not found", { status: 404 });
  }

  validateStateChange(_next: SiteAgentState, source: Connection | "server") {
    if (source !== "server") throw new Error("Site agent state is managed by the server");
  }

  async startAgentify(
    url: string,
  ): Promise<{ ok: true; workflowId: string } | { ok: false; reason: string }> {
    let target: ReturnType<typeof normaliseSiteUrl>;
    try {
      target = normaliseSiteUrl(url);
    } catch (error) {
      if (!(error instanceof UrlRejectedError)) throw error;
      return { ok: false, reason: "invalid_url" };
    }
    if (siteIdForOrigin(target.origin) !== this.name) return { ok: false, reason: "invalid_url" };

    const { site } = this.state;
    // The requested URL continues to identify this agent when the crawl follows a redirect.
    const requestedOrigin = site.url ? new URL(site.url).origin : null;
    const run = beginRun(
      { ...this.state, site: { ...site, origin: requestedOrigin ?? site.origin } },
      { url: target.url, now: Date.now() },
    );
    if (!run.ok) return run;
    this.setState({ ...run.state, site: { ...run.state.site, origin: site.origin ?? target.origin } });
    this.ctx.storage.sql.exec("DELETE FROM site_progress_events");

    const { workflowId } = run;
    try {
      await this.runWorkflow(WORKFLOW, { siteId: this.name, url: target.url }, { id: workflowId });
      if (this.state.run.workflowId === workflowId && this.state.run.status === "starting") {
        this.setState(markRunRunning(this.state, workflowId));
      }
      return { ok: true, workflowId };
    } catch (error) {
      if (this.state.run.workflowId === workflowId && this.state.run.status === "starting") {
        const message = error instanceof Error ? error.message : String(error);
        this.setState(markRunFailedToStart(this.state, message, Date.now()));
      }
      return { ok: false, reason: "workflow_start_failed" };
    }
  }

  async onWorkflowProgress(name: string, id: string, progress: unknown) {
    if (name !== WORKFLOW || !this.isActiveRun(id)) return;
    const event = progress as WorkflowProgress;
    if (event?.type !== "agentify.progress" || event.runId !== id || event.siteId !== this.name) return;

    const inserted = this.ctx.storage.sql
      .exec(
        `INSERT OR IGNORE INTO site_progress_events (run_id, step, event_index, status)
       VALUES (?, ?, ?, ?) RETURNING run_id`,
        id,
        event.step,
        event.index ?? -1,
        event.status,
      )
      .toArray();
    if (inserted.length === 0) return;

    const logOnly = event.status === "error" || event.status === "skipped";
    const message =
      logOnly && event.message
        ? `${event.status}: ${event.message}`
        : (event.message ?? (logOnly ? event.status : undefined));
    const next = applyProgress(
      this.state,
      id,
      {
        stage: event.step,
        message,
        pagesDone: event.counts?.pages,
        toolsTotal: event.counts?.toolsTotal,
      },
      event.at,
    );
    if (logOnly) next.progress.message = this.state.progress.message;
    this.setState(next);
  }

  async onWorkflowComplete(name: string, id: string, result?: unknown) {
    if (name !== WORKFLOW || !this.isActiveRun(id)) return;
    const summary = result as AgentifySummary | undefined;
    const { site, records } = await loadSiteSnapshot(this.env.DB, this.name);
    if (!this.isActiveRun(id)) return;
    const now = Date.now();
    const next = applyProgress(
      this.state,
      id,
      {
        stage: "done",
        pagesDone: summary?.pages,
        toolsTested: summary ? summary.passed + summary.failed : undefined,
        toolsPassed: summary?.passed,
      },
      now,
    );
    this.setState({
      ...next,
      site: { ...next.site, origin: site?.origin ?? next.site.origin, status: summary?.status ?? "ready" },
      tools: toToolSummaries(records, now),
    });
  }

  async onWorkflowError(name: string, id: string, error: string) {
    if (name !== WORKFLOW || !this.isActiveRun(id)) return;

    const { url, origin } = this.state.site;
    const now = Date.now();
    if (url && origin) {
      // Normalisation can fail before the workflow has created the site row.
      const failed = { status: "failed", updatedAt: new Date(now) };
      await drizzle(this.env.DB)
        .insert(sites)
        .values({ id: this.name, url, origin, createdAt: failed.updatedAt, ...failed })
        .onConflictDoUpdate({
          target: sites.id,
          set: failed,
          setWhere: ne(sites.status, "failed"),
        });
    }
    if (!this.isActiveRun(id)) return;
    this.setState(applyProgress(this.state, id, { stage: "failed", message: error }, now));
  }

  /** Called by a visitor's chat when a stale tool fails its re-test, so every viewer sees it disabled. */
  async toolFailed(toolName: string, error: string) {
    await this.refreshSiteTools();
    this.setState(
      pushNotice(this.state, {
        id: crypto.randomUUID(),
        level: "warning",
        text: `The tool ${toolName} stopped working and was disabled: ${error}`,
        at: Date.now(),
      }),
    );
  }

  private isActiveRun(id: string): boolean {
    const { workflowId, status } = this.state.run;
    return id === workflowId && (status === "starting" || status === "running");
  }

  private async refreshSiteTools() {
    const { site, records } = await loadSiteSnapshot(this.env.DB, this.name);
    const current = this.state.site;
    const origin =
      site && ["ready", "partial", "blocked"].includes(site.status)
        ? site.origin
        : (current.origin ?? site?.origin ?? null);
    const next = { ...current, origin, url: current.url ?? site?.url ?? null };
    this.setState({ ...this.state, site: next, tools: toToolSummaries(records, Date.now()) });
  }
}
