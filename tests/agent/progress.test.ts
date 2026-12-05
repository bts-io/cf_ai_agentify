import { describe, expect, it } from "vitest";
import {
  applyProgress,
  beginRun,
  initialSiteState,
  markRunRunning,
  PROGRESS_LOG_CAP,
  pendingApprovalsFromMessages,
} from "../../src/worker/agents/state";

const NOW = 1_800_000_000_000;

function runningState() {
  const started = beginRun(initialSiteState("example-com"), { url: "https://example.com/", now: NOW });
  if (!started.ok) throw new Error("run should start");
  return markRunRunning(started.state, started.workflowId);
}

describe("applyProgress (workflow progress into synced state)", () => {
  it("updates stage, counters and the log from a crawl event", () => {
    const s = applyProgress(
      runningState(),
      "example-com-r1",
      { stage: "crawl", message: "Crawled /about", pagesDone: 3, pagesTotal: 10 },
      NOW + 1,
    );
    expect(s.progress.stage).toBe("crawl");
    expect(s.progress.message).toBe("Crawled /about");
    expect(s.progress.pagesDone).toBe(3);
    expect(s.progress.pagesTotal).toBe(10);
    expect(s.progress.updatedAt).toBe(NOW + 1);
    expect(s.progress.log.at(-1)).toEqual({ stage: "crawl", message: "Crawled /about", at: NOW + 1 });
  });

  it("keeps earlier counters when a later event leaves them out", () => {
    let s = applyProgress(
      runningState(),
      "example-com-r1",
      { stage: "crawl", pagesDone: 10, pagesTotal: 10 },
      NOW + 1,
    );
    s = applyProgress(
      s,
      "example-com-r1",
      { stage: "verify", toolsTested: 2, toolsPassed: 1, toolsTotal: 5 },
      NOW + 2,
    );
    expect(s.progress.pagesDone).toBe(10);
    expect(s.progress.toolsTested).toBe(2);
    expect(s.progress.toolsPassed).toBe(1);
    expect(s.progress.toolsTotal).toBe(5);
  });

  it("caps the progress log, dropping the oldest entries", () => {
    let s = runningState();
    for (let i = 0; i < PROGRESS_LOG_CAP + 5; i++) {
      s = applyProgress(s, "example-com-r1", { stage: "crawl", message: `page ${i}` }, NOW + i);
    }
    expect(s.progress.log).toHaveLength(PROGRESS_LOG_CAP);
    expect(s.progress.log[0]?.message).toBe("page 5");
  });

  it("marks the run done and the site ready on the done stage", () => {
    const s = applyProgress(
      runningState(),
      "example-com-r1",
      { stage: "done", message: "4 tools saved" },
      NOW + 9,
    );
    expect(s.run.status).toBe("done");
    expect(s.run.finishedAt).toBe(NOW + 9);
    expect(s.site.status).toBe("ready");
  });

  it("marks the run and site failed on the failed stage, keeping the message as the error", () => {
    const s = applyProgress(
      runningState(),
      "example-com-r1",
      { stage: "failed", message: "robots.txt disallows crawling" },
      NOW + 9,
    );
    expect(s.run.status).toBe("failed");
    expect(s.run.error).toBe("robots.txt disallows crawling");
    expect(s.site.status).toBe("failed");
  });

  it("ignores events from a workflow that is not the current run", () => {
    const before = runningState();
    const after = applyProgress(before, "example-com-r0", { stage: "done" }, NOW + 1);
    expect(after).toBe(before);
  });
});

describe("pendingApprovalsFromMessages", () => {
  it("lists tool parts waiting for approval, static and dynamic", () => {
    const messages = [
      { id: "m1", role: "user", parts: [{ type: "text", text: "add to cart" }] },
      {
        id: "m2",
        role: "assistant",
        parts: [
          { type: "tool-search_products", toolCallId: "c1", state: "output-available", input: { q: "x" } },
          { type: "tool-add_to_cart", toolCallId: "c2", state: "approval-requested", input: { sku: "A1" } },
          {
            type: "dynamic-tool",
            toolName: "checkout",
            toolCallId: "c3",
            state: "approval-requested",
            input: {},
          },
        ],
      },
    ];
    expect(pendingApprovalsFromMessages(messages)).toEqual([
      { toolCallId: "c2", toolName: "add_to_cart", input: { sku: "A1" } },
      { toolCallId: "c3", toolName: "checkout", input: {} },
    ]);
  });

  it("returns an empty list when nothing waits", () => {
    expect(pendingApprovalsFromMessages([])).toEqual([]);
  });
});
