import { describe, expect, it } from "vitest";
import {
  beginRun,
  initialSiteState,
  markRunFailedToStart,
  markRunRunning,
} from "../../src/worker/agents/state";

const NOW = 1_800_000_000_000;

function fresh(siteId = "example-com") {
  return initialSiteState(siteId);
}

describe("beginRun (startAgentify guard)", () => {
  it("starts the first run and moves the state to starting with a per-site workflow id", () => {
    const res = beginRun(fresh(), { url: "https://example.com/", now: NOW });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.workflowId).toBe("example-com-r1");
    expect(res.state.run.status).toBe("starting");
    expect(res.state.run.workflowId).toBe("example-com-r1");
    expect(res.state.run.seq).toBe(1);
    expect(res.state.run.startedAt).toBe(NOW);
    expect(res.state.site.url).toBe("https://example.com/");
    expect(res.state.site.origin).toBe("https://example.com");
    expect(res.state.site.status).toBe("agentifying");
  });

  it("refuses a second run while the first is starting", () => {
    const first = beginRun(fresh(), { url: "https://example.com/", now: NOW });
    if (!first.ok) throw new Error("first run should start");
    const second = beginRun(first.state, { url: "https://example.com/", now: NOW + 1 });
    expect(second).toEqual({ ok: false, reason: "already_running" });
  });

  it("refuses a second run while the first is running", () => {
    const first = beginRun(fresh(), { url: "https://example.com/", now: NOW });
    if (!first.ok) throw new Error("first run should start");
    const running = markRunRunning(first.state, "example-com-r1");
    expect(running.run.status).toBe("running");
    const second = beginRun(running, { url: "https://example.com/other", now: NOW + 1 });
    expect(second).toEqual({ ok: false, reason: "already_running" });
  });

  it("allows a new run after the previous one finished, with the next sequence number", () => {
    const first = beginRun(fresh(), { url: "https://example.com/", now: NOW });
    if (!first.ok) throw new Error("first run should start");
    const done = {
      ...first.state,
      run: { ...first.state.run, status: "done" as const, finishedAt: NOW + 5 },
    };
    const again = beginRun(done, { url: "https://example.com/", now: NOW + 10 });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.workflowId).toBe("example-com-r2");
    expect(again.state.run.seq).toBe(2);
  });

  it("allows a new run after the workflow failed to start", () => {
    const first = beginRun(fresh(), { url: "https://example.com/", now: NOW });
    if (!first.ok) throw new Error("first run should start");
    const failed = markRunFailedToStart(first.state, "binding error", NOW + 1);
    expect(failed.run.status).toBe("failed");
    expect(failed.run.error).toBe("binding error");
    expect(failed.site.status).toBe("failed");
    expect(beginRun(failed, { url: "https://example.com/", now: NOW + 2 }).ok).toBe(true);
  });

  it("refuses non-http(s) and malformed URLs", () => {
    expect(beginRun(fresh(), { url: "ftp://example.com/", now: NOW })).toEqual({
      ok: false,
      reason: "invalid_url",
    });
    expect(beginRun(fresh(), { url: "not a url", now: NOW })).toEqual({ ok: false, reason: "invalid_url" });
    expect(beginRun(fresh(), { url: "javascript:alert(1)", now: NOW })).toEqual({
      ok: false,
      reason: "invalid_url",
    });
  });

  it("refuses a URL whose origin differs from the site's recorded origin", () => {
    const first = beginRun(fresh(), { url: "https://example.com/", now: NOW });
    if (!first.ok) throw new Error("first run should start");
    const done = { ...first.state, run: { ...first.state.run, status: "done" as const } };
    expect(beginRun(done, { url: "https://other.example/", now: NOW + 1 })).toEqual({
      ok: false,
      reason: "origin_mismatch",
    });
  });
});
