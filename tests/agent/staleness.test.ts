import { describe, expect, it } from "vitest";
import { buildSiteTools, isStale, STALE_AFTER_MS } from "../../src/worker/agents/tools";
import { exec, fakeDeps, HOUR, NOW, record } from "./fakes";

describe("isStale", () => {
  it("uses a 24 hour window", () => {
    expect(STALE_AFTER_MS).toBe(24 * HOUR);
  });

  it("is false at exactly 24 hours and true just past it", () => {
    expect(isStale(record({ lastVerifiedAt: NOW - 24 * HOUR }), NOW)).toBe(false);
    expect(isStale(record({ lastVerifiedAt: NOW - 24 * HOUR - 1 }), NOW)).toBe(true);
  });

  it("treats a never-verified tool as stale", () => {
    expect(isStale(record({ lastVerifiedAt: null }), NOW)).toBe(true);
  });
});

describe("stale tool re-verification", () => {
  const stale = () => record({ lastVerifiedAt: NOW - 25 * HOUR });

  it("re-tests a stale tool before running it, then records the new verification time", async () => {
    const { deps, calls } = fakeDeps();
    const { tools } = buildSiteTools([stale()], deps);
    const out = await exec(tools.search_products, { q: "shoes" });
    const order = calls.map((c) => c.fn).filter((fn) => ["verify", "markVerified", "run"].includes(fn));
    expect(order).toEqual(["verify", "markVerified", "run"]);
    expect(calls.find((c) => c.fn === "markVerified")?.args).toEqual(["tool-1", NOW]);
    expect((out as { ok: boolean }).ok).toBe(true);
  });

  it("re-tests only once per tool build: a second call after a passing re-test runs directly", async () => {
    const { deps, calls } = fakeDeps();
    const { tools } = buildSiteTools([stale()], deps);
    await exec(tools.search_products, { q: "a" });
    await exec(tools.search_products, { q: "b" });
    expect(calls.filter((c) => c.fn === "verify")).toHaveLength(1);
    expect(calls.filter((c) => c.fn === "run")).toHaveLength(2);
  });

  it("marks the tool failed in D1, tells the agent, and does not run it when the re-test fails", async () => {
    const { deps, calls } = fakeDeps({ verify: async () => ({ ok: false, error: "button #add missing" }) });
    const { tools } = buildSiteTools([stale()], deps);
    const out = await exec(tools.search_products, { q: "shoes" });
    expect(calls.some((c) => c.fn === "run")).toBe(false);
    expect(calls.find((c) => c.fn === "markFailed")?.args).toEqual(["tool-1", NOW, "button #add missing"]);
    expect(calls.find((c) => c.fn === "onToolFailed")?.args).toEqual([
      "search_products",
      "button #add missing",
    ]);
    expect(out).toMatchObject({ ok: false, error: "tool_failed_verification" });
    expect(String((out as { message: string }).message)).toMatch(/tell the user/i);
  });

  it("refuses later calls to a tool whose re-test failed without re-testing again", async () => {
    const { deps, calls } = fakeDeps({ verify: async () => ({ ok: false, error: "gone" }) });
    const { tools } = buildSiteTools([stale()], deps);
    await exec(tools.search_products, { q: "a" });
    const second = await exec(tools.search_products, { q: "b" });
    expect(calls.filter((c) => c.fn === "verify")).toHaveLength(1);
    expect(second).toMatchObject({ ok: false, error: "tool_failed_verification" });
  });

  it("requires approval with a staleness warning and skips re-testing stale write tools", async () => {
    const { deps, calls, approvals } = fakeDeps();
    const { tools, toolApproval, approvalForCall, recordApproval } = buildSiteTools(
      [record({ name: "add_to_cart", kind: "write", lastVerifiedAt: NOW - 48 * HOUR })],
      deps,
    );
    expect(toolApproval.add_to_cart).toBe("user-approval");
    expect(approvalForCall("add_to_cart")).toMatchObject({
      type: "user-approval",
      reason: "Last checked 2 days ago.",
    });
    await recordApproval({ toolCallId: "call-1", toolName: "add_to_cart", input: { q: "x" } });
    approvals.decide("call-1", true);
    await exec(tools.add_to_cart, { q: "x" });
    const order = calls.map((c) => c.fn).filter((fn) => ["verify", "run"].includes(fn));
    expect(order).toEqual(["run"]);
  });
});
