export const APPROVAL_TTL_MS = 10 * 60 * 1000;

type ApprovalTarget = { toolCallId: string; toolName: string; input: unknown };

export type ApprovalRecord = {
  toolCallId: string;
  toolName: string;
  recipeHash: string;
  inputHash: string;
  createdAt: number;
  approved: boolean;
};

interface ApprovalStore {
  get(id: string): ApprovalRecord | undefined;
  save(approval: ApprovalRecord): void;
  remove(id: string): void;
}

async function hashJson(value: unknown): Promise<string> {
  const canonical = JSON.stringify(value, (_, item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const object = item as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(object)
        .sort()
        .map((key) => [key, object[key]]),
    );
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical ?? ""));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class PendingWriteApprovals {
  constructor(
    private readonly store: ApprovalStore,
    private readonly now: () => number,
  ) {}

  async request({ toolCallId, toolName, input }: ApprovalTarget, recipe: unknown): Promise<boolean> {
    const [recipeHash, inputHash] = await Promise.all([hashJson(recipe), hashJson(input)]);
    if (this.store.get(toolCallId)) return false;
    this.store.save({
      toolCallId,
      toolName,
      recipeHash,
      inputHash,
      createdAt: this.now(),
      approved: false,
    });
    return true;
  }

  decide(toolCallId: string, approved: boolean): boolean {
    const record = this.getUnexpired(toolCallId);
    if (!record) return false;
    if (approved) this.store.save({ ...record, approved: true });
    else this.store.remove(toolCallId);
    return true;
  }

  async isPending({ toolCallId, toolName, input }: ApprovalTarget): Promise<boolean> {
    const inputHash = await hashJson(input);
    const record = this.getUnexpired(toolCallId);
    return !!record && !record.approved && record.toolName === toolName && record.inputHash === inputHash;
  }

  async consume({ toolCallId, toolName, input }: ApprovalTarget, recipe: unknown): Promise<boolean> {
    const [recipeHash, inputHash] = await Promise.all([hashJson(recipe), hashJson(input)]);
    const record = this.getUnexpired(toolCallId);
    if (
      !record?.approved ||
      record.toolName !== toolName ||
      record.inputHash !== inputHash ||
      record.recipeHash !== recipeHash
    ) {
      return false;
    }
    // Keep the check and deletion synchronous so overlapping turns cannot both consume the record.
    this.store.remove(toolCallId);
    return true;
  }

  private getUnexpired(toolCallId: string): ApprovalRecord | undefined {
    const record = this.store.get(toolCallId);
    if (!record || this.now() - record.createdAt < APPROVAL_TTL_MS) return record;
    this.store.remove(toolCallId);
  }
}

export const APPROVALS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS site_write_approvals (
    tool_call_id TEXT PRIMARY KEY,
    tool_name TEXT NOT NULL,
    recipe_hash TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    approved INTEGER NOT NULL
  )
`;

type ApprovalRow = Omit<ApprovalRecord, "approved"> & { approved: number };

export function sqlApprovalStore(sql: SqlStorage): ApprovalStore {
  return {
    get(id) {
      const record = sql
        .exec<ApprovalRow>(
          `SELECT tool_call_id AS toolCallId, tool_name AS toolName, recipe_hash AS recipeHash,
                input_hash AS inputHash, created_at AS createdAt, approved
         FROM site_write_approvals WHERE tool_call_id = ?`,
          id,
        )
        .toArray()[0];
      return record && { ...record, approved: record.approved === 1 };
    },
    save({ toolCallId, toolName, recipeHash, inputHash, createdAt, approved }) {
      sql.exec(
        `INSERT INTO site_write_approvals (tool_call_id, tool_name, recipe_hash, input_hash, created_at, approved)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (tool_call_id) DO UPDATE SET approved = excluded.approved`,
        toolCallId,
        toolName,
        recipeHash,
        inputHash,
        createdAt,
        Number(approved),
      );
    },
    remove(id) {
      sql.exec("DELETE FROM site_write_approvals WHERE tool_call_id = ?", id);
    },
  };
}
