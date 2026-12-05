import type { SiteStatus, VerifyStatus } from "../../worker/api/types";

export type Tone = "emerald" | "sky" | "amber" | "rose" | "slate";

type StatusBadge = { label: string; tone: Tone };

const unknown: StatusBadge = { label: "Unknown", tone: "slate" };

const siteBadges = {
  running: { label: "Running", tone: "sky" },
  ready: { label: "Ready", tone: "emerald" },
  partial: { label: "Partial", tone: "amber" },
  blocked: { label: "Blocked", tone: "slate" },
  failed: { label: "Failed", tone: "rose" },
} satisfies Record<SiteStatus, StatusBadge>;

const verifyBadges = {
  passed: { label: "Passed", tone: "emerald" },
  failed: { label: "Failed", tone: "rose" },
  pending: { label: "Pending", tone: "slate" },
  unverified_write: { label: "Not tested", tone: "amber" },
  native: { label: "Native", tone: "sky" },
} satisfies Record<VerifyStatus, StatusBadge>;

export function siteStatusBadge(status: string): StatusBadge {
  return Object.hasOwn(siteBadges, status) ? siteBadges[status as SiteStatus] : unknown;
}

export function verifyStatusBadge(status: string): StatusBadge {
  return Object.hasOwn(verifyBadges, status) ? verifyBadges[status as VerifyStatus] : unknown;
}
