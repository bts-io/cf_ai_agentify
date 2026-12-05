export const SITE_STATUSES = ["running", "ready", "partial", "blocked", "failed"] as const;
export const VERIFY_STATUSES = ["passed", "failed", "pending", "unverified_write", "native"] as const;

export type SiteStatus = (typeof SITE_STATUSES)[number];
export type VerifyStatus = (typeof VERIFY_STATUSES)[number];

export interface SiteDetail {
  id: string;
  url: string;
  origin: string;
  name: string;
  status: string;
  createdAt: number;
  updatedAt: number;
}

export type SiteListItem = Omit<SiteDetail, "createdAt"> & { toolCount: number };

export interface ToolDto {
  id: string;
  name: string;
  description: string;
  kind: "read" | "write";
  source: "inferred" | "webmcp";
  verifyStatus: VerifyStatus;
  lastVerifiedAt: number | null;
}

export type CreateSiteResponse =
  | { siteId: string; status: "running"; started: true; runId: string }
  | { siteId: string; status: string; started: false; existing: true };

export interface SiteResponse {
  site: SiteDetail & { toolCount: number };
  tools: ToolDto[];
  mcpUrl: string;
}
