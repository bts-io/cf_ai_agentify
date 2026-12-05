import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const sites = sqliteTable("sites", {
  id: text().primaryKey(),
  url: text().notNull(),
  origin: text().notNull(),
  status: text().notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const tools = sqliteTable(
  "tools",
  {
    id: text().primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    name: text().notNull(),
    description: text().notNull(),
    kind: text({ enum: ["read", "write"] }).notNull(),
    source: text({ enum: ["inferred", "webmcp"] })
      .notNull()
      .default("inferred"),
    recipe: text({ mode: "json" }).notNull(),
    inputSchema: text("input_schema", { mode: "json" }).notNull(),
    sampleInput: text("sample_input", { mode: "json" }).$type<Record<string, unknown>>(),
    lastVerifiedAt: integer("last_verified_at", { mode: "timestamp_ms" }),
    verifyStatus: text("verify_status").notNull(),
  },
  (table) => [
    uniqueIndex("tools_site_name_uq").on(table.siteId, table.name),
    check("tools_kind_check", sql`${table.kind} in ('read', 'write')`),
    check("tools_source_check", sql`${table.source} in ('inferred', 'webmcp')`),
  ],
);
