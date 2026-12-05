import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { RECENT_SITES_LIMIT, siteDisplayName } from "../../src/worker/api/sites";
import { buildApp, clearSites, fakeLimiter, fakeStarter, readJson, seedSite, seedTool } from "./helpers";

beforeEach(clearSites);

const T = Date.UTC(2026, 11, 5, 8, 0, 0);

describe("siteDisplayName", () => {
  it.each([
    ["https://www.example.com", "example.com"],
    ["https://shop.example.com", "shop.example.com"],
    ["http://plain.example", "plain.example"],
    ["https://www.example.com:443", "example.com"],
  ])("%s shows as %s", (origin, name) => {
    expect(siteDisplayName(origin)).toBe(name);
  });
});

describe("GET /api/sites", () => {
  it("lists sites newest first with name, status and usable tool count", async () => {
    await seedSite("old-example", "https://old.example", "ready", T - 2000);
    await seedSite("www-new-example", "https://www.new.example", "running", T);
    await seedSite("mid-example", "https://mid.example", "partial", T - 1000);
    await seedTool("old-example", "search", "passed");
    await seedTool("old-example", "add_to_cart", "unverified_write", "write");
    await seedTool("old-example", "native_tool", "native");
    await seedTool("old-example", "broken", "failed");
    await seedTool("mid-example", "lookup", "pending");
    const { request } = buildApp();

    const res = await request("/api/sites");

    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({
      sites: [
        {
          id: "www-new-example",
          url: "https://www.new.example/",
          origin: "https://www.new.example",
          name: "new.example",
          status: "running",
          toolCount: 0,
          updatedAt: T,
        },
        {
          id: "mid-example",
          url: "https://mid.example/",
          origin: "https://mid.example",
          name: "mid.example",
          status: "partial",
          toolCount: 0,
          updatedAt: T - 1000,
        },
        {
          id: "old-example",
          url: "https://old.example/",
          origin: "https://old.example",
          name: "old.example",
          status: "ready",
          toolCount: 3,
          updatedAt: T - 2000,
        },
      ],
    });
  });

  it("returns at most 20 sites", async () => {
    expect(RECENT_SITES_LIMIT).toBe(20);
    for (let i = 0; i < 23; i++) await seedSite(`s-${i}`, `https://s${i}.example`, "ready", T + i);
    const { request } = buildApp();

    const body = await readJson(await request("/api/sites"));

    expect(body.sites).toHaveLength(20);
    expect(body.sites[0].id).toBe("s-22");
    expect(body.sites[19].id).toBe("s-3");
  });

  it("returns an empty list when nothing has been agentified", async () => {
    const { request } = buildApp();
    expect(await (await request("/api/sites")).json()).toEqual({ sites: [] });
  });

  it("is rate limited like POST", async () => {
    const { request, limiter } = buildApp(fakeStarter(), fakeLimiter(false));
    const res = await request("/api/sites", undefined, "198.51.100.9");
    expect(res.status).toBe(429);
    expect(limiter.keys).toEqual(["api:198.51.100.9"]);
  });

  it("is mounted on the Worker entry", async () => {
    await seedSite("mounted-example", "https://mounted.example", "ready", T);
    const res = await SELF.fetch("https://agentify.test/api/sites", {
      headers: { "cf-connecting-ip": "203.0.113.50" },
    });
    expect(res.status).toBe(200);
    expect((await readJson(res)).sites.map((s: { id: string }) => s.id)).toContain("mounted-example");
  });
});

describe("GET /api/sites/:siteId", () => {
  it("returns the site, its tools without internal fields, and an MCP URL on the request host", async () => {
    await seedSite(
      "shop-example-com",
      "https://shop.example.com",
      "ready",
      T,
      "https://shop.example.com/products",
    );
    await seedTool("shop-example-com", "search_products", "passed", "read", T - 5000);
    await seedTool("shop-example-com", "add_to_cart", "unverified_write", "write");
    await seedTool("shop-example-com", "broken", "failed");
    await seedSite("other-example", "https://other.example", "ready", T);
    await seedTool("other-example", "not_mine", "passed");
    const { request } = buildApp();

    const res = await request("https://preview.agentify.test/api/sites/shop-example-com");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      site: {
        id: "shop-example-com",
        url: "https://shop.example.com/products",
        origin: "https://shop.example.com",
        name: "shop.example.com",
        status: "ready",
        toolCount: 2,
        createdAt: T - 1000,
        updatedAt: T,
      },
      tools: [
        {
          id: "shop-example-com:add_to_cart",
          name: "add_to_cart",
          description: "add_to_cart description",
          kind: "write",
          source: "inferred",
          verifyStatus: "unverified_write",
          lastVerifiedAt: null,
        },
        {
          id: "shop-example-com:broken",
          name: "broken",
          description: "broken description",
          kind: "read",
          source: "inferred",
          verifyStatus: "failed",
          lastVerifiedAt: null,
        },
        {
          id: "shop-example-com:search_products",
          name: "search_products",
          description: "search_products description",
          kind: "read",
          source: "inferred",
          verifyStatus: "passed",
          lastVerifiedAt: T - 5000,
        },
      ],
      mcpUrl: "https://preview.agentify.test/mcp/shop-example-com",
    });
    expect(JSON.stringify(body)).not.toContain("recipe-internal");
  });

  it("answers 404 not_found for an unknown site", async () => {
    const { request } = buildApp();
    const res = await request("/api/sites/missing-example");
    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: { code: "not_found", message: expect.any(String) } });
  });

  it.each(["UPPER", "has.dot", "-leading", "a%20b"])(
    "answers 404 not_found for the malformed id %s",
    async (id) => {
      const { request } = buildApp();
      const res = await request(`/api/sites/${id}`);
      expect(res.status).toBe(404);
      expect((await readJson(res)).error.code).toBe("not_found");
    },
  );
});
