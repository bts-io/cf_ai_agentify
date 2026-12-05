import { and, eq, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { sites, tools } from "../db/schema";
import { recipeToMcpTool } from "../recipes/mcp-tool";
import { RecipeSchema } from "../recipes/schema";
import type { SiteToolDeps, SiteToolRecord } from "./tools";

const VERIFY_STATUSES = new Set<string>(["passed", "failed", "pending", "unverified_write", "native"]);

type SiteToolRow = typeof tools.$inferSelect;

function isVerifyStatus(status: string): status is SiteToolRecord["verifyStatus"] {
  return VERIFY_STATUSES.has(status);
}

function toRecord(row: SiteToolRow): SiteToolRecord | undefined {
  if (!isVerifyStatus(row.verifyStatus)) {
    console.warn("Skipping tool with invalid verification status", row.id);
    return;
  }
  const common = {
    id: row.id,
    name: row.name,
    description: row.description,
    kind: row.kind,
    sampleInput: row.sampleInput,
    lastVerifiedAt: row.lastVerifiedAt?.getTime() ?? null,
  };
  if (row.source === "webmcp") {
    const schema = row.inputSchema;
    return {
      ...common,
      source: "webmcp",
      verifyStatus: "native",
      inputSchema:
        schema && typeof schema === "object" && !Array.isArray(schema)
          ? (schema as Record<string, unknown>)
          : {},
      recipe: row.recipe,
    };
  }

  const parsed = RecipeSchema.safeParse(row.recipe);
  if (!parsed.success || parsed.data.kind !== row.kind || parsed.data.name !== row.name) {
    console.warn("Skipping tool with an invalid or mismatched recipe", row.id);
    return;
  }
  return {
    ...common,
    source: "inferred",
    verifyStatus: row.verifyStatus,
    recipe: parsed.data,
    inputSchema: recipeToMcpTool(parsed.data).inputSchema,
  };
}

const storedRecipe = sql<string | null>`${tools.recipe}`;

export async function loadSiteSnapshot(binding: D1Database, siteId: string) {
  const db = drizzle(binding);
  const rows = await db
    .select({ site: sites, tool: tools, storedRecipe })
    .from(sites)
    .leftJoin(tools, eq(tools.siteId, sites.id))
    .where(eq(sites.id, siteId))
    .orderBy(tools.name);
  const records: SiteToolRecord[] = [];
  const recipes = new Map<string, string>();
  for (const { tool, storedRecipe: json } of rows) {
    if (!tool) continue;
    const record = toRecord(tool);
    if (record) {
      records.push(record);
      if (json !== null) recipes.set(record.id, json);
    }
  }
  return { site: rows[0]?.site, records, recipes };
}

export async function loadSiteTools(binding: D1Database, siteId: string): Promise<SiteToolRecord[]> {
  return (await loadSiteSnapshot(binding, siteId)).records;
}

export function d1SiteToolWriter(
  binding: D1Database,
  recipes?: ReadonlyMap<string, string>,
): SiteToolDeps["store"] {
  const db = drizzle(binding);

  async function mark(toolId: string, at: number, verifyStatus: "passed" | "failed") {
    const expected = recipes?.get(toolId);
    if (recipes && expected === undefined) return;
    await db
      .update(tools)
      .set({ verifyStatus, lastVerifiedAt: new Date(at) })
      .where(
        and(
          eq(tools.id, toolId),
          expected === undefined ? undefined : eq(storedRecipe, expected),
          ne(tools.verifyStatus, "failed"),
        ),
      );
  }

  return {
    markVerified: (toolId, at) => mark(toolId, at, "passed"),
    markFailed: (toolId, at) => mark(toolId, at, "failed"),
  };
}
