// Pure helpers behind SiteMcp: no Durable Object, no D1, no browser.
import { describe, expect, it, vi } from "vitest";
import {
  capText,
  checkMcpRateLimit,
  formatRunResult,
  isValidSiteId,
  MCP_MAX_OUTPUT_BYTES,
  MCP_TOOL_CACHE_TTL_MS,
  mcpPath,
  RATE_LIMITED_CODE,
  readJsonRpcId,
  SITE_NOT_FOUND_CODE,
  SiteToolCache,
  selectMcpTools,
  siteNotFoundResponse,
  sitePageUrl,
  writeRefusal,
} from "../../src/worker/mcp/site-tools";
import { recipeToMcpTool } from "../../src/worker/recipes/mcp-tool";
import { addToCart, PUBLIC_ORIGIN, row, SITE_ID, searchProducts, seededTools, snapshot } from "./fixtures";

const bytes = (s: string) => new TextEncoder().encode(s).length;

describe("selectMcpTools", () => {
  it("keeps passed rows and native WebMCP tools, sorted by name, converted with recipeToMcpTool", () => {
    const picked = selectMcpTools(seededTools);
    expect(picked.map((t) => t.def.name)).toEqual([
      "add_to_cart",
      "native_search",
      "product_details",
      "search_products",
    ]);
    expect(picked.find((t) => t.def.name === "search_products")?.def).toEqual(
      recipeToMcpTool(searchProducts),
    );
    expect(picked.map((t) => t.kind)).toEqual(["write", "read", "read", "read"]);
    expect(picked.find((t) => t.def.name === "native_search")).toMatchObject({
      def: { annotations: { readOnlyHint: true } },
      recipe: { source: "webmcp", toolName: "search" },
    });
  });

  it("treats a row as a write when either the row or the recipe says write", () => {
    const picked = selectMcpTools([row(addToCart, "passed", "read")]);
    expect(picked[0].kind).toBe("write");
  });

  it("drops rows whose recipe fails the schema and keeps the first of duplicate names", () => {
    const broken = { ...row(searchProducts), name: "broken", recipe: { name: "Bad Name" } };
    const dup = { ...row(searchProducts), recipe: { ...searchProducts, description: "Second copy" } };
    const picked = selectMcpTools([broken, row(searchProducts), dup]);
    expect(picked.map((t) => t.def.name)).toEqual(["search_products"]);
    expect(picked[0].def.description).toBe(searchProducts.description);
  });
});

describe("site ids and links", () => {
  it("accepts ids made by siteIdForOrigin and rejects anything else", () => {
    for (const ok of ["shop-example", "http-localhost-test", "xn--bcher-kva-example"])
      expect(isValidSiteId(ok)).toBe(true);
    for (const bad of ["", "Shop", "a_b", "-lead", "a/b", "a.b", "x".repeat(254)])
      expect(isValidSiteId(bad)).toBe(false);
  });

  it("builds the MCP path and the site page link", () => {
    expect(mcpPath(SITE_ID)).toBe("/mcp/shop-example");
    expect(sitePageUrl(PUBLIC_ORIGIN, SITE_ID)).toBe("https://agentify.h1n054ur.dev/sites/shop-example");
  });
});

describe("writeRefusal", () => {
  it("is a tool execution error that directs the caller to Agentify chat", () => {
    const r = writeRefusal(PUBLIC_ORIGIN, SITE_ID, "add_to_cart");
    const siteUrl = "https://agentify.h1n054ur.dev/sites/shop-example";
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({ refused: true, reason: "approval_required", siteUrl });
    expect(r.content).toHaveLength(1);
    expect(r.content[0]).toMatchObject({ type: "text" });
    expect((r.content[0] as { text: string }).text).toBe(
      `This tool changes something on the site, so it only runs from the Agentify chat, where you approve it first. Open ${siteUrl} and ask the site agent to run add_to_cart.`,
    );
    expect((r.content[0] as { text: string }).text).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("output cap", () => {
  it("capText leaves short text alone", () => {
    expect(capText("hello", 100)).toEqual({ text: "hello", truncated: false });
  });

  it("capText cuts on a character boundary and stays within the byte cap, marker included", () => {
    const big = "é".repeat(5000); // 2 bytes each
    const r = capText(big, 1001);
    expect(r.truncated).toBe(true);
    expect(bytes(r.text)).toBeLessThanOrEqual(1001);
    expect(r.text).toMatch(/\[output truncated at 1001 bytes\]$/);
    expect(r.text).not.toContain("�");
  });

  it("formatRunResult returns text plus structuredContent for a small success", () => {
    const r = formatRunResult({ ok: true, data: { products: [] }, steps: [] });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ products: [] });
    expect(r.content).toEqual([{ type: "text", text: JSON.stringify({ products: [] }) }]);
  });

  it("formatRunResult truncates an oversized success and drops structuredContent", () => {
    const data = { blob: "x".repeat(MCP_MAX_OUTPUT_BYTES * 2) };
    const r = formatRunResult({ ok: true, data, steps: [] });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toBeUndefined();
    const text = (r.content[0] as { text: string }).text;
    expect(bytes(text)).toBeLessThanOrEqual(MCP_MAX_OUTPUT_BYTES);
    expect(text).toMatch(/\[output truncated at 16384 bytes\]$/);
  });

  it("formatRunResult maps a runner failure to a tool execution error", () => {
    const r = formatRunResult({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "input does not match params",
        issues: [{ path: "query", message: "Required" }],
      },
      steps: [],
    });
    expect(r.isError).toBe(true);
    expect((r.content[0] as { text: string }).text).toContain("INVALID_INPUT");
    expect(r.structuredContent).toEqual({
      error: {
        code: "INVALID_INPUT",
        message: "input does not match params",
        issues: [{ path: "query", message: "Required" }],
      },
    });
  });
});

describe("SiteToolCache", () => {
  it("serves from memory within the TTL, reloads after it, and after invalidate", async () => {
    let now = 1_000;
    let version = 1;
    const load = vi.fn(async () =>
      snapshot(version === 1 ? [row(searchProducts)] : [row(searchProducts), row(addToCart)]),
    );
    const cache = new SiteToolCache(load, { now: () => now });

    expect((await cache.get(SITE_ID))?.tools).toHaveLength(1);
    expect((await cache.get(SITE_ID))?.tools).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(1);

    version = 2;
    now += MCP_TOOL_CACHE_TTL_MS - 1;
    expect((await cache.get(SITE_ID))?.tools).toHaveLength(1);
    now += 2;
    expect((await cache.get(SITE_ID))?.tools).toHaveLength(2);
    expect(load).toHaveBeenCalledTimes(2);

    version = 1;
    cache.invalidate();
    expect((await cache.get(SITE_ID))?.tools).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("does not cache a missing site and shares one load between concurrent callers", async () => {
    let exists = false;
    const load = vi.fn(async () => (exists ? snapshot([]) : null));
    const cache = new SiteToolCache(load, { now: () => 0 });
    expect(await cache.get(SITE_ID)).toBeNull();
    exists = true;
    const [a, b] = await Promise.all([cache.get(SITE_ID), cache.get(SITE_ID)]);
    expect(a).not.toBeNull();
    expect(a).toBe(b);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("JSON-RPC error responses", () => {
  it("siteNotFoundResponse is HTTP 404 with a JSON-RPC error naming the site", async () => {
    const res = siteNotFoundResponse("nope-example", 7);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: {
        code: SITE_NOT_FOUND_CODE,
        message: "Unknown site: nope-example",
        data: { siteId: "nope-example" },
      },
    });
  });

  it("readJsonRpcId reads the id without consuming the body and tolerates junk", async () => {
    const req = new Request("https://x/mcp/a", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: "abc", method: "tools/list" }),
    });
    expect(await readJsonRpcId(req)).toBe("abc");
    expect(await req.text()).toContain("tools/list");
    expect(
      await readJsonRpcId(new Request("https://x/mcp/a", { method: "POST", body: "not json" })),
    ).toBeNull();
    expect(await readJsonRpcId(new Request("https://x/mcp/a"))).toBeNull();
  });
});

describe("checkMcpRateLimit", () => {
  const req = (ip?: string) =>
    new Request("https://agentify.h1n054ur.dev/mcp/a", {
      method: "POST",
      headers: ip ? { "cf-connecting-ip": ip } : {},
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
    });

  it("keys the limiter by client IP and lets allowed requests through", async () => {
    const limit = vi.fn(async () => ({ success: true }));
    expect(await checkMcpRateLimit({ limit }, req("203.0.113.9"))).toBeNull();
    expect(limit).toHaveBeenCalledWith({ key: "mcp:203.0.113.9" });
    await checkMcpRateLimit({ limit }, req());
    expect(limit).toHaveBeenLastCalledWith({ key: "mcp:unknown" });
  });

  it("answers 429 with Retry-After and a JSON-RPC error when the limiter refuses", async () => {
    const res = await checkMcpRateLimit({ limit: async () => ({ success: false }) }, req("203.0.113.9"));
    expect(res?.status).toBe(429);
    expect(res?.headers.get("retry-after")).toBe("60");
    expect(await res?.json()).toMatchObject({ jsonrpc: "2.0", id: 3, error: { code: RATE_LIMITED_CODE } });
  });
});
