import { eq, getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { sites, tools } from "../../db/schema";
import { paramsToJsonSchema } from "../../recipes/schema";
import type { CandidateTool, ToolRow, ToolStore } from "./types";

export function buildToolRows(siteId: string, candidates: CandidateTool[], now: number): ToolRow[] {
  return candidates.map((candidate) => {
    const { name, description, kind, source, recipe, verifyStatus } = candidate;
    return {
      id: `${siteId}:${name}`,
      siteId,
      name,
      description,
      kind,
      source,
      recipe,
      inputSchema: source === "webmcp" ? candidate.inputSchema : paramsToJsonSchema(candidate.recipe.params),
      lastVerifiedAt: verifyStatus === "passed" ? new Date(now) : null,
      verifyStatus,
      sampleInput:
        source === "inferred" && kind === "read" && verifyStatus === "passed"
          ? (candidate.sampleInput ?? null)
          : null,
    };
  });
}

export function d1ToolStore(binding: D1Database): ToolStore {
  const db = drizzle(binding, { casing: "snake_case" });
  // D1 allows at most 100 bound parameters in each statement in a batch.
  const rowsPerInsert = Math.floor(100 / Object.keys(getTableColumns(tools)).length);
  return {
    async markRunning({ id, url, origin }) {
      const now = new Date();
      const running = { url, origin, status: "running", updatedAt: now };
      await db
        .insert(sites)
        .values({ id, ...running, createdAt: now })
        .onConflictDoUpdate({
          target: sites.id,
          set: running,
        });
    },
    async replaceSiteTools({ id, url, origin }, status, rows) {
      const update = db
        .update(sites)
        .set({ url, origin, status, updatedAt: new Date() })
        .where(eq(sites.id, id));
      const remove = db.delete(tools).where(eq(tools.siteId, id));
      const inserts = [];
      for (let offset = 0; offset < rows.length; offset += rowsPerInsert) {
        inserts.push(db.insert(tools).values(rows.slice(offset, offset + rowsPerInsert)));
      }
      await db.batch([update, remove, ...inserts]);
    },
  };
}
