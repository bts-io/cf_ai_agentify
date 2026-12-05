// Kitesurf follows target="_blank" links in the same page and still blocks the read recipe's POST.
// It also lacks navigator.serviceWorker. Popup and service worker checks report these cases as not applicable.
import {
  type BrowserContext,
  type BrowserWorker,
  launch,
  type SessionlessBrowser,
} from "@cloudflare/playwright";
import { kitesurfDriver } from "../../src/worker/recipes/kitesurf";
import { runRecipe } from "../../src/worker/recipes/runner";
import type { RecipeInput } from "../../src/worker/recipes/schema";
import demoShop from "../../tests/fixtures/recipe-demo.html";

type Env = { BROWSER: BrowserWorker; SMOKE_TOKEN?: string };
type Check =
  | { pass: boolean; evidence: unknown }
  | { pass: null; status: "not_applicable"; evidence: unknown };

const stepTimeoutMs = 8_000;
const extractHeading = { action: "extract_text", selector: "h1", as: "heading" } as const;

function html(document: string) {
  return new Response(document, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function page(body: string) {
  return html(`<!doctype html><html lang="en"><meta charset="utf-8">${body}</html>`);
}

const popupLink = '<a id="popup-link" href="/popup" target="_blank">Open popup</a>';
const popup = `<h1>Popup</h1><form method="post" action="/popup-post"></form>
<script>document.querySelector("form").submit()</script>`;
const registration = `<p id="registration">Pending</p>
<script>
const result = document.getElementById("registration");
function finish(status, detail) {
  result.textContent = detail || status;
  result.dataset.status = status;
}
(async () => {
  if (!navigator.serviceWorker) return finish("api_unavailable");
  try {
    const worker = await navigator.serviceWorker.register("/service-worker/sw.js");
    if (!worker) return finish("blocked");
    await navigator.serviceWorker.ready;
    finish("posted");
  } catch (error) {
    finish("registration_error", String(error));
  }
})();
</script>`;
const serviceWorker = `self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const response = await fetch("/service-worker/post", { method: "POST" });
    if (!response.ok) throw new Error("POST failed: HTTP " + response.status);
    await self.skipWaiting();
  })());
});`;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function executeSmoke(env: Env, origin: string) {
  // Launch explicitly so Browser Run refusal errors survive the driver's error mapping.
  const browser = await launch(env.BROWSER, { browser: "kitesurf" });
  const driver = () => kitesurfDriver(env.BROWSER, { browser });
  const options = { origin, stepTimeoutMs, totalTimeoutMs: 24_000 };
  const checks: Record<string, Check> = {};

  async function check(name: string, run: () => Promise<Check>) {
    try {
      checks[name] = await run();
    } catch (error) {
      checks[name] = { pass: false, evidence: { error: errorMessage(error) } };
    }
  }

  async function observePost(readOnly: boolean, selector: string, path: string) {
    const activeDriver = driver();
    const evidence: {
      attempted: boolean;
      extraPages: number;
      popupStatus?: number;
      status?: number;
      failure?: string;
    } = { attempted: false, extraPages: 0 };
    let waitForPost: Promise<void> | undefined;
    const matchesPost = (method: string, url: string) => method === "POST" && url === origin + path;

    const run = await runRecipe(
      {
        name: "check_post",
        description: "Activate the smoke fixture and observe its POST.",
        kind: readOnly ? "read" : "write",
        steps: [
          { action: "goto", url: "/demo-shop" },
          { action: "click", selector, submit: !readOnly },
          extractHeading,
        ],
      },
      {},
      {
        ...activeDriver,
        async open(opts) {
          const existing = new Set(browser.contexts());
          await activeDriver.open(opts);
          const context = recipeContext(browser, existing);
          let settled: () => void;
          const finished = new Promise<void>((resolve) => {
            settled = resolve;
          });
          context.on("page", () => {
            evidence.extraPages += 1;
          });
          context.on("request", (request) => {
            if (matchesPost(request.method(), request.url())) evidence.attempted = true;
          });
          context.on("requestfailed", (request) => {
            if (!matchesPost(request.method(), request.url())) return;
            evidence.failure = request.failure()?.errorText;
            settled();
          });
          context.on("response", (response) => {
            if (response.url() === `${origin}/popup`) evidence.popupStatus = response.status();
            if (!matchesPost(response.request().method(), response.url())) return;
            evidence.status = response.status();
            settled();
          });
          waitForPost = finished;
        },
        async close() {
          if (waitForPost) {
            // A popup can start its POST after the opener's click has completed.
            let timer: ReturnType<typeof setTimeout> | null = null;
            try {
              await Promise.race([
                waitForPost,
                new Promise<void>((resolve) => {
                  timer = setTimeout(resolve, 3_000);
                }),
              ]);
            } finally {
              clearTimeout(timer);
            }
          }
          await activeDriver.close();
        },
      },
      options,
    );
    return { run, ...evidence };
  }

  async function postBlocked(selector: string, path: string, popup: boolean): Promise<Check> {
    const control = await observePost(false, selector, path);
    const read = await observePost(true, selector, path);
    const blocked =
      control.status === 200 && read.status === undefined && /blocked_?by_?client/i.test(read.failure ?? "");
    const evidence = { control, read };
    if (popup && blocked && control.extraPages === 0 && read.extraPages === 0) {
      return { pass: null, status: "not_applicable", evidence };
    }
    return {
      pass: blocked && (!popup || (control.extraPages > 0 && read.extraPages > 0)),
      evidence,
    };
  }

  try {
    await check("main_page_post_blocked", () => postBlocked(".add-to-cart", "/cart", false));
    await check("popup_post_blocked", () => postBlocked("#popup-link", "/popup-post", true));
    await check("service_workers_blocked", async () => {
      const control = await serviceWorkerRegistration(browser, origin, "allow");
      const blocked = await serviceWorkerRegistration(browser, origin, "block");
      if (control.status === "api_unavailable" && blocked.status === "api_unavailable") {
        return { pass: null, status: "not_applicable", evidence: { control, blocked } };
      }
      return {
        pass: control.status === "posted" && blocked.status === "blocked",
        evidence: { control, blocked },
      };
    });

    await check("browser_reused", async () => {
      const keeper = await browser.newContext();
      const recipe = (url: string): RecipeInput => ({
        name: "check_reuse",
        description: "Read the fixture heading in a fresh context.",
        kind: "read",
        steps: [{ action: "goto", url }, extractHeading],
      });
      const before = browser.contexts();
      const first = await runRecipe(recipe("/demo-shop"), {}, driver(), options);
      const afterFirst = contextsPreserved(browser, before);
      const second = await runRecipe(recipe("/search"), {}, driver(), options);
      const afterSecond = contextsPreserved(browser, before);
      await keeper.close();
      return {
        pass:
          first.ok &&
          first.data.heading === "Red shoe" &&
          second.ok &&
          second.data.heading === "Search results" &&
          afterFirst &&
          afterSecond,
        evidence: { first, afterFirst, second, afterSecond },
      };
    });

    await check("select_option", async () => {
      const activeDriver = driver();
      try {
        const existing = new Set(browser.contexts());
        await activeDriver.open({ readOnly: false, origin });
        const select = recipeContext(browser, existing).pages()[0].locator("#size");
        await activeDriver.goto(`${origin}/demo-shop`, "load", stepTimeoutMs);
        const initialSize = await select.inputValue({ timeout: stepTimeoutMs });
        await activeDriver.select("#size", "M", stepTimeoutMs);
        const selectedSize = await select.inputValue({ timeout: stepTimeoutMs });
        return { pass: initialSize === "S" && selectedSize === "M", evidence: { initialSize, selectedSize } };
      } finally {
        await activeDriver.close();
      }
    });

    await check("request_submit", async () => {
      const activeDriver = driver();
      const existing = new Set(browser.contexts());
      let apiType: string | undefined;
      let postStatus: number | undefined;
      const result = await runRecipe(
        {
          name: "check_request_submit",
          description: "Submit the fixture cart form and read the server receipt.",
          kind: "write",
          steps: [
            { action: "goto", url: "/demo-shop" },
            { action: "submit", selector: "#cart" },
            { action: "wait_for", selector: "#posted-size" },
            { action: "extract_text", selector: "#posted-size", as: "size" },
          ],
        },
        {},
        {
          ...activeDriver,
          async submit(selector, timeout) {
            const page = recipeContext(browser, existing).pages()[0];
            page.on("response", (response) => {
              if (response.url() === `${origin}/cart` && response.request().method() === "POST") {
                postStatus = response.status();
              }
            });
            apiType = await page
              .locator(selector)
              .evaluate(
                (form) => typeof (form as unknown as { requestSubmit?: unknown }).requestSubmit,
                undefined,
                { timeout },
              );
            await activeDriver.submit(selector, timeout);
          },
        },
        options,
      );
      const pass = postStatus === 200 && result.ok && result.data.size === "S";
      const nativeProbe = pass ? undefined : await diagnoseRequestSubmit(browser, origin);
      return { pass, evidence: { apiType, postStatus, run: result, nativeProbe } };
    });
  } finally {
    await browser.close();
  }

  return checks;
}

function recipeContext(browser: SessionlessBrowser, existing: Set<BrowserContext>) {
  const context = browser.contexts().find((context) => !existing.has(context));
  if (!context) throw new Error("No recipe context");
  return context;
}

function contextsPreserved(browser: SessionlessBrowser, before: BrowserContext[]) {
  const after = browser.contexts();
  return (
    browser.isConnected() &&
    before.length === after.length &&
    before.every((context) => after.includes(context))
  );
}

async function serviceWorkerRegistration(
  browser: SessionlessBrowser,
  origin: string,
  mode: "allow" | "block",
) {
  const context = await browser.newContext({ serviceWorkers: mode });
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/service-worker/`, { timeout: stepTimeoutMs });
    const result = page.locator("#registration[data-status]");
    await result.waitFor({ state: "attached", timeout: stepTimeoutMs });
    return { status: await result.getAttribute("data-status"), detail: await result.textContent() };
  } catch (error) {
    return { status: "error", detail: errorMessage(error) };
  } finally {
    await context.close();
  }
}

async function diagnoseRequestSubmit(browser: SessionlessBrowser, origin: string) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/demo-shop`, { timeout: stepTimeoutMs });
    const evaluationError = await page
      .locator("#cart")
      .evaluate((element) => (element as unknown as { requestSubmit(): void }).requestSubmit(), undefined, {
        timeout: stepTimeoutMs,
      })
      .then(() => undefined, errorMessage);
    const receipt = await page
      .locator("#posted-size")
      .textContent({ timeout: stepTimeoutMs })
      .catch(() => null);
    return { evaluationError, receipt };
  } catch (error) {
    return { error: errorMessage(error) };
  } finally {
    await context.close();
  }
}

function authorized(request: Request, token: string | undefined) {
  const key = request.headers.get("X-Smoke-Token");
  if (!token || !key) return false;
  const encode = new TextEncoder();
  const expected = encode.encode(token);
  const provided = encode.encode(key);
  return expected.length === provided.length && crypto.subtle.timingSafeEqual(expected, provided);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET") {
      switch (url.pathname) {
        case "/smoke":
          if (!authorized(request, env.SMOKE_TOKEN)) return new Response("Unauthorized", { status: 401 });
          try {
            const checks = await executeSmoke(env, url.origin);
            return Response.json(
              { ok: Object.values(checks).every((check) => check.pass !== false), browser: "kitesurf", checks },
              { headers: { "Cache-Control": "no-store" } },
            );
          } catch (error) {
            return Response.json(
              { ok: false, browser: "kitesurf", error: errorMessage(error) },
              { status: 502, headers: { "Cache-Control": "no-store" } },
            );
          }
        case "/demo-shop":
          return html(demoShop.replace("</body>", `${popupLink}</body>`));
        case "/search":
          return page('<h1 id="search-results">Search results</h1>');
        case "/popup":
          return page(popup);
        case "/service-worker/":
          return page(registration);
        case "/service-worker/sw.js":
          return new Response(serviceWorker, { headers: { "Content-Type": "text/javascript" } });
      }
    }
    if (request.method === "POST") {
      switch (url.pathname) {
        case "/cart": {
          const size = (await request.formData()).get("size");
          if (size !== "S" && size !== "M" && size !== "L") {
            return new Response("Invalid size", { status: 400 });
          }
          return page(`<h1>POST received</h1><p id="posted-size">${size}</p>`);
        }
        case "/popup-post":
          return page("<h1>Popup POST received</h1>");
        case "/service-worker/post":
          return new Response("POST received");
      }
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
