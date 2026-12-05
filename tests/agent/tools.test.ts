import { describe, expect, it } from "vitest";
import {
  buildSiteTools,
  MAX_TOOL_OUTPUT_CHARS,
  TOOL_UNAVAILABLE,
  toToolSummaries,
} from "../../src/worker/agents/tools";
import { exec, fakeDeps, NOW, record } from "./fakes";

describe("buildSiteTools", () => {
  it("builds one AI SDK tool per usable record, keyed by tool name, with its description", () => {
    const { deps } = fakeDeps();
    const { tools } = buildSiteTools(
      [
        record(),
        record({ id: "tool-2", name: "add_to_cart", kind: "write", description: "Add an item to the cart" }),
      ],
      deps,
    );
    expect(Object.keys(tools).sort()).toEqual(["add_to_cart", "search_products"]);
    expect((tools.add_to_cart as { description?: string }).description).toContain("Add an item to the cart");
  });

  it("answers a call to a failed tool with an unavailable result that does not mention a decline", async () => {
    const { deps, calls } = fakeDeps();
    const { tools, toolApproval } = buildSiteTools(
      [record(), record({ id: "tool-2", name: "broken", verifyStatus: "failed" })],
      deps,
    );
    expect(toolApproval).toEqual({ search_products: "not-applicable" });
    const result = await exec(tools.broken, {});
    expect(result).toEqual(TOOL_UNAVAILABLE);
    expect(JSON.stringify(result)).toContain("Nobody declined anything");
    expect(calls.filter((call) => call.fn === "run")).toHaveLength(0);
  });

  it("builds native WebMCP tools so the chat can call them", async () => {
    const { deps, calls } = fakeDeps();
    const native = record({
      id: "tool-3",
      name: "get_product",
      source: "webmcp",
      verifyStatus: "native",
      sampleInput: null,
      lastVerifiedAt: null,
      recipe: { source: "webmcp", pageUrl: "https://shop.example/", toolName: "get_product" },
    });
    const { tools } = buildSiteTools([native], deps);
    expect(tools.get_product.description).toBe(native.description);
    expect(await exec(tools.get_product, { q: "kettle" })).toMatchObject({ ok: true });
    expect(calls.filter((call) => call.fn === "run").map((call) => call.args[0])).toEqual([native.recipe]);
  });

  it.each([{}, { q: 42 }, { q: "mug", extra: true }])(
    "rejects WebMCP input %j before acquiring a browser",
    async (input) => {
      const { deps, calls } = fakeDeps();
      const native = record({
        source: "webmcp",
        verifyStatus: "native",
        lastVerifiedAt: null,
        sampleInput: null,
        recipe: { source: "webmcp", pageUrl: "https://shop.example/", toolName: "search_products" },
      });
      const { tools } = buildSiteTools([native], deps);

      expect(await exec(tools.search_products, input)).toMatchObject({ ok: false, error: "INVALID_INPUT" });
      expect(calls).toEqual([]);
    },
  );

  it("asks for user approval on write tools only", () => {
    const { deps } = fakeDeps();
    const { toolApproval } = buildSiteTools(
      [record(), record({ id: "tool-2", name: "add_to_cart", kind: "write" })],
      deps,
    );
    expect(toolApproval).toEqual({ search_products: "not-applicable", add_to_cart: "user-approval" });
  });

  it("runs a fresh read tool immediately through the runner with the shared browser", async () => {
    const { deps, calls, browser } = fakeDeps();
    const { tools } = buildSiteTools([record()], deps);
    const out = await exec(tools.search_products, { q: "shoes" });
    const run = calls.find((c) => c.fn === "run");
    expect(run?.args).toEqual([{ name: "search_products", steps: [] }, { q: "shoes" }, browser]);
    expect(calls.some((c) => c.fn === "verify")).toBe(false);
    expect(out).toEqual({ ok: true, untrusted: true, data: { items: ["a", "b"] } });
  });

  it("returns a runner failure to the model as ok:false without throwing", async () => {
    const { deps } = fakeDeps({ run: async () => ({ ok: false, error: "selector .price not found" }) });
    const { tools } = buildSiteTools([record()], deps);
    expect(await exec(tools.search_products, { q: "x" })).toEqual({
      ok: false,
      error: "selector .price not found",
    });
  });

  it("clips large tool output so untrusted page text cannot flood the context", async () => {
    const big = "x".repeat(MAX_TOOL_OUTPUT_CHARS * 2);
    const { deps } = fakeDeps({ run: async () => ({ ok: true, data: { text: big } }) });
    const { tools } = buildSiteTools([record()], deps);
    const out = (await exec(tools.search_products, { q: "x" })) as {
      ok: boolean;
      untrusted: boolean;
      truncated: boolean;
      data: string;
    };
    expect(out.ok).toBe(true);
    expect(out.untrusted).toBe(true);
    expect(out.truncated).toBe(true);
    expect(typeof out.data).toBe("string");
    expect(out.data.length).toBe(MAX_TOOL_OUTPUT_CHARS);
  });
});

describe("toToolSummaries", () => {
  it("does not flag native WebMCP tools with no verification timestamp as stale", () => {
    const native = record({ source: "webmcp", verifyStatus: "native", lastVerifiedAt: null });
    expect(toToolSummaries([native], NOW)).toMatchObject([
      { verifyStatus: "native", lastVerifiedAt: null, stale: false },
    ]);
  });

  it("summarises records for the synced state, flagging stale ones", () => {
    const summaries = toToolSummaries(
      [record(), record({ id: "tool-2", name: "old_tool", lastVerifiedAt: NOW - 25 * 60 * 60 * 1000 })],
      NOW,
    );
    expect(summaries).toEqual([
      {
        name: "search_products",
        description: "Search the shop's products by keyword",
        kind: "read",
        verifyStatus: "passed",
        lastVerifiedAt: NOW - 60 * 60 * 1000,
        stale: false,
      },
      {
        name: "old_tool",
        description: "Search the shop's products by keyword",
        kind: "read",
        verifyStatus: "passed",
        lastVerifiedAt: NOW - 25 * 60 * 60 * 1000,
        stale: true,
      },
    ]);
  });
});
