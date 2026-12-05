import {
  type Browser,
  type BrowserContext,
  type BrowserWorker,
  launch,
  type Page,
  type SessionlessBrowser,
} from "@cloudflare/playwright";
import { type BrowserDriver, DriverError } from "./runner";

// Keep Playwright out of the runner so the Workers unit tests can use a fake driver.

// These types describe the DOM inside callbacks that Playwright runs in the page.
interface PageElement {
  closest(selector: string): PageElement | null;
  querySelector(selector: string): PageElement | null;
  getAttribute(name: string): string | null;
  textContent: string | null;
}

interface PageForm extends PageElement {
  requestSubmit(): void;
}

declare const HTMLFormElement: { new (): PageForm };

type RunSession = { resource?: BrowserContext | SessionlessBrowser; page?: Page };

function locator(page: Page, selector: string) {
  return page.locator(`css=${selector}`);
}

async function browserCall<T>(action: () => T | Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof DriverError) throw error;
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new DriverError("TIMEOUT", "browser operation timed out");
    }
    throw new DriverError("BROWSER_ERROR", "browser error");
  }
}

export function kitesurfDriver(
  binding: BrowserWorker,
  opts?: { browser?: Browser | SessionlessBrowser },
): BrowserDriver {
  let active: RunSession | undefined;

  function onPage<T>(action: (page: Page) => T | Promise<T>): Promise<T> {
    return browserCall(() => {
      if (!active?.page) throw new DriverError("BROWSER_ERROR", "browser page is not open");
      return action(active.page);
    });
  }

  return {
    async open({ readOnly }) {
      const run: RunSession = {};
      active = run;
      await browserCall(async () => {
        const contextOptions = readOnly ? { serviceWorkers: "block" as const } : undefined;
        const resource = opts?.browser
          ? await opts.browser.newContext(contextOptions)
          : await launch(binding, { browser: "kitesurf" });
        // An open that finishes after the runner times out still owns its resource.
        if (active !== run) {
          await resource.close();
          return;
        }
        run.resource = resource;
        const page = await resource.newPage(opts?.browser ? undefined : contextOptions);
        if (active !== run) return;
        if (readOnly) {
          await page
            .context()
            .route("**/*", (route) =>
              ["GET", "HEAD", "OPTIONS"].includes(route.request().method())
                ? route.continue()
                : route.abort("blockedbyclient"),
            );
        }
        run.page = page;
      });
    },
    goto(url, waitUntil, timeout) {
      return onPage(async (page) => {
        const status = (await page.goto(url, { waitUntil, timeout }))?.status();
        if (status !== undefined && status >= 400) {
          throw new DriverError("NAVIGATION_FAILED", `HTTP ${status}`);
        }
      });
    },
    fill(selector, value, timeout) {
      return onPage((page) => locator(page, selector).first().fill(value, { timeout }));
    },
    click(selector, timeout) {
      return onPage((page) => locator(page, selector).first().click({ timeout }));
    },
    select(selector, value, timeout) {
      return onPage(async (page) => {
        await locator(page, selector).first().selectOption(value, { timeout });
      });
    },
    submit(selector, timeout) {
      return onPage(async (page) => {
        // Kitesurf can run a page timer before it delivers the evaluation result.
        // Release the form submission from the driver once that result is in hand.
        const callbackName = `__agentify_submit_${crypto.randomUUID()}`;
        let release!: (allowed: boolean) => void;
        const ready = new Promise<boolean>((resolve) => {
          release = resolve;
        });
        let result: "ok" | "no form" | undefined;
        try {
          await page.exposeFunction(callbackName, () => ready);
          result = await locator(page, selector)
            .first()
            .evaluate(
              (target, name) => {
                const element = target as unknown as PageElement;
                const form = element instanceof HTMLFormElement ? element : element.closest("form");
                if (!(form instanceof HTMLFormElement)) return "no form";
                const canSubmit = (globalThis as unknown as Record<string, () => Promise<boolean>>)[name];
                void canSubmit().then((allowed) => {
                  if (allowed) form.requestSubmit();
                });
                return "ok";
              },
              callbackName,
              { timeout },
            );
        } finally {
          release(result === "ok");
        }
        if (result === "no form") throw new DriverError("NOT_FOUND", "no form");
      });
    },
    waitFor(selector, state, timeout) {
      return onPage((page) => locator(page, selector).first().waitFor({ state, timeout }));
    },
    text(selector, timeout) {
      return onPage(async (page) => {
        const elements = locator(page, selector);
        if ((await elements.count()) === 0) return null;
        const text = await elements.first().textContent({ timeout });
        return text?.replace(/\s+/g, " ").trim() ?? null;
      });
    },
    attr(selector, attr, timeout) {
      return onPage(async (page) => {
        const elements = locator(page, selector);
        if ((await elements.count()) === 0) return null;
        return elements.first().getAttribute(attr, { timeout });
      });
    },
    list(selector, fields, limit) {
      return onPage((page) =>
        locator(page, selector).evaluateAll(
          (elements, args) => {
            const items = elements as unknown as PageElement[];
            return items.slice(0, args.limit).map((item) =>
              Object.fromEntries(
                Object.entries(args.fields).map(([key, field]) => {
                  const target = field.selector ? item.querySelector(field.selector) : item;
                  if (!target) return [key, null];
                  const value = field.attr
                    ? target.getAttribute(field.attr)
                    : (target.textContent?.replace(/\s+/g, " ").trim() ?? null);
                  return [key, value];
                }),
              ),
            );
          },
          { fields, limit },
        ),
      );
    },
    currentUrl() {
      return onPage((page) => page.url());
    },
    invokeWebMcp(toolName, input, timeout) {
      return onPage(async (page) => {
        const session = await page.context().newCDPSession(page);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const expired = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new DriverError("TIMEOUT", "page tool timed out")), timeout);
          });
          const responses = new Map<string, { status: string; output?: unknown; errorText?: string }>();
          let notify = () => {};
          session.on("WebMCP.toolResponded", (event) => {
            responses.set(event.invocationId, event);
            notify();
          });
          const registered = new Promise<string>((resolve) => {
            session.on("WebMCP.toolsAdded", ({ tools }) => {
              const found = tools.find((tool) => tool.name === toolName);
              if (found) resolve(found.frameId);
            });
          });
          await Promise.race([session.send("WebMCP.enable"), expired]);
          const frameId = await Promise.race([registered, expired]);
          const { invocationId } = await Promise.race([
            session.send("WebMCP.invokeTool", {
              frameId,
              toolName,
              input: input as Record<string, string>,
            }),
            expired,
          ]);
          const response = await Promise.race([
            new Promise<{ status: string; output?: unknown; errorText?: string }>((resolve) => {
              notify = () => {
                const found = responses.get(invocationId);
                if (found) resolve(found);
              };
              notify();
            }),
            expired,
          ]);
          if (response.status !== "Completed") {
            throw new DriverError("BROWSER_ERROR", response.errorText ?? "page tool failed");
          }
          return response.output;
        } finally {
          if (timer !== undefined) clearTimeout(timer);
          await session.detach().catch(() => {});
        }
      });
    },
    close() {
      const resource = active?.resource;
      active = undefined;
      return browserCall(async () => {
        await resource?.close();
      });
    },
  };
}
