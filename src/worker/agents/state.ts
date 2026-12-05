import type { ToolSummary } from "./tools";

export type AgentifyStage =
  | "idle"
  | "queued"
  | "normalise"
  | "robots"
  | "crawl"
  | "webmcp"
  | "infer"
  | "verify"
  | "persist"
  | "done"
  | "failed";

export interface AgentifyProgress {
  stage: AgentifyStage;
  message?: string;
  pagesDone?: number;
  pagesTotal?: number;
  toolsTested?: number;
  toolsPassed?: number;
  toolsTotal?: number;
}

export interface ProgressEntry {
  stage: AgentifyStage;
  message: string | null;
  at: number;
}

export interface PendingApproval {
  toolCallId: string;
  toolName: string;
  input: unknown;
}

export interface Notice {
  id: string;
  level: "info" | "warning" | "error";
  text: string;
  at: number;
}

export interface SiteAgentState {
  site: {
    id: string;
    url: string | null;
    origin: string | null;
    title: string | null;
    status: "new" | "agentifying" | "ready" | "partial" | "blocked" | "failed";
  };
  run: {
    seq: number;
    workflowId: string | null;
    status: "idle" | "starting" | "running" | "done" | "failed";
    startedAt: number | null;
    finishedAt: number | null;
    error: string | null;
  };
  progress: {
    stage: AgentifyStage;
    message: string | null;
    pagesDone: number;
    pagesTotal: number;
    toolsTested: number;
    toolsPassed: number;
    toolsTotal: number;
    updatedAt: number | null;
    log: ProgressEntry[];
  };
  tools: ToolSummary[];
  notices: Notice[];
}

/** State of one visitor's chat with a site. Never shared with other visitors. */
export interface SiteChatState {
  pendingApprovals: PendingApproval[];
}

export const PROGRESS_LOG_CAP = 20;
export const NOTICES_CAP = 10;

function emptyProgress(stage: "idle" | "queued"): SiteAgentState["progress"] {
  return {
    stage,
    message: null,
    pagesDone: 0,
    pagesTotal: 0,
    toolsTested: 0,
    toolsPassed: 0,
    toolsTotal: 0,
    updatedAt: null,
    log: [],
  };
}

export function initialSiteState(siteId: string): SiteAgentState {
  return {
    site: { id: siteId, url: null, origin: null, title: null, status: "new" },
    run: { seq: 0, workflowId: null, status: "idle", startedAt: null, finishedAt: null, error: null },
    progress: emptyProgress("idle"),
    tools: [],
    notices: [],
  };
}

export function beginRun(
  state: SiteAgentState,
  { url, now }: { url: string; now: number },
):
  | { ok: true; state: SiteAgentState; workflowId: string }
  | { ok: false; reason: "invalid_url" | "already_running" | "origin_mismatch" } {
  const parsed = URL.parse(url);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
    return { ok: false, reason: "invalid_url" };
  }
  if (state.run.status === "starting" || state.run.status === "running") {
    return { ok: false, reason: "already_running" };
  }
  if (state.site.origin && state.site.origin !== parsed.origin) {
    return { ok: false, reason: "origin_mismatch" };
  }

  const seq = state.run.seq + 1;
  const workflowId = `${state.site.id}-r${seq}`;
  return {
    ok: true,
    workflowId,
    state: {
      ...state,
      site: { ...state.site, url, origin: parsed.origin, status: "agentifying" },
      run: { seq, workflowId, status: "starting", startedAt: now, finishedAt: null, error: null },
      progress: emptyProgress("queued"),
    },
  };
}

export function markRunRunning(state: SiteAgentState, workflowId: string): SiteAgentState {
  return { ...state, run: { ...state.run, status: "running", workflowId } };
}

export function markRunFailedToStart(state: SiteAgentState, error: string, now: number): SiteAgentState {
  return {
    ...state,
    run: { ...state.run, status: "failed", error, finishedAt: now },
    site: { ...state.site, status: "failed" },
  };
}

export function applyProgress(
  state: SiteAgentState,
  workflowId: string,
  event: AgentifyProgress,
  now: number,
): SiteAgentState {
  if (workflowId !== state.run.workflowId) return state;

  const { stage, message = null } = event;
  const previous = state.progress;
  const progress = {
    stage,
    message,
    pagesDone: event.pagesDone ?? previous.pagesDone,
    pagesTotal: event.pagesTotal ?? previous.pagesTotal,
    toolsTested: event.toolsTested ?? previous.toolsTested,
    toolsPassed: event.toolsPassed ?? previous.toolsPassed,
    toolsTotal: event.toolsTotal ?? previous.toolsTotal,
    updatedAt: now,
    log: [...previous.log, { stage, message, at: now }].slice(-PROGRESS_LOG_CAP),
  };
  if (stage === "done") {
    return {
      ...state,
      progress,
      site: { ...state.site, status: "ready" },
      run: { ...state.run, status: "done", finishedAt: now },
    };
  }
  if (stage === "failed")
    return markRunFailedToStart({ ...state, progress }, message ?? "Agentify failed", now);
  return markRunRunning({ ...state, progress }, workflowId);
}

type MessageWithParts = {
  parts: readonly { type: string; state?: string; toolCallId?: string; toolName?: string; input?: unknown }[];
};

export function pendingApprovalsFromMessages(messages: readonly MessageWithParts[]): PendingApproval[] {
  const pending: PendingApproval[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.state !== "approval-requested" || typeof part.toolCallId !== "string") continue;
      const toolName =
        part.type === "dynamic-tool" ? part.toolName : part.type.startsWith("tool-") && part.type.slice(5);
      if (toolName) pending.push({ toolCallId: part.toolCallId, toolName, input: part.input });
    }
  }
  return pending;
}

export function pushNotice(state: SiteAgentState, notice: Notice): SiteAgentState {
  return { ...state, notices: [...state.notices, notice].slice(-NOTICES_CAP) };
}
