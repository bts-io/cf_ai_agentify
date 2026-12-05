import { describe, expect, it } from "vitest";
import { siteStatusBadge, verifyStatusBadge } from "../../src/app/lib/status";
import { SITE_STATUSES, VERIFY_STATUSES } from "../../src/worker/api/types";

const DASHES = /[\u2013\u2014]/;

describe("status vocabulary", () => {
  it("site statuses are the D1 values A3 writes", () => {
    expect([...SITE_STATUSES]).toEqual(["running", "ready", "partial", "blocked", "failed"]);
  });

  it("verify statuses are the union of A3 and A4 values", () => {
    expect([...VERIFY_STATUSES]).toEqual(["passed", "failed", "pending", "unverified_write", "native"]);
  });
});

describe("siteStatusBadge", () => {
  it.each([
    ["running", "Running", "sky"],
    ["ready", "Ready", "emerald"],
    ["partial", "Partial", "amber"],
    ["blocked", "Blocked", "slate"],
    ["failed", "Failed", "rose"],
  ])("%s shows %s in %s", (status, label, tone) => {
    expect(siteStatusBadge(status)).toEqual({ label, tone });
  });

  it.each(["crawling", "queued", "", "READY"])("unknown value %j shows Unknown", (status) => {
    expect(siteStatusBadge(status)).toEqual({ label: "Unknown", tone: "slate" });
  });
});

describe("verifyStatusBadge", () => {
  it.each([
    ["passed", "Passed", "emerald"],
    ["failed", "Failed", "rose"],
    ["pending", "Pending", "slate"],
    ["unverified_write", "Not tested", "amber"],
    ["native", "Native", "sky"],
  ])("%s shows %s in %s", (status, label, tone) => {
    expect(verifyStatusBadge(status)).toEqual({ label, tone });
  });

  it.each(["pass", "fail", "verified", ""])("old or unknown value %j shows Unknown", (status) => {
    expect(verifyStatusBadge(status)).toEqual({ label: "Unknown", tone: "slate" });
  });

  it("no label carries an em or en dash", () => {
    for (const s of [...SITE_STATUSES, ...VERIFY_STATUSES]) {
      expect(siteStatusBadge(s).label + verifyStatusBadge(s).label).not.toMatch(DASHES);
    }
  });
});
