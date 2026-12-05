import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { createSitesApi, type StartAgentifyResult } from "../../src/worker/api/sites";
import { sites, tools } from "../../src/worker/db/schema";

export const db = drizzle(env.DB);

export async function clearSites() {
  await env.DB.prepare("DELETE FROM tools").run();
  await env.DB.prepare("DELETE FROM sites").run();
}

export async function seedSite(
  id: string,
  origin: string,
  status: string,
  updatedAt: number,
  url: string = `${origin}/`,
) {
  await db.insert(sites).values({
    id,
    url,
    origin,
    status,
    createdAt: new Date(updatedAt - 1000),
    updatedAt: new Date(updatedAt),
  });
}

export async function seedTool(
  siteId: string,
  name: string,
  verifyStatus: string,
  kind: "read" | "write" = "read",
  lastVerifiedAt: number | null = null,
) {
  await db.insert(tools).values({
    id: `${siteId}:${name}`,
    siteId,
    name,
    description: `${name} description`,
    kind,
    source: verifyStatus === "native" ? "webmcp" : "inferred",
    recipe: { name, secret: "recipe-internal" },
    inputSchema: { type: "object" },
    lastVerifiedAt: lastVerifiedAt === null ? null : new Date(lastVerifiedAt),
    verifyStatus,
  });
}

export function fakeLimiter(success = true) {
  const keys: string[] = [];
  return {
    keys,
    limit: async ({ key }: { key: string }) => {
      keys.push(key);
      return { success };
    },
  };
}

export function fakeStarter(result: StartAgentifyResult | Error = { ok: true, workflowId: "unused-r1" }) {
  const calls: { siteId: string; url: string }[] = [];
  return {
    calls,
    startAgentify: async (_env: Env, siteId: string, url: string): Promise<StartAgentifyResult> => {
      calls.push({ siteId, url });
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

export function buildApp(starter = fakeStarter(), limiter = fakeLimiter()) {
  const app = new Hono<{ Bindings: Env }>().route(
    "/api/sites",
    createSitesApi({ startAgentify: starter.startAgentify }),
  );
  const testEnv = { ...env, RL_API: limiter } as unknown as Env;
  return {
    starter,
    limiter,
    request: async (path: string, init?: RequestInit, ip = "203.0.113.7"): Promise<Response> =>
      app.request(
        path.startsWith("https://") ? path : `https://agentify.test${path}`,
        { ...init, headers: { "cf-connecting-ip": ip, ...(init?.headers ?? {}) } },
        testEnv,
      ),
  };
}

export function postJson(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

/** Loose JSON reader for assertions on response bodies. */
export async function readJson(res: Response) {
  return (await res.json()) as {
    siteId: string;
    error: { code: string };
    sites: { id: string }[];
  } & Record<string, unknown>;
}
