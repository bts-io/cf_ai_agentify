// Shared rows for the MCP tests. Recipes come from A2's fixtures so the
// MCP row never keeps a second copy of the recipe shape.
import type { McpToolRow, SiteSnapshot } from "../../src/worker/mcp/site-tools";
import { addToCart, productDetails, searchProducts, subscribeNewsletter } from "../recipes/fixtures";

export const SITE_ID = "shop-example";
export const SITE_ORIGIN = "https://shop.example";
export const PUBLIC_ORIGIN = "https://agentify.h1n054ur.dev";

export const nativeWrite: McpToolRow = {
  name: "native_add_to_cart",
  kind: "write",
  recipe: { source: "webmcp", pageUrl: SITE_ORIGIN, toolName: "add_to_cart" },
  verifyStatus: "native",
};

export function row(
  recipe: typeof searchProducts,
  verifyStatus = "passed",
  kind: "read" | "write" = recipe.kind as "read" | "write",
): McpToolRow {
  return { name: recipe.name, kind, recipe, verifyStatus };
}

export function snapshot(tools: McpToolRow[]): SiteSnapshot {
  return {
    site: { id: SITE_ID, url: `${SITE_ORIGIN}/`, origin: SITE_ORIGIN, status: "ready" },
    tools,
  };
}

/** Seeded site: two verified reads, one verified write, one native WebMCP read, plus rows that must never be listed. */
export const seededTools: McpToolRow[] = [
  row(searchProducts),
  row(productDetails),
  row(addToCart),
  row(subscribeNewsletter, "unverified_write"),
  {
    name: "native_search",
    kind: "read",
    recipe: { source: "webmcp", pageUrl: SITE_ORIGIN, toolName: "search" },
    verifyStatus: "native",
  },
  { ...row(searchProducts, "failed"), name: "search_products_old" },
];

export { addToCart, productDetails, searchProducts, subscribeNewsletter };
