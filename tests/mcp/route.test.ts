// End to end through the Worker: Hono route /mcp/:siteId, rate limit,
// SiteMcp Durable Object, D1 load, createMcpHandler.

import { env, SELF } from "cloudflare:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeAll, describe, expect, it } from "vitest";
import { sites, tools } from "../../src/worker/db/schema";
import { SITE_NOT_FOUND_CODE } from "../../src/worker/mcp/site-tools";
import { addToCart, productDetails, searchProducts } from "./fixtures";

const BASE = "https://agentify.h1n054ur.dev";
const SITE = "route-shop-example";

function toolRow(recipe: typeof searchProducts): typeof tools.$inferInsert {
  return {
    id: `${SITE}:${recipe.name}`,
    siteId: SITE,
    name: recipe.name,
    description: recipe.description,
    kind: recipe.kind,
    source: "inferred",
    recipe,
    inputSchema: {},
    lastVerifiedAt: new Date(),
    verifyStatus: "passed",
  };
}

beforeAll(async () => {
  const db = drizzle(env.DB, { casing: "snake_case" });
  const now = new Date();
  await db.insert(sites).values({
    id: SITE,
    url: "https://route.shop.example/",
    origin: "https://route.shop.example",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(tools).values([toolRow(searchProducts), toolRow(addToCart)]);
});

async function mcpClient(siteId: string) {
  const endpoint = new URL(`${BASE}/mcp/${siteId}`);
  const transport = new StreamableHTTPClientTransport(endpoint, {
    // SELF is an internal binding and does not add the HTTP Host header.
    requestInit: { headers: { host: endpoint.host } },
    fetch: (input, init) => SELF.fetch(input as RequestInfo, init),
  });
  const client = new Client({ name: "route-test", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

const rpc = (path: string, id = 7) =>
  SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list", params: {} }),
  });

describe("/mcp/:siteId", () => {
  it("serves the seeded site's tools to an MCP client", async () => {
    const client = await mcpClient(SITE);
    const { tools: listed } = await client.listTools();
    expect(listed.map((t) => t.name)).toEqual(["add_to_cart", "search_products"]);
    await client.close();
  });

  it("answers an unknown site with HTTP 404 and JSON-RPC error -32001", async () => {
    const res = await rpc("/mcp/nope-example", 11);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ jsonrpc: "2.0", id: 11, error: { code: SITE_NOT_FOUND_CODE } });
  });

  it("answers a malformed site id the same way without reaching a Durable Object", async () => {
    const res = await rpc("/mcp/Not_A_Site");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: SITE_NOT_FOUND_CODE } });
  });

  it("lists the new tool set after the workflow replaces the tools and calls toolsChanged", async () => {
    const db = drizzle(env.DB, { casing: "snake_case" });
    await db.delete(tools).where(eq(tools.siteId, SITE));
    await db.insert(tools).values([toolRow(searchProducts), toolRow(productDetails)]);
    await env.SiteMcp.getByName(SITE).toolsChanged();

    const client = await mcpClient(SITE);
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual([
      "product_details",
      "search_products",
    ]);
    await client.close();
  });
});
