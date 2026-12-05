import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RUN_OPTIONS } from "../../src/worker/recipes/runner";
import { isWebMcpRef, runWebMcpTool } from "../../src/worker/recipes/webmcp-run";
import { FakeDriver } from "./fake-driver";

const ref = {
  source: "webmcp",
  pageUrl: "https://shop.example/demo-shop",
  toolName: "search_products",
} as const;

class WebMcpDriver extends FakeDriver {
  invoked: unknown[] = [];
  async invokeWebMcp(toolName: string, input: Record<string, unknown>) {
    this.invoked.push([toolName, input]);
    return { content: [{ type: "text", text: "Stoneware Mug AUD $18.00" }] };
  }
}

describe("runWebMcpTool", () => {
  it("opens the tool's page, invokes the tool there and closes the browser", async () => {
    const driver = new WebMcpDriver();
    const result = await runWebMcpTool(ref, { query: "mug" }, driver, {
      origin: "https://shop.example",
      kind: "read",
    });
    expect(result).toMatchObject({
      ok: true,
      data: { result: { content: [{ text: "Stoneware Mug AUD $18.00" }] } },
    });
    expect(driver.invoked).toEqual([["search_products", { query: "mug" }]]);
    expect(driver.calls.map((call) => call.op)).toEqual(expect.arrayContaining(["open", "goto", "close"]));
    expect(driver.calls[0]).toEqual({
      op: "open",
      args: [{ readOnly: true, origin: "https://shop.example" }],
    });
  });

  it("refuses a tool page on another origin", async () => {
    const driver = new WebMcpDriver();
    const result = await runWebMcpTool({ ...ref, pageUrl: "https://evil.example/" }, {}, driver, {
      origin: "https://shop.example",
      kind: "read",
    });
    expect(result).toMatchObject({ ok: false, error: { code: "NAVIGATION_BLOCKED" } });
    expect(driver.invoked).toEqual([]);
  });

  it("reports a driver that cannot run page tools", async () => {
    const result = await runWebMcpTool(ref, {}, new FakeDriver(), {
      origin: "https://shop.example",
      kind: "read",
    });
    expect(result).toMatchObject({ ok: false, error: { code: "BROWSER_ERROR" } });
  });

  it("blocks an off-origin redirect before invoking a page tool", async () => {
    const driver = new WebMcpDriver();
    vi.spyOn(driver, "currentUrl").mockResolvedValue("https://other.example/");
    const result = await runWebMcpTool(ref, {}, driver, { origin: "https://shop.example", kind: "read" });
    expect(result).toMatchObject({ ok: false, error: { code: "NAVIGATION_BLOCKED" } });
    expect(driver.invoked).toEqual([]);
    expect(driver.closed).toBe(true);
  });

  it("times out a browser that hangs while opening", async () => {
    vi.useFakeTimers();
    try {
      const driver = new WebMcpDriver();
      let finishOpen!: () => void;
      vi.spyOn(driver, "open").mockReturnValue(new Promise<void>((resolve) => (finishOpen = resolve)));
      const pending = runWebMcpTool(ref, {}, driver, { origin: "https://shop.example", kind: "read" });
      await vi.advanceTimersByTimeAsync(DEFAULT_RUN_OPTIONS.stepTimeoutMs - 1);
      expect(driver.closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      finishOpen();
      expect(await pending).toMatchObject({ ok: false, error: { code: "BROWSER_ERROR" } });
      expect(driver.invoked).toEqual([]);
      expect(driver.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses oversized UTF-8 output without returning partial data", async () => {
    const output = { content: [{ type: "text", text: "é".repeat(DEFAULT_RUN_OPTIONS.maxOutputBytes / 2) }] };
    const driver = new WebMcpDriver();
    vi.spyOn(driver, "invokeWebMcp").mockResolvedValue(output);
    const result = await runWebMcpTool(ref, {}, driver, { origin: "https://shop.example", kind: "read" });
    expect(result).toEqual({
      ok: false,
      error: { code: "BROWSER_ERROR", message: "page tool output too large" },
      steps: [],
    });
    expect(driver.closed).toBe(true);
  });

  it("recognises stored WebMCP references only", () => {
    expect(isWebMcpRef(ref)).toBe(true);
    expect(isWebMcpRef({ name: "search", steps: [] })).toBe(false);
  });
});
