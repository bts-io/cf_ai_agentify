// The production run function (siteRunTool) with A2's real runner and its
// fake driver: proves SiteMcp hands the recipe to runRecipe with the site
// origin and the MCP output cap, and maps the runner's result.
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { createSiteServer, MCP_MAX_OUTPUT_BYTES, siteRunTool } from "../../src/worker/mcp/site-tools";
import { FakeDriver } from "../recipes/fake-driver";
import { PUBLIC_ORIGIN, seededTools, snapshot } from "./fixtures";

async function connect(server: ReturnType<typeof createSiteServer>) {
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(c);
  return client;
}

describe("siteRunTool with runRecipe and a fake driver", () => {
  it("runs a read recipe read-only against the site origin and returns its data", async () => {
    const driver = new FakeDriver({
      lists: { "#results .product": [{ title: "Red shoe", price: "$40", url: "/products/red-shoe" }] },
    });
    const client = await connect(
      createSiteServer({
        snapshot: snapshot(seededTools),
        origin: PUBLIC_ORIGIN,
        run: siteRunTool(() => driver),
      }),
    );
    const r = await client.callTool({ name: "search_products", arguments: { query: "shoe" } });

    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({
      products: [{ title: "Red shoe", price: "$40", url: "https://shop.example/products/red-shoe" }],
    });
    expect(driver.calls[0]).toEqual({
      op: "open",
      args: [{ readOnly: true, origin: "https://shop.example" }],
    });
    expect(driver.calls[1].args[0]).toBe("https://shop.example/search?q=shoe");
    expect(driver.closed).toBe(true);
  });

  it("passes the MCP output cap to the runner, so a huge page fails cleanly", async () => {
    const rows = Array.from({ length: 5 }, () => ({
      title: "t".repeat(1999),
      price: "p".repeat(1999),
      url: null,
    }));
    const driver = new FakeDriver({ lists: { "#results .product": rows } });
    // Between the MCP cap (16 KiB) and the runner default (32 KiB): only the MCP cap can fail it.
    expect(JSON.stringify(rows).length).toBeGreaterThan(MCP_MAX_OUTPUT_BYTES);
    expect(JSON.stringify(rows).length).toBeLessThan(32_768);
    const client = await connect(
      createSiteServer({
        snapshot: snapshot(seededTools),
        origin: PUBLIC_ORIGIN,
        run: siteRunTool(() => driver),
      }),
    );
    const r = await client.callTool({ name: "search_products", arguments: { query: "shoe" } });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain("OUTPUT_TOO_LARGE");
  });

  it("never builds a driver for a write tool", async () => {
    let built = 0;
    const client = await connect(
      createSiteServer({
        snapshot: snapshot(seededTools),
        origin: PUBLIC_ORIGIN,
        run: siteRunTool(() => {
          built++;
          return new FakeDriver();
        }),
      }),
    );
    const r = await client.callTool({ name: "add_to_cart", arguments: { slug: "red-shoe", size: "M" } });
    expect(r.isError).toBe(true);
    expect(built).toBe(0);
  });
});
