import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";
import { sites, tools } from "../../src/worker/db/schema";
import { RecipeSchema } from "../../src/worker/recipes/schema";
import { buildToolRows, d1ToolStore } from "../../src/worker/workflows/agentify-steps/persist";
import type { CandidateTool } from "../../src/worker/workflows/agentify-steps/types";
import { contactRecipe, nativeCheckoutTool, ORIGIN, readTitleRecipe, searchRecipe } from "./fixtures";

const NOW = 1_765_000_000_000;
const SITE = { id: "shop-example-com", url: `${ORIGIN}/`, origin: ORIGIN };

function inferred(recipe: unknown, verifyStatus: "passed" | "unverified_write"): CandidateTool {
  const r = RecipeSchema.parse(recipe);
  return {
    source: "inferred",
    name: r.name,
    description: r.description,
    kind: r.kind,
    recipe: r,
    verifyStatus,
  };
}

const native: CandidateTool = {
  source: "webmcp",
  name: nativeCheckoutTool.name,
  description: nativeCheckoutTool.description,
  kind: "write",
  recipe: { source: "webmcp", pageUrl: `${ORIGIN}/`, toolName: nativeCheckoutTool.name },
  inputSchema: nativeCheckoutTool.inputSchema,
  verifyStatus: "native",
};

describe("buildToolRows", () => {
  it("builds deterministic rows with JSON schema input and verify dates only for passed tools", () => {
    const rows = buildToolRows(SITE.id, [inferred(searchRecipe, "passed"), native], NOW);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: "shop-example-com:search_products",
      siteId: SITE.id,
      name: "search_products",
      kind: "read",
      source: "inferred",
      verifyStatus: "passed",
    });
    expect(rows[0].lastVerifiedAt).toEqual(new Date(NOW));
    expect(rows[0].inputSchema).toMatchObject({ type: "object", properties: { query: { type: "string" } } });
    expect(rows[1]).toMatchObject({
      id: "shop-example-com:checkout",
      source: "webmcp",
      verifyStatus: "native",
      lastVerifiedAt: null,
    });
    expect(rows[1].inputSchema).toEqual(nativeCheckoutTool.inputSchema);
  });
});

describe("d1ToolStore", () => {
  it("replaces a site's tools atomically on re-run and leaves other sites alone", async () => {
    const store = d1ToolStore(env.DB);
    const db = drizzle(env.DB);
    const other = { id: "other-example", url: "https://other.example/", origin: "https://other.example" };

    await store.markRunning(SITE);
    await store.markRunning(other);
    await store.replaceSiteTools(
      SITE,
      "ready",
      buildToolRows(SITE.id, [inferred(searchRecipe, "passed"), native], NOW),
    );
    await store.replaceSiteTools(
      other,
      "ready",
      buildToolRows(other.id, [inferred(readTitleRecipe, "passed")], NOW),
    );

    // Second run for the same site finds different tools.
    await store.markRunning(SITE);
    await store.replaceSiteTools(
      SITE,
      "partial",
      buildToolRows(SITE.id, [inferred(readTitleRecipe, "passed")], NOW + 1),
    );

    const all = await db.select().from(tools).all();
    const mine = all.filter((t) => t.siteId === SITE.id).map((t) => t.name);
    const theirs = all.filter((t) => t.siteId === other.id).map((t) => t.name);
    expect(mine).toEqual(["read_title"]);
    expect(theirs).toEqual(["read_title"]);

    const [site] = (await db.select().from(sites).all()).filter((s) => s.id === SITE.id);
    expect(site?.status).toBe("partial");
  });

  it("clears all tools when a re-run finds none", async () => {
    const store = d1ToolStore(env.DB);
    await store.markRunning(SITE);
    await store.replaceSiteTools(
      SITE,
      "ready",
      buildToolRows(SITE.id, [inferred(searchRecipe, "passed")], NOW),
    );
    await store.replaceSiteTools(SITE, "blocked", []);
    const left = (await drizzle(env.DB).select().from(tools).all()).filter((t) => t.siteId === SITE.id);
    expect(left).toEqual([]);
  });
});

describe("sample input persistence", () => {
  it("stores sample input only for passed inferred reads", () => {
    const read = { ...inferred(searchRecipe, "passed"), sampleInput: { query: "shoe" } };
    const write = {
      ...inferred(contactRecipe, "passed"),
      sampleInput: { email: "a@b.example", message: "hi" },
    };
    const unverifiedWrite = { ...write, verifyStatus: "unverified_write" as const };
    const rows = buildToolRows(SITE.id, [read, write, unverifiedWrite, native], NOW);
    expect(rows.map((row) => row.sampleInput)).toEqual([{ query: "shoe" }, null, null, null]);
  });
});
