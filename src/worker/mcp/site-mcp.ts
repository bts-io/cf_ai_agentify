import { DurableObject } from "cloudflare:workers";
import { localhostAllowedHostnames } from "@modelcontextprotocol/server";
import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import { kitesurfDriver } from "../recipes/kitesurf";
import {
  checkMcpRateLimit,
  createSiteServer,
  isValidSiteId,
  loadSiteSnapshot,
  mcpPath,
  PUBLIC_HOSTNAME,
  readJsonRpcId,
  SITE_ID_HEADER,
  SiteToolCache,
  siteNotFoundResponse,
  siteRunTool,
} from "./site-tools";

export async function handleMcpRoute(request: Request, env: Env, siteId: string): Promise<Response> {
  if (!isValidSiteId(siteId)) return siteNotFoundResponse(siteId, await readJsonRpcId(request));

  const limited = await checkMcpRateLimit(env.RL_API, request);
  if (limited) return limited;

  const forwarded = new Request(request);
  forwarded.headers.set(SITE_ID_HEADER, siteId);
  return env.SiteMcp.getByName(siteId).fetch(forwarded);
}

export class SiteMcp extends DurableObject<Env> {
  #cache = new SiteToolCache((siteId) => loadSiteSnapshot(this.env.DB, siteId));
  #handler?: StatelessMcpHandler;
  #run = siteRunTool(() => kitesurfDriver(this.env.BROWSER));

  async fetch(request: Request): Promise<Response> {
    const siteId = request.headers.get(SITE_ID_HEADER) ?? "";
    if (!isValidSiteId(siteId) || !(await this.#cache.get(siteId))) {
      return siteNotFoundResponse(siteId, await readJsonRpcId(request));
    }

    this.#handler ??= createMcpHandler(
      async ({ requestInfo }) => {
        const snapshot = await this.#cache.get(siteId);
        if (!snapshot) throw new Error("Site disappeared");
        const origin = requestInfo ? new URL(requestInfo.url).origin : `https://${PUBLIC_HOSTNAME}`;
        return createSiteServer({ snapshot, origin, run: this.#run });
      },
      {
        route: mcpPath(siteId),
        allowedHostnames: [PUBLIC_HOSTNAME, ...localhostAllowedHostnames()],
        maxSubscriptions: 16,
      },
    );
    return this.#handler.fetch(request);
  }

  async toolsChanged(): Promise<void> {
    this.#cache.invalidate();
    this.#handler?.notify.toolsChanged();
  }
}
