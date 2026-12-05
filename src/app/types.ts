import type { VerifyStatus } from "../worker/api/types";

export type { SiteStatus, VerifyStatus } from "../worker/api/types";

export const crawlSteps = ["robots", "crawl", "webmcp", "infer", "verify", "done"] as const;

export interface CrawlProgress {
  step: (typeof crawlSteps)[number];
  failed?: boolean;
}

export interface ToolView {
  id: string;
  name: string;
  description: string;
  kind: "read" | "write";
  verifyStatus: VerifyStatus;
  lastVerifiedAt: Date | null;
  stale: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

export interface ToolApproval {
  id: string;
  toolCallId: string;
  toolName: string;
  description: string;
  inputText: string;
  staleNote: string | null;
}

export type ApprovalDecision = "approve" | "deny";
