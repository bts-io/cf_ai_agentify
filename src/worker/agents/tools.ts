import { Validator } from "@cfworker/json-schema";
import {
  jsonSchema,
  type StreamTextTransform,
  type Tool,
  type ToolApprovalStatus,
  type ToolSet,
  tool,
} from "ai";
import type { PendingWriteApprovals } from "./approvals";
import { BrowserBusyError } from "./browser-session";

export type BrowserHandle = { close(): void | Promise<void>; isConnected?(): boolean };
export type RunOutcome = { ok: true; data: unknown } | { ok: false; error: string };
export type VerifyOutcome = { ok: true } | { ok: false; error: string };
type VerifyStatus = "passed" | "failed" | "pending" | "unverified_write" | "native";

export interface SiteToolRecord {
  id: string;
  name: string;
  description: string;
  kind: "read" | "write";
  source: "inferred" | "webmcp";
  inputSchema: Record<string, unknown>;
  recipe: unknown;
  sampleInput: Record<string, unknown> | null;
  lastVerifiedAt: number | null;
  verifyStatus: VerifyStatus;
}

export interface SiteToolDeps<B extends BrowserHandle = BrowserHandle> {
  approvals: Pick<PendingWriteApprovals, "request" | "consume">;
  runner: {
    run(recipe: unknown, input: Record<string, unknown>, browser: B): Promise<RunOutcome>;
    verify(recipe: unknown, input: Record<string, unknown>, browser: B): Promise<VerifyOutcome>;
  };
  store: {
    markVerified(toolId: string, at: number): Promise<void>;
    markFailed(toolId: string, at: number, error: string): Promise<void>;
  };
  getBrowser(): Promise<B>;
  now(): number;
  onToolFailed(tool: SiteToolRecord, error: string): void;
}

export interface ToolSummary {
  name: string;
  description: string;
  kind: "read" | "write";
  verifyStatus: VerifyStatus;
  lastVerifiedAt: number | null;
  stale: boolean;
}

export const STALE_AFTER_MS = 86_400_000;
export const MAX_TOOL_OUTPUT_CHARS = 4000;

const FAILED_VERIFICATION = {
  ok: false,
  error: "tool_failed_verification",
  message:
    "This tool stopped working when it was re-tested and has been disabled. Tell the user it is no longer available.",
};

export const TOOL_UNAVAILABLE = {
  ok: false,
  error: "tool_unavailable",
  message:
    "This tool is not available on this site right now, so it did not run. Tell the user it is unavailable. Nobody declined anything.",
};

const APPROVAL_REQUIRED = {
  ok: false,
  error: "approval_required",
  message: "User approval is required for this write. Ask the user to approve a new request.",
};

export function isStale(
  { lastVerifiedAt, source }: { lastVerifiedAt: number | null; source?: SiteToolRecord["source"] },
  now: number,
): boolean {
  return lastVerifiedAt === null ? source !== "webmcp" : now - lastVerifiedAt > STALE_AFTER_MS;
}

export function toToolSummaries(records: readonly SiteToolRecord[], now: number): ToolSummary[] {
  return records.map(({ name, description, kind, verifyStatus, lastVerifiedAt, source }) => ({
    name,
    description,
    kind,
    verifyStatus,
    lastVerifiedAt,
    stale: isStale({ lastVerifiedAt, source }, now),
  }));
}

function staleWriteWarning(record: SiteToolRecord, now: number): string | undefined {
  if (!isStale(record, now)) return;
  if (record.lastVerifiedAt === null) return "This action has not been tested on this site yet.";
  const days = Math.floor((now - record.lastVerifiedAt) / STALE_AFTER_MS);
  return `Last checked ${days} ${days === 1 ? "day" : "days"} ago.`;
}

function matchesInputSchema(schema: Record<string, unknown>, input: unknown): boolean {
  try {
    // The validator adds reference metadata to schema objects.
    return new Validator(structuredClone(schema)).validate(input).valid;
  } catch {
    return false;
  }
}

function clip(data: unknown) {
  const json = JSON.stringify(data ?? null);
  return json.length <= MAX_TOOL_OUTPUT_CHARS
    ? { ok: true, untrusted: true, data: data ?? null }
    : { ok: true, untrusted: true, truncated: true, data: json.slice(0, MAX_TOOL_OUTPUT_CHARS) };
}

export function recordStreamApprovals<TOOLS extends ToolSet>(
  record: (call: { toolCallId: string; toolName: string; input: unknown }) => Promise<boolean>,
  onRecorded: () => Promise<void>,
): StreamTextTransform<TOOLS> {
  return () =>
    new TransformStream({
      async transform(chunk, controller) {
        // Approval policy also runs when the SDK revalidates history. Record only newly emitted requests.
        if (chunk.type === "tool-approval-request" && !chunk.isAutomatic && (await record(chunk.toolCall))) {
          await onRecorded();
        }
        controller.enqueue(chunk);
      },
    });
}

async function reverify<B extends BrowserHandle>(
  record: SiteToolRecord,
  sample: Record<string, unknown>,
  deps: SiteToolDeps<B>,
): Promise<boolean> {
  const result = await deps.runner.verify(record.recipe, sample, await deps.getBrowser());
  if (result.ok) {
    await deps.store.markVerified(record.id, deps.now());
  } else {
    await deps.store.markFailed(record.id, deps.now(), result.error);
    deps.onToolFailed(record, result.error);
  }
  return result.ok;
}

export function buildSiteTools<B extends BrowserHandle>(
  records: readonly SiteToolRecord[],
  deps: SiteToolDeps<B>,
) {
  const tools: Record<string, Tool> = Object.create(null);
  const toolApproval: Record<string, "not-applicable" | "user-approval"> = Object.create(null);
  const writes = new Map<string, SiteToolRecord>();
  const verifications = new Map<string, Promise<boolean>>();

  for (const record of records) {
    if (record.verifyStatus === "failed") {
      // Listed in the prompt as disabled. A call gets a plain answer instead of an unknown tool error.
      tools[record.name] = tool({
        description: `${record.description} (disabled)`,
        inputSchema: jsonSchema<Record<string, unknown>>({ type: "object" }),
        execute: async () => TOOL_UNAVAILABLE,
      });
      continue;
    }
    const { name, kind, sampleInput } = record;
    if (kind === "write") writes.set(name, record);
    toolApproval[name] = kind === "write" ? "user-approval" : "not-applicable";
    tools[name] = tool({
      description:
        kind === "read" && sampleInput === null && isStale(record, deps.now())
          ? `${record.description} This tool is stale and has no stored test input.`
          : sampleInput && Object.keys(sampleInput).length > 0
            ? `${record.description} Tested with input ${JSON.stringify(sampleInput)}.`
            : record.description,
      inputSchema: jsonSchema<Record<string, unknown>>(record.inputSchema),
      execute: async (input, { toolCallId }) => {
        try {
          if (record.source === "webmcp" && !matchesInputSchema(record.inputSchema, input)) {
            return { ok: false, error: "INVALID_INPUT" };
          }
          if (
            kind === "write" &&
            !(await deps.approvals.consume({ toolCallId, toolName: name, input }, record.recipe))
          ) {
            return APPROVAL_REQUIRED;
          }
          if (kind === "read" && sampleInput !== null && isStale(record, deps.now())) {
            let verification = verifications.get(record.id);
            if (!verification) {
              verification = reverify(record, sampleInput, deps).catch((error: unknown) => {
                if (error instanceof BrowserBusyError) verifications.delete(record.id);
                throw error;
              });
              verifications.set(record.id, verification);
            }
            if (!(await verification)) return FAILED_VERIFICATION;
          }

          const result = await deps.runner.run(record.recipe, input, await deps.getBrowser());
          return result.ok ? clip(result.data) : { ok: false, error: result.error };
        } catch (error) {
          if (error instanceof BrowserBusyError) return { refused: true, reason: "busy" };
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      },
    });
  }

  function approvalForCall(name: string): ToolApprovalStatus {
    const record = writes.get(name);
    if (!record) return "not-applicable";
    return { type: "user-approval", reason: staleWriteWarning(record, deps.now()) };
  }

  async function recordApproval(call: { toolCallId: string; toolName: string; input: unknown }) {
    const record = writes.get(call.toolName);
    return record !== undefined && (await deps.approvals.request(call, record.recipe));
  }

  return { tools, toolApproval, approvalForCall, recordApproval };
}
