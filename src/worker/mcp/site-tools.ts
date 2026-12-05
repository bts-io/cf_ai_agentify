import { fromJsonSchema, type JsonSchemaType, McpServer } from "@modelcontextprotocol/server";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/server/validators/cf-worker";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { sites, tools } from "../db/schema";
import { type McpToolDefinition, recipeToMcpTool, WRITE_APPROVAL_NOTE } from "../recipes/mcp-tool";
import { type BrowserDriver, type RunResult, runRecipe } from "../recipes/runner";
import { type JsonSchemaObject, type RecipeInput, RecipeSchema } from "../recipes/schema";
import { isWebMcpRef, runWebMcpTool, type WebMcpRef } from "../recipes/webmcp-run";

export const MCP_MAX_OUTPUT_BYTES = 16_384;
export const MCP_TOOL_CACHE_TTL_MS = 30_000;
export const SITE_NOT_FOUND_CODE = -32001;
export const RATE_LIMITED_CODE = -32029;
export const PUBLIC_HOSTNAME = "agentify.h1n054ur.dev";
export const SITE_ID_HEADER = "x-agentify-site-id";

export type McpToolRow = {
  name: string;
  kind: "read" | "write";
  recipe: unknown;
  verifyStatus: string;
  description?: string;
  inputSchema?: unknown;
};

export type SiteSnapshot = {
  site: { id: string; url: string; origin: string; status: string };
  tools: McpToolRow[];
};

export type SelectedTool = {
  def: McpToolDefinition;
  recipe: RecipeInput | WebMcpRef;
  kind: McpToolRow["kind"];
};
export type RunTool = (recipe: RecipeInput | WebMcpRef, input: unknown, origin: string) => Promise<RunResult>;
export type RateLimiter = { limit(options: { key: string }): Promise<{ success: boolean }> };

export function isValidSiteId(id: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,252}$/.test(id);
}

export function mcpPath(siteId: string): string {
  return `/mcp/${siteId}`;
}

export function sitePageUrl(origin: string, siteId: string): string {
  return `${origin}/sites/${encodeURIComponent(siteId)}`;
}

export function selectMcpTools(rows: McpToolRow[]): SelectedTool[] {
  const selected = new Map<string, SelectedTool>();
  for (const row of rows) {
    if (row.verifyStatus === "native" && isWebMcpRef(row.recipe) && !selected.has(row.name)) {
      // A tool the page declares itself. It runs in the page through WebMCP.
      const schema = row.inputSchema;
      const readOnly = row.kind === "read";
      selected.set(row.name, {
        def: {
          name: row.name,
          description: readOnly ? (row.description ?? "") : `${row.description ?? ""} ${WRITE_APPROVAL_NOTE}`,
          inputSchema:
            schema && typeof schema === "object" && !Array.isArray(schema)
              ? (schema as JsonSchemaObject)
              : { type: "object", properties: {} },
          annotations: { readOnlyHint: readOnly, openWorldHint: true },
        },
        recipe: row.recipe,
        kind: row.kind,
      });
      continue;
    }
    if (row.verifyStatus !== "passed") continue;
    const parsed = RecipeSchema.safeParse(row.recipe);
    if (!parsed.success || selected.has(parsed.data.name)) continue;

    const recipe = row.recipe as RecipeInput;
    const kind = row.kind === "write" || parsed.data.kind === "write" ? "write" : "read";
    selected.set(parsed.data.name, { def: recipeToMcpTool(recipe), recipe, kind });
  }
  return Array.from(selected.values()).sort((a, b) => (a.def.name < b.def.name ? -1 : 1));
}

function textContent(text: string) {
  return [{ type: "text" as const, text }];
}

export function writeRefusal(origin: string, siteId: string, name: string) {
  const siteUrl = sitePageUrl(origin, siteId);
  return {
    isError: true,
    content: textContent(
      `This tool changes something on the site, so it only runs from the Agentify chat, where you approve it first. Open ${siteUrl} and ask the site agent to run ${name}.`,
    ),
    structuredContent: { refused: true, reason: "approval_required", siteUrl },
  };
}

const encoder = new TextEncoder();

export function capText(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (encoder.encode(text).length <= maxBytes) return { text, truncated: false };

  const marker = `\n[output truncated at ${maxBytes} bytes]`;
  let remainingBytes = maxBytes - encoder.encode(marker).length;
  if (remainingBytes < 0) return { text: "", truncated: true };

  let end = 0;
  for (const character of text) {
    if (character.length === 1 && character >= "\uD800" && character <= "\uDFFF") break;
    remainingBytes -= encoder.encode(character).length;
    if (remainingBytes < 0) break;
    end += character.length;
  }
  return { text: text.slice(0, end) + marker, truncated: true };
}

export function formatRunResult(result: RunResult, maxBytes = MCP_MAX_OUTPUT_BYTES) {
  if (result.ok) {
    const { text, truncated } = capText(JSON.stringify(result.data), maxBytes);
    const content = textContent(text);
    return truncated ? { content } : { content, structuredContent: result.data };
  }

  const { code, message, step, issues } = result.error;
  return {
    isError: true,
    content: textContent(capText(`${code}: ${message}`, maxBytes).text),
    structuredContent: {
      error: {
        code,
        message,
        ...(step === undefined ? {} : { step }),
        ...(issues === undefined ? {} : { issues }),
      },
    },
  };
}

type JsonRpcId = string | number | null;

export function jsonRpcErrorResponse(
  status: number,
  code: number,
  message: string,
  id: JsonRpcId,
  data?: unknown,
  headers?: HeadersInit,
): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message, data } }, { status, headers });
}

export function siteNotFoundResponse(siteId: string, id: JsonRpcId): Response {
  return jsonRpcErrorResponse(404, SITE_NOT_FOUND_CODE, `Unknown site: ${siteId}`, id, { siteId });
}

export async function readJsonRpcId(request: Request): Promise<JsonRpcId> {
  try {
    const body: unknown = await request.clone().json();
    if (body === null || typeof body !== "object" || !("id" in body)) return null;
    const { id } = body;
    return typeof id === "string" || typeof id === "number" ? id : null;
  } catch {
    return null;
  }
}

export async function checkMcpRateLimit(limiter: RateLimiter, request: Request): Promise<Response | null> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await limiter.limit({ key: `mcp:${ip}` });
  if (success) return null;
  return jsonRpcErrorResponse(
    429,
    RATE_LIMITED_CODE,
    "Rate limit exceeded",
    await readJsonRpcId(request),
    undefined,
    {
      "retry-after": "60",
    },
  );
}

export function siteRunTool(makeDriver: () => BrowserDriver): RunTool {
  return (recipe, input, origin) =>
    isWebMcpRef(recipe)
      ? runWebMcpTool(recipe, (input ?? {}) as Record<string, unknown>, makeDriver(), {
          origin,
          kind: "read",
        })
      : runRecipe(recipe, input, makeDriver(), { origin, maxOutputBytes: MCP_MAX_OUTPUT_BYTES });
}

export function createSiteServer({
  snapshot,
  origin,
  run,
}: {
  snapshot: SiteSnapshot;
  origin: string;
  run: RunTool;
}): McpServer {
  const { site } = snapshot;
  const page = sitePageUrl(origin, site.id);
  const instructions = `Tools inferred from ${site.url}. Read tools run live in a headless browser. Tools that change data are listed but only run from the Agentify chat at ${page}, after a person approves them.`;
  const server = new McpServer(
    { name: "agentify", version: "0.1.0" },
    { instructions, capabilities: { tools: {} } },
  );
  const validator = new CfWorkerJsonSchemaValidator();
  for (const { def, recipe, kind } of selectMcpTools(snapshot.tools)) {
    const description =
      kind === "write"
        ? `${def.description} Run it from the Agentify chat at ${sitePageUrl(origin, site.id)}.`
        : def.description;
    server.registerTool(
      def.name,
      {
        description,
        inputSchema: fromJsonSchema(def.inputSchema as JsonSchemaType, validator),
        annotations: def.annotations,
      },
      async (args) => {
        if (kind === "write") return writeRefusal(origin, site.id, def.name);
        try {
          return formatRunResult(await run(recipe, args, site.origin));
        } catch {
          return { isError: true, content: textContent("Tool run failed.") };
        }
      },
    );
  }
  return server;
}

export async function loadSiteSnapshot(db: D1Database, siteId: string): Promise<SiteSnapshot | null> {
  const database = drizzle(db, { casing: "snake_case" });
  const [[site], rows] = await database.batch([
    database
      .select({ id: sites.id, url: sites.url, origin: sites.origin, status: sites.status })
      .from(sites)
      .where(eq(sites.id, siteId))
      .limit(1),
    database
      .select({
        name: tools.name,
        kind: tools.kind,
        recipe: tools.recipe,
        verifyStatus: tools.verifyStatus,
        description: tools.description,
        inputSchema: tools.inputSchema,
      })
      .from(tools)
      .where(eq(tools.siteId, siteId)),
  ]);
  return site ? { site, tools: rows } : null;
}

type LoadSite = (siteId: string) => Promise<SiteSnapshot | null>;
type CacheEntry = { promise: ReturnType<LoadSite>; expiresAt: number };

export class SiteToolCache {
  #entries = new Map<string, CacheEntry>();
  #ttlMs: number;
  #now: () => number;

  constructor(
    private readonly load: LoadSite,
    { ttlMs = MCP_TOOL_CACHE_TTL_MS, now = Date.now } = {},
  ) {
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  get(siteId: string): Promise<SiteSnapshot | null> {
    const cached = this.#entries.get(siteId);
    if (cached && this.#now() < cached.expiresAt) return cached.promise;

    const entry: CacheEntry = { promise: this.load(siteId), expiresAt: Infinity };
    this.#entries.set(siteId, entry);
    const forget = () => {
      if (this.#entries.get(siteId) === entry) this.#entries.delete(siteId);
    };
    entry.promise.then((snapshot) => {
      if (snapshot) entry.expiresAt = this.#now() + this.#ttlMs;
      else forget();
    }, forget);
    return entry.promise;
  }

  invalidate(): void {
    this.#entries.clear();
  }
}
