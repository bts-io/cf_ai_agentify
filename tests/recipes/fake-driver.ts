// In-memory BrowserDriver for runner unit tests. No browser, no network.
import type { BrowserDriver, ListField, WaitState, WaitUntil } from "../../src/worker/recipes/runner";

export type Call = { op: string; args: unknown[] };

export type FakeConfig = {
  /** extract_text results by selector; missing selector means null (no match). */
  texts?: Record<string, string | null>;
  /** extract_attr results by selector then attribute name. */
  attrs?: Record<string, Record<string, string | null>>;
  /** extract_list results by item selector. */
  lists?: Record<string, Array<Record<string, string | null>>>;
  /** Runs after click/submit, for example to simulate a navigation. */
  onAction?: (op: "click" | "submit", selector: string, d: FakeDriver) => void;
  /** Operations that never resolve (to trigger timeouts). */
  hang?: string[];
  /** Operations that throw this error. */
  fail?: Record<string, Error>;
  /** Delay in ms added to every operation except open, currentUrl and close. */
  delayMs?: number;
  /** close() throws after recording the call. */
  closeThrows?: boolean;
};

export class FakeDriver implements BrowserDriver {
  calls: Call[] = [];
  url = "about:blank";
  closed = false;

  constructor(public cfg: FakeConfig = {}) {}

  ops(): string[] {
    return this.calls.map((c) => c.op);
  }

  private async step(op: string, args: unknown[]): Promise<void> {
    this.calls.push({ op, args });
    if (this.cfg.delayMs) {
      await new Promise((r) => setTimeout(r, this.cfg.delayMs));
    }
    if (this.cfg.hang?.includes(op)) {
      await new Promise(() => {});
    }
    const err = this.cfg.fail?.[op];
    if (err) throw err;
  }

  async open(opts: { readOnly: boolean; origin: string }): Promise<void> {
    this.calls.push({ op: "open", args: [opts] });
    const err = this.cfg.fail?.open;
    if (err) throw err;
  }

  async goto(url: string, waitUntil: WaitUntil, timeoutMs: number) {
    await this.step("goto", [url, waitUntil, timeoutMs]);
    this.url = url;
  }

  async fill(selector: string, value: string, timeoutMs: number) {
    await this.step("fill", [selector, value, timeoutMs]);
  }

  async click(selector: string, timeoutMs: number) {
    await this.step("click", [selector, timeoutMs]);
    this.cfg.onAction?.("click", selector, this);
  }

  async select(selector: string, value: string, timeoutMs: number) {
    await this.step("select", [selector, value, timeoutMs]);
  }

  async submit(selector: string, timeoutMs: number) {
    await this.step("submit", [selector, timeoutMs]);
    this.cfg.onAction?.("submit", selector, this);
  }

  async waitFor(selector: string, state: WaitState, timeoutMs: number) {
    await this.step("waitFor", [selector, state, timeoutMs]);
  }

  async text(selector: string, timeoutMs: number) {
    await this.step("text", [selector, timeoutMs]);
    return this.cfg.texts?.[selector] ?? null;
  }

  async attr(selector: string, attr: string, timeoutMs: number) {
    await this.step("attr", [selector, attr, timeoutMs]);
    return this.cfg.attrs?.[selector]?.[attr] ?? null;
  }

  async list(selector: string, fields: Record<string, ListField>, limit: number, timeoutMs: number) {
    await this.step("list", [selector, fields, limit, timeoutMs]);
    return this.cfg.lists?.[selector] ?? [];
  }

  async currentUrl() {
    return this.url;
  }

  async close() {
    this.calls.push({ op: "close", args: [] });
    this.closed = true;
    if (this.cfg.closeThrows) throw new Error("close failed");
  }
}
