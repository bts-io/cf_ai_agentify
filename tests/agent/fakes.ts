import { type ApprovalRecord, PendingWriteApprovals } from "../../src/worker/agents/approvals";
import type { SiteToolDeps, SiteToolRecord } from "../../src/worker/agents/tools";

export const NOW = 1_800_000_000_000;
export const HOUR = 60 * 60 * 1000;

export function record(overrides: Partial<SiteToolRecord> = {}): SiteToolRecord {
  return {
    id: "tool-1",
    name: "search_products",
    description: "Search the shop's products by keyword",
    kind: "read",
    source: "inferred",
    inputSchema: {
      type: "object",
      properties: { q: { type: "string" } },
      required: ["q"],
      additionalProperties: false,
    },
    recipe: { name: "search_products", steps: [] },
    sampleInput: { q: "sample" },
    lastVerifiedAt: NOW - HOUR,
    verifyStatus: "passed",
    ...overrides,
  };
}

export type Call = { fn: string; args: unknown[] };

/** Records every dependency call in order so tests can assert sequence (verify before run). */
export function fakeDeps(
  opts: { run?: SiteToolDeps["runner"]["run"]; verify?: SiteToolDeps["runner"]["verify"]; now?: number } = {},
) {
  const calls: Call[] = [];
  const browser = { id: "browser-1", close() {} };
  let clock = opts.now ?? NOW;
  const pending = new Map<string, ApprovalRecord>();
  const approvals = new PendingWriteApprovals(
    {
      get: (id) => pending.get(id),
      save: (approval) => pending.set(approval.toolCallId, approval),
      remove: (id) => pending.delete(id),
    },
    () => clock,
  );
  const deps: SiteToolDeps = {
    approvals,
    runner: {
      run: async (recipe, input, b) => {
        calls.push({ fn: "run", args: [recipe, input, b] });
        return opts.run ? opts.run(recipe, input, b) : { ok: true, data: { items: ["a", "b"] } };
      },
      verify: async (recipe, input, b) => {
        calls.push({ fn: "verify", args: [recipe, input, b] });
        return opts.verify ? opts.verify(recipe, input, b) : { ok: true };
      },
    },
    store: {
      markVerified: async (toolId, at) => {
        calls.push({ fn: "markVerified", args: [toolId, at] });
      },
      markFailed: async (toolId, at, error) => {
        calls.push({ fn: "markFailed", args: [toolId, at, error] });
      },
    },
    getBrowser: async () => {
      calls.push({ fn: "getBrowser", args: [] });
      return browser;
    },
    now: () => clock,
    onToolFailed: (tool, error) => {
      calls.push({ fn: "onToolFailed", args: [tool.name, error] });
    },
  };
  return {
    deps,
    calls,
    browser,
    approvals,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

/** Calls a built tool's execute the way the AI SDK does, without a model. */
export async function exec(tool: unknown, input: unknown): Promise<unknown> {
  const t = tool as { execute?: (input: unknown, options: unknown) => unknown };
  if (!t.execute) throw new Error("tool has no execute");
  return await t.execute(input, { toolCallId: "call-1", messages: [], context: {} });
}
