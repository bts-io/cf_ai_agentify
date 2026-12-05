import {
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type UIMessage,
} from "ai";
import type { AgentifyStage, SiteAgentState } from "../../worker/agents/state";
import { isStale, STALE_AFTER_MS, type ToolSummary } from "../../worker/agents/tools";
import type { ToolDto } from "../../worker/api/types";
import type { ChatMessage, CrawlProgress, SiteStatus, ToolApproval, ToolView } from "../types";

/**
 * Chat options for useAgentChat. The SDK's automatic continuation after an approval resumes the stream into
 * a fresh assistant message (ai 7.0.61 and later), so the approved tool's output arrives for a call that
 * message does not hold and the chat reports an error. Sending the next turn once every approval is
 * answered keeps the approved call and its output in the same message.
 */
export const SITE_CHAT_OPTIONS = {
  autoContinueAfterToolResult: false,
  sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
} as const;

export function siteStatusFromAgent(
  agent: SiteAgentState["site"]["status"],
  fallback: SiteStatus,
): SiteStatus {
  if (agent === "new") return fallback;
  return agent === "agentifying" ? "running" : agent;
}

const timelineSteps: Record<Exclude<AgentifyStage, "idle" | "failed">, CrawlProgress["step"]> = {
  queued: "robots",
  normalise: "robots",
  robots: "robots",
  crawl: "crawl",
  webmcp: "webmcp",
  infer: "infer",
  verify: "verify",
  persist: "done",
  done: "done",
};

export function progressFromAgent(state: SiteAgentState | undefined, siteStatus: SiteStatus): CrawlProgress {
  if (siteStatus === "blocked") return { step: "robots", failed: true };

  const stage = state?.progress.stage ?? "idle";
  if (stage === "idle") {
    if (siteStatus === "ready" || siteStatus === "partial") return { step: "done" };
    if (siteStatus === "failed") return { step: "robots", failed: true };
    return { step: "robots" };
  }
  if (stage === "failed") {
    const lastStage = state?.progress.log
      .map((entry) => entry.stage)
      .findLast((entry) => entry !== "idle" && entry !== "failed");
    return { step: lastStage ? timelineSteps[lastStage] : "robots", failed: true };
  }
  if (siteStatus === "failed") return { step: timelineSteps[stage], failed: true };
  return { step: timelineSteps[stage] };
}

function verifiedAt(time: number | null): Date | null {
  return time === null ? null : new Date(time);
}

export function toolsFromAgent(siteId: string, tools: readonly ToolSummary[]): ToolView[] {
  return tools.map((tool) => ({
    ...tool,
    id: `${siteId}:${tool.name}`,
    lastVerifiedAt: verifiedAt(tool.lastVerifiedAt),
  }));
}

export function toolsFromApi(tools: readonly ToolDto[], now: number): ToolView[] {
  return tools.map(({ id, name, description, kind, verifyStatus, lastVerifiedAt, source }) => ({
    id,
    name,
    description,
    kind,
    verifyStatus,
    lastVerifiedAt: verifiedAt(lastVerifiedAt),
    stale: isStale({ lastVerifiedAt, source }, now),
  }));
}

function approvalStaleNote(tool: ToolView | undefined, now: number): string | null {
  const lastVerifiedAt = tool?.lastVerifiedAt?.getTime() ?? null;
  if (lastVerifiedAt === null) {
    return tool?.verifyStatus === "native" ? null : "This action has not been tested on this site yet.";
  }
  if (!isStale({ lastVerifiedAt }, now)) return null;

  const days = Math.floor((now - lastVerifiedAt) / STALE_AFTER_MS);
  return `Last checked ${days} ${days === 1 ? "day" : "days"} ago.`;
}

export function pendingApproval(
  messages: readonly UIMessage[],
  tools: readonly ToolView[],
  now: number,
): ToolApproval | null {
  for (const message of messages) {
    for (const part of message.parts) {
      if (!isToolUIPart(part) || part.state !== "approval-requested") continue;

      const toolName = getToolName(part);
      const tool = tools.find((candidate) => candidate.name === toolName);
      const inputText = JSON.stringify(part.input ?? {});
      return {
        id: part.approval.id,
        toolCallId: part.toolCallId,
        toolName,
        description: tool?.description ?? "This tool changes something on the site.",
        inputText: inputText.length > 300 ? `${inputText.slice(0, 297)}...` : inputText,
        staleNote: approvalStaleNote(tool, now),
      };
    }
  }
  return null;
}

export function chatMessagesFromUi(messages: readonly UIMessage[]): ChatMessage[] {
  const chat: ChatMessage[] = [];
  for (const { id, role, parts } of messages) {
    if (role === "system") continue;
    const text = parts
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    if (text.trim()) chat.push({ id, role, text });
  }
  return chat;
}
