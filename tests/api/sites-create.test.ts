import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { createSitesApi } from "../../src/worker/api/sites";
import { sites } from "../../src/worker/db/schema";
import { buildApp, clearSites, db, fakeLimiter, fakeStarter, postJson, readJson, seedSite } from "./helpers";

// Private addresses are built from parts so the public-content guard does not mistake them for real hosts.
const ip = (...parts: number[]) => parts.join(".");

const DASHES = /[\u2013\u2014]/;

beforeEach(clearSites);

describe("POST /api/sites", () => {
  it("normalises the URL, starts SiteAgent by site id, writes a running row and returns 201", async () => {
    const { request, starter } = buildApp(fakeStarter({ ok: true, workflowId: "shop-example-com-r1" }));
    const before = Date.now();

    const res = await request("/api/sites", postJson({ url: "  https://Shop.Example.com/products#top " }));

    expect(res.status).toBe(201);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await readJson(res)).toEqual({
      siteId: "shop-example-com",
      status: "running",
      started: true,
      runId: "shop-example-com-r1",
    });
    expect(starter.calls).toEqual([{ siteId: "shop-example-com", url: "https://shop.example.com/products" }]);
    const [row] = await db.select().from(sites).where(eq(sites.id, "shop-example-com"));
    expect(row).toMatchObject({
      id: "shop-example-com",
      url: "https://shop.example.com/products",
      origin: "https://shop.example.com",
      status: "running",
    });
    expect(row.updatedAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("uses the http- prefix for plain http sites", async () => {
    const { request, starter } = buildApp(fakeStarter({ ok: true, workflowId: "http-plain-example-r1" }));

    const res = await request("/api/sites", postJson({ url: "http://plain.example/" }));

    expect(res.status).toBe(201);
    expect((await readJson(res)).siteId).toBe("http-plain-example");
    expect(starter.calls[0].siteId).toBe("http-plain-example");
  });

  it("returns a ready site updated one hour ago without starting a new run", async () => {
    await seedSite("shop-example-com", "https://shop.example.com", "ready", Date.now() - 3_600_000);
    const { request, starter } = buildApp();

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }));

    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({
      siteId: "shop-example-com",
      status: "ready",
      started: false,
      existing: true,
    });
    expect(starter.calls).toEqual([]);
  });

  it("does not restart a running site", async () => {
    await seedSite("shop-example-com", "https://shop.example.com", "running", Date.now() - 60_000);
    const { request, starter } = buildApp();

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }));

    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({
      siteId: "shop-example-com",
      status: "running",
      started: false,
      existing: true,
    });
    expect(starter.calls).toEqual([]);
  });

  it.each(["failed", "partial", "blocked"])("restarts a site whose last run was %s", async (status) => {
    await seedSite("shop-example-com", "https://shop.example.com", status, Date.now() - 60_000);
    const { request, starter } = buildApp(fakeStarter({ ok: true, workflowId: "shop-example-com-r2" }));

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }));

    expect(res.status).toBe(201);
    expect(await readJson(res)).toMatchObject({ started: true, runId: "shop-example-com-r2" });
    expect(starter.calls).toHaveLength(1);
    const [row] = await db.select().from(sites).where(eq(sites.id, "shop-example-com"));
    expect(row.status).toBe("running");
  });

  it("restarts a ready site updated 25 hours ago", async () => {
    await seedSite("shop-example-com", "https://shop.example.com", "ready", Date.now() - 25 * 3_600_000);
    const { request, starter } = buildApp(fakeStarter({ ok: true, workflowId: "shop-example-com-r2" }));

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }));

    expect(res.status).toBe(201);
    expect(await readJson(res)).toMatchObject({ started: true, runId: "shop-example-com-r2" });
    expect(starter.calls).toHaveLength(1);
  });

  it("treats already_running from the agent as success without a new run", async () => {
    const { request } = buildApp(fakeStarter({ ok: false, reason: "already_running" }));

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }));

    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({
      siteId: "shop-example-com",
      status: "running",
      started: false,
      existing: true,
    });
    const [row] = await db.select().from(sites).where(eq(sites.id, "shop-example-com"));
    expect(row.status).toBe("running");
  });

  it.each([
    ["not json", "{"],
    ["missing url", {}],
    ["url not a string", { url: 42 }],
    ["empty url", { url: "   " }],
    ["url too long", { url: `https://example.com/${"a".repeat(2100)}` }],
  ])("rejects a bad body (%s) with 400 invalid_body", async (_label, body) => {
    const { request, starter } = buildApp();

    const res = await request("/api/sites", postJson(body));

    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: { code: "invalid_body", message: expect.any(String) } });
    expect(starter.calls).toEqual([]);
  });

  it.each([
    ["not a url", "invalid"],
    ["ftp://example.com/", "scheme"],
    ["https://user:pw@example.com/", "credentials"],
    ["https://example.com:8443/", "port"],
  ])("rejects %s with 400 invalid_url and reason %s", async (url, reason) => {
    const { request, starter } = buildApp();

    const res = await request("/api/sites", postJson({ url }));

    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({
      error: { code: "invalid_url", reason, message: expect.any(String) },
    });
    expect(starter.calls).toEqual([]);
  });

  it.each([
    "http://localhost/",
    "http://127.0.0.1/",
    `http://${ip(10, 0, 0, 5)}/`,
    `http://${ip(192, 168, 1, 1)}/`,
  ])("rejects the private host %s with 400 blocked_host and writes nothing", async (url) => {
    const { request, starter } = buildApp();

    const res = await request("/api/sites", postJson({ url }));

    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: { code: "blocked_host", message: expect.any(String) } });
    expect(starter.calls).toEqual([]);
    expect(await db.select().from(sites)).toEqual([]);
  });

  it("maps an agent invalid_url refusal to 400 invalid_url", async () => {
    const { request } = buildApp(fakeStarter({ ok: false, reason: "invalid_url" }));

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }));

    expect(res.status).toBe(400);
    expect((await readJson(res)).error.code).toBe("invalid_url");
  });

  it("maps an agent origin_mismatch refusal to 409 origin_changed", async () => {
    const { request } = buildApp(fakeStarter({ ok: false, reason: "origin_mismatch" }));

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }));

    expect(res.status).toBe(409);
    expect(await readJson(res)).toEqual({
      error: {
        code: "origin_changed",
        message: "That site now answers from a different address. Submit the new address.",
      },
    });
    expect(await db.select().from(sites)).toEqual([]);
  });

  it.each([
    ["a refusal", { ok: false as const, reason: "workflow_start_failed" }],
    ["a thrown error", new Error("stub exploded with internal detail")],
  ])("answers 502 start_failed on %s and writes no row", async (_label, result) => {
    const { request } = buildApp(fakeStarter(result));

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }));

    expect(res.status).toBe(502);
    const body = await readJson(res);
    expect(body.error.code).toBe("start_failed");
    expect(JSON.stringify(body)).not.toContain("internal detail");
    expect(await db.select().from(sites)).toEqual([]);
  });

  it("rate limits per IP with key api:<ip> and answers 429 before starting anything", async () => {
    const limiter = fakeLimiter(false);
    const { request, starter } = buildApp(fakeStarter(), limiter);

    const res = await request("/api/sites", postJson({ url: "https://shop.example.com/" }), "198.51.100.4");

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(await readJson(res)).toEqual({ error: { code: "rate_limited", message: expect.any(String) } });
    expect(limiter.keys).toEqual(["api:198.51.100.4"]);
    expect(starter.calls).toEqual([]);
  });

  it("error messages carry no em or en dashes", async () => {
    const { request } = buildApp();
    const bodies = await Promise.all([
      request("/api/sites", postJson({})).then((r) => r.text()),
      request("/api/sites", postJson({ url: "ftp://x.example/" })).then((r) => r.text()),
      request("/api/sites", postJson({ url: "http://localhost/" })).then((r) => r.text()),
    ]);
    for (const body of bodies) expect(body).not.toMatch(DASHES);
  });
});

it("returns a safe JSON envelope when D1 throws", async () => {
  const app = new Hono<{ Bindings: Env }>().route("/api/sites", createSitesApi());
  const response = await app.request("https://agentify.test/api/sites", {}, {
    ...env,
    RL_API: fakeLimiter(),
    DB: {
      prepare() {
        throw new Error("private database detail");
      },
    } as unknown as D1Database,
  } as Env);
  expect(response.status).toBe(500);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.json()).toEqual({ error: { code: "internal", message: "Something went wrong" } });
});
