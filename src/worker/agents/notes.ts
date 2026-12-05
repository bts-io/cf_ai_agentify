export interface Note {
  id: number;
  text: string;
  createdAt: number;
}

export const NOTES_CAP = 20;
export const NOTE_MAX_CHARS = 280;
export const NOTES_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS site_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created_at INTEGER NOT NULL)";

export function applyNote(
  existing: readonly Note[],
  text: string,
  _now: number,
): { ok: true; text: string; evictIds: number[] } | { ok: false; reason: "empty" | "duplicate" } {
  const trimmed = text.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX_CHARS);
  if (trimmed === "") return { ok: false, reason: "empty" };
  const lower = trimmed.toLowerCase();
  if (existing.some((note) => note.text.trim().toLowerCase() === lower)) {
    return { ok: false, reason: "duplicate" };
  }

  const evictIds = existing
    .toSorted((a, b) => a.createdAt - b.createdAt || a.id - b.id)
    .slice(0, Math.max(0, existing.length - NOTES_CAP + 1))
    .map(({ id }) => id);
  return { ok: true, text: trimmed, evictIds };
}
