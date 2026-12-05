import { getAgentByName } from "agents";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { type Context, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { SiteAgent } from "../agents/site-agent";
import { sites, tools } from "../db/schema";
import { isValidSiteId } from "../mcp/site-tools";
import { normaliseSiteUrl, siteIdForOrigin, UrlRejectedError } from "../workflows/agentify-steps/url";
import type { CreateSiteResponse, SiteListItem, SiteResponse, VerifyStatus } from "./types";

type SitesEnv = { Bindings: Env };

export type StartAgentifyResult = Awaited<ReturnType<SiteAgent["startAgentify"]>>;
export type SitesApiDeps = {
  startAgentify(env: Env, siteId: string, url: string): Promise<StartAgentifyResult>;
};

export const defaultSitesApiDeps: SitesApiDeps = {
  async startAgentify(env, siteId, url) {
    const agent = await getAgentByName(env.SiteAgent, siteId);
    return agent.startAgentify(url);
  },
};

export const RECENT_SITES_LIMIT = 20;
/** Tools that count as usable on a site, in the list and on the site page alike. */
const USABLE_STATUSES = ["passed", "unverified_write", "native"] as const satisfies readonly VerifyStatus[];
type UsableStatus = (typeof USABLE_STATUSES)[number];
export const CreateSiteBodySchema = z.object({ url: z.string().trim().min(1).max(2048) });
const READY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const INVALID_URL_MESSAGE = "Enter a valid HTTP or HTTPS website address.";
const START_FAILED_MESSAGE = "Agentify could not start on that site. Try again in a moment.";
const NOT_FOUND_MESSAGE = "Site not found.";

export function siteDisplayName(origin: string): string {
  return new URL(origin).hostname.replace(/^www\./, "");
}

export function mcpUrlFor(requestUrl: string, siteId: string): string {
  return `${new URL(requestUrl).origin}/mcp/${encodeURIComponent(siteId)}`;
}

export function apiError(
  c: Context<SitesEnv>,
  status: ContentfulStatusCode,
  code: string,
  message: string,
  extra?: { reason: string },
) {
  return c.json({ error: { code, message, ...extra } }, status);
}

export function createSitesApi(deps: Partial<SitesApiDeps> = {}): Hono<SitesEnv> {
  const { startAgentify } = { ...defaultSitesApiDeps, ...deps };
  const app = new Hono<SitesEnv>();

  app.onError((_error, c) => apiError(c, 500, "internal", "Something went wrong"));

  app.use("*", async (c, next) => {
    const ip = c.req.header("cf-connecting-ip") ?? "unknown";
    const { success } = await c.env.RL_API.limit({ key: `api:${ip}` });
    if (!success) {
      c.header("retry-after", "60");
      return apiError(c, 429, "rate_limited", "Too many requests. Wait a minute and try again.");
    }
    await next();
  });

  app.post("/", async (c) => {
    const body = CreateSiteBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return apiError(c, 400, "invalid_body", "Enter a website address.");

    let target: ReturnType<typeof normaliseSiteUrl>;
    try {
      target = normaliseSiteUrl(body.data.url);
    } catch (error) {
      if (!(error instanceof UrlRejectedError)) throw error;
      if (error.reason === "private_host") {
        return apiError(c, 400, "blocked_host", "Agentify cannot visit private or local networks.");
      }
      return apiError(c, 400, "invalid_url", INVALID_URL_MESSAGE, { reason: error.reason });
    }

    const { url, origin } = target;
    const siteId = siteIdForOrigin(origin);
    if (!isValidSiteId(siteId)) {
      return apiError(c, 400, "invalid_url", INVALID_URL_MESSAGE, { reason: "invalid" });
    }
    const db = drizzle(c.env.DB);
    const existing = await db
      .select({ status: sites.status, updatedAt: sites.updatedAt })
      .from(sites)
      .where(eq(sites.id, siteId))
      .get();

    if (
      existing &&
      (existing.status === "running" ||
        (existing.status === "ready" && Date.now() - existing.updatedAt.getTime() <= READY_MAX_AGE_MS))
    ) {
      return c.json<CreateSiteResponse>({ siteId, status: existing.status, started: false, existing: true });
    }

    let result: StartAgentifyResult;
    try {
      result = await startAgentify(c.env, siteId, url);
    } catch {
      return apiError(c, 502, "start_failed", START_FAILED_MESSAGE);
    }
    if (!result.ok && result.reason !== "already_running") {
      if (result.reason === "invalid_url") return apiError(c, 400, "invalid_url", INVALID_URL_MESSAGE);
      if (result.reason === "origin_mismatch") {
        return apiError(
          c,
          409,
          "origin_changed",
          "That site now answers from a different address. Submit the new address.",
        );
      }
      return apiError(c, 502, "start_failed", START_FAILED_MESSAGE);
    }

    const now = new Date();
    const running = { url, origin, status: "running", updatedAt: now };
    const insert = db.insert(sites).values({ id: siteId, ...running, createdAt: now });
    // The workflow may already have written a newer status or followed a redirect.
    if (existing) {
      await insert.onConflictDoUpdate({
        target: sites.id,
        set: running,
        setWhere: and(eq(sites.status, existing.status), eq(sites.updatedAt, existing.updatedAt)),
      });
    } else {
      await insert.onConflictDoNothing({ target: sites.id });
    }

    if (!result.ok) {
      return c.json<CreateSiteResponse>({ siteId, status: "running", started: false, existing: true });
    }
    return c.json<CreateSiteResponse>(
      { siteId, status: "running", started: true, runId: result.workflowId },
      201,
    );
  });

  app.get("/", async (c) => {
    const rows = await drizzle(c.env.DB)
      .select({
        id: sites.id,
        url: sites.url,
        origin: sites.origin,
        status: sites.status,
        updatedAt: sites.updatedAt,
        toolCount: count(tools.id),
      })
      .from(sites)
      .leftJoin(tools, and(eq(tools.siteId, sites.id), inArray(tools.verifyStatus, USABLE_STATUSES)))
      .groupBy(sites.id)
      .orderBy(desc(sites.updatedAt), asc(sites.id))
      .limit(RECENT_SITES_LIMIT);

    const recentSites: SiteListItem[] = rows.map(({ updatedAt, ...row }) => ({
      ...row,
      name: siteDisplayName(row.origin),
      updatedAt: updatedAt.getTime(),
    }));
    return c.json({ sites: recentSites });
  });

  app.get("/:siteId", async (c) => {
    const siteId = c.req.param("siteId");
    if (!isValidSiteId(siteId)) return apiError(c, 404, "not_found", NOT_FOUND_MESSAGE);

    const db = drizzle(c.env.DB);
    const site = await db.select().from(sites).where(eq(sites.id, siteId)).get();
    if (!site) return apiError(c, 404, "not_found", NOT_FOUND_MESSAGE);

    const rows = await db
      .select({
        id: tools.id,
        name: tools.name,
        description: tools.description,
        kind: tools.kind,
        source: tools.source,
        verifyStatus: tools.verifyStatus,
        lastVerifiedAt: tools.lastVerifiedAt,
      })
      .from(tools)
      .where(eq(tools.siteId, siteId))
      .orderBy(asc(tools.name));

    return c.json<SiteResponse>({
      site: {
        ...site,
        name: siteDisplayName(site.origin),
        toolCount: rows.filter((tool) => USABLE_STATUSES.includes(tool.verifyStatus as UsableStatus)).length,
        createdAt: site.createdAt.getTime(),
        updatedAt: site.updatedAt.getTime(),
      },
      tools: rows.map(({ lastVerifiedAt, verifyStatus, ...tool }) => ({
        ...tool,
        verifyStatus: verifyStatus as VerifyStatus,
        lastVerifiedAt: lastVerifiedAt?.getTime() ?? null,
      })),
      mcpUrl: mcpUrlFor(c.req.url, siteId),
    });
  });

  app.all("*", (c) => apiError(c, 404, "not_found", NOT_FOUND_MESSAGE));
  return app;
}
