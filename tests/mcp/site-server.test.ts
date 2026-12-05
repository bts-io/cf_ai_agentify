// createSiteServer driven by a real MCP SDK v2 client over an in-memory
// transport: proves the wire shape of tools/list and tools/call without
// the Durable Object or HTTP layer.
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSiteServer,
  MCP_MAX_OUTPUT_BYTES,
  type RunTool,
  SiteToolCache,
} from "../../src/worker/mcp/site-tools";
import type { RunResult } from "../../src/worker/recipes/runner";
import {
  addToCart,
  nativeWrite,
  PUBLIC_ORIGIN,
  productDetails,
  row,
  SITE_ORIGIN,
  searchProducts,
  seededTools,
  snapshot,
} from "./fixtures";

const okRun = (data: Record<string, unknown>): RunTool =>
  vi.fn(async (): Promise<RunResult> => ({ ok: true, data, steps: [] }));

const open: Client[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(server: ReturnType<typeof createSiteServer>) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(clientSide);
  open.push(client);
  return client;
}

describe("tools/list", () => {
  it("lists the seeded site's passed and native tools in name order with their JSON Schemas", async () => {
    const client = await connect(
      createSiteServer({ snapshot: snapshot(seededTools), origin: PUBLIC_ORIGIN, run: okRun({}) }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      "add_to_cart",
      "native_search",
      "product_details",
      "search_products",
    ]);

    const search = tools.find((t) => t.name === "search_products");
    expect(search?.description).toBe(searchProducts.description);
    expect(search?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: true });
    expect(search?.inputSchema).toMatchObject({
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    });

    const write = tools.find((t) => t.name === "add_to_cart");
    expect(write?.annotations).toMatchObject({ readOnlyHint: false });
    expect(write?.description).toContain("needs human approval");
    expect(write?.description).toContain("https://agentify.h1n054ur.dev/sites/shop-example");
    expect(write?.description).not.toContain("?tool=");
  });

  it("returns an empty list for a site with no passed tools", async () => {
    const client = await connect(
      createSiteServer({ snapshot: snapshot([]), origin: PUBLIC_ORIGIN, run: okRun({}) }),
    );
    expect((await client.listTools()).tools).toEqual([]);
  });
});

describe("tools/call", () => {
  it("runs a read tool through the runner with the recipe, arguments and site origin", async () => {
    const run = okRun({ products: [{ title: "Red shoe" }] });
    const client = await connect(
      createSiteServer({ snapshot: snapshot(seededTools), origin: PUBLIC_ORIGIN, run }),
    );
    const r = await client.callTool({ name: "search_products", arguments: { query: "shoe" } });

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(searchProducts, { query: "shoe" }, SITE_ORIGIN);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ products: [{ title: "Red shoe" }] });
    expect(r.content).toContainEqual({
      type: "text",
      text: JSON.stringify({ products: [{ title: "Red shoe" }] }),
    });
  });

  it("refuses a write tool with the site chat link and never calls the runner", async () => {
    const run = okRun({});
    const client = await connect(
      createSiteServer({ snapshot: snapshot(seededTools), origin: PUBLIC_ORIGIN, run }),
    );
    const r = await client.callTool({ name: "add_to_cart", arguments: { slug: "red-shoe", size: "M" } });

    expect(run).not.toHaveBeenCalled();
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({
      refused: true,
      reason: "approval_required",
      siteUrl: "https://agentify.h1n054ur.dev/sites/shop-example",
    });
  });

  it("lists a native WebMCP write but refuses to run it", async () => {
    const run = okRun({});
    const client = await connect(
      createSiteServer({ snapshot: snapshot([nativeWrite]), origin: PUBLIC_ORIGIN, run }),
    );
    expect((await client.listTools()).tools).toMatchObject([
      { name: nativeWrite.name, annotations: { readOnlyHint: false } },
    ]);
    const result = await client.callTool({ name: nativeWrite.name, arguments: {} });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        refused: true,
        reason: "approval_required",
        siteUrl: "https://agentify.h1n054ur.dev/sites/shop-example",
      },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("answers an unknown or unlisted tool with JSON-RPC error -32602", async () => {
    const client = await connect(
      createSiteServer({ snapshot: snapshot(seededTools), origin: PUBLIC_ORIGIN, run: okRun({}) }),
    );
    await expect(client.callTool({ name: "no_such_tool", arguments: {} })).rejects.toMatchObject({
      code: -32602,
    });
    await expect(
      client.callTool({ name: "subscribe_newsletter", arguments: { email: "a@b.c" } }),
    ).rejects.toMatchObject({
      code: -32602,
    });
  });

  it("caps oversized runner output", async () => {
    const run = okRun({ blob: "x".repeat(MCP_MAX_OUTPUT_BYTES * 3) });
    const client = await connect(
      createSiteServer({ snapshot: snapshot(seededTools), origin: PUBLIC_ORIGIN, run }),
    );
    const r = await client.callTool({ name: "search_products", arguments: { query: "x" } });
    const text = (r.content as Array<{ type: string; text: string }>).map((c) => c.text).join("");
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(MCP_MAX_OUTPUT_BYTES);
    expect(text).toContain("[output truncated at 16384 bytes]");
    expect(r.structuredContent).toBeUndefined();
  });

  it("turns a runner failure or a thrown error into a tool execution error", async () => {
    const failing: RunTool = async () => ({
      ok: false,
      error: { code: "ELEMENT_NOT_FOUND", message: "no #results", step: 1 },
      steps: [],
    });
    const c1 = await connect(
      createSiteServer({ snapshot: snapshot(seededTools), origin: PUBLIC_ORIGIN, run: failing }),
    );
    const r1 = await c1.callTool({ name: "search_products", arguments: { query: "x" } });
    expect(r1.isError).toBe(true);
    expect(JSON.stringify(r1.content)).toContain("ELEMENT_NOT_FOUND");

    const throwing: RunTool = async () => {
      throw new Error("secret internal detail");
    };
    const c2 = await connect(
      createSiteServer({ snapshot: snapshot(seededTools), origin: PUBLIC_ORIGIN, run: throwing }),
    );
    const r2 = await c2.callTool({ name: "search_products", arguments: { query: "x" } });
    expect(r2.isError).toBe(true);
    expect(JSON.stringify(r2.content)).not.toContain("secret internal detail");
  });
});

describe("list refresh", () => {
  it("a server built after the tools change and the cache is invalidated lists the new set", async () => {
    let tools = [row(searchProducts)];
    const cache = new SiteToolCache(async () => snapshot(tools), { now: () => 0 });
    const build = async () => {
      const cached = await cache.get("shop-example");
      if (!cached) throw new Error("Missing shop fixture");
      return createSiteServer({ snapshot: cached, origin: PUBLIC_ORIGIN, run: okRun({}) });
    };

    const before = await connect(await build());
    expect((await before.listTools()).tools.map((t) => t.name)).toEqual(["search_products"]);

    tools = [row(searchProducts), row(productDetails), row(addToCart)];
    const stale = await connect(await build());
    expect((await stale.listTools()).tools.map((t) => t.name)).toEqual(["search_products"]);

    cache.invalidate();
    const after = await connect(await build());
    expect((await after.listTools()).tools.map((t) => t.name)).toEqual([
      "add_to_cart",
      "product_details",
      "search_products",
    ]);
  });
});
