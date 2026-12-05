import type { BrowserHandle } from "./tools";

export const BROWSER_IDLE_SECONDS = 60;

export class BrowserBusyError extends Error {}

export class BrowserSessionHolder<B extends BrowserHandle> {
  private browser?: B;
  private connecting?: Promise<B>;
  private lastUsedAt = 0;
  private activeRuns = 0;
  private checkPending = false;
  private scheduling?: Promise<void>;

  constructor(
    private readonly opts: {
      connect: () => Promise<B>;
      allowConnect?: (ip: string | null) => Promise<boolean>;
      now: () => number;
      scheduleCheck: (delaySeconds: number) => Promise<void>;
      idleSeconds?: number;
    },
  ) {}

  async acquire(ip: string | null = null): Promise<B> {
    if (this.browser?.isConnected?.() === false) this.invalidate(this.browser);
    let browser = this.browser;
    if (!browser) {
      this.connecting ??= this.connect(ip)
        .then((connected) => {
          this.browser = connected;
          return connected;
        })
        .finally(() => {
          this.connecting = undefined;
        });
      browser = await this.connecting;
    }
    this.lastUsedAt = this.opts.now();
    try {
      await this.scheduleCheck(this.idleSeconds);
    } catch (error) {
      this.invalidate(browser);
      throw error;
    }
    return browser;
  }

  async use<T>(browser: B, run: () => Promise<T>): Promise<T> {
    if (this.browser !== browser) throw new Error("Browser session is closed");
    this.activeRuns++;
    try {
      return await run();
    } finally {
      if (this.browser === browser) {
        this.activeRuns--;
        this.lastUsedAt = this.opts.now();
      }
    }
  }

  async closeIfIdle(): Promise<"closed" | "rescheduled" | "none"> {
    this.checkPending = false;
    const browser = this.browser;
    if (!browser) return "none";
    const remaining = this.idleSeconds * 1000 - (this.opts.now() - this.lastUsedAt);
    if (this.activeRuns > 0 || remaining > 0) {
      await this.scheduleCheck(this.activeRuns > 0 ? this.idleSeconds : Math.ceil(remaining / 1000));
      return "rescheduled";
    }

    this.browser = undefined;
    await this.close(browser);
    return "closed";
  }

  invalidate(browser: B | undefined = this.browser): void {
    if (!browser || this.browser !== browser) return;
    this.browser = undefined;
    this.activeRuns = 0;
    void this.close(browser);
  }

  isOpen(): boolean {
    return this.browser !== undefined;
  }

  private get idleSeconds(): number {
    return this.opts.idleSeconds ?? BROWSER_IDLE_SECONDS;
  }

  private async connect(ip: string | null): Promise<B> {
    if (this.opts.allowConnect && !(await this.opts.allowConnect(ip))) throw new BrowserBusyError();
    return this.opts.connect();
  }

  private async scheduleCheck(delaySeconds: number): Promise<void> {
    if (this.scheduling) return this.scheduling;
    if (this.checkPending) return;
    this.scheduling = this.opts.scheduleCheck(delaySeconds);
    try {
      await this.scheduling;
      this.checkPending = true;
    } finally {
      this.scheduling = undefined;
    }
  }

  private async close(browser: B): Promise<void> {
    try {
      await browser.close();
    } catch {
      // A disconnected browser may already be closed.
    }
  }
}
