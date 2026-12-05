import { describe, expect, it } from "vitest";
import {
  DEFAULT_RUN_OPTIONS,
  DriverError,
  isBlockedHost,
  renderTemplate,
  runRecipe,
} from "../../src/worker/recipes/runner";
import { LIMITS } from "../../src/worker/recipes/schema";
import { FakeDriver } from "./fake-driver";
import { addToCart, clone, ORIGIN, productDetails, searchProducts, subscribeNewsletter } from "./fixtures";

// biome-ignore lint/suspicious/noExplicitAny: tests build deliberately broken recipes
type Loose = any;

const products = [
  { title: "Red shoe", price: "$40", url: "/products/red-shoe" },
  { title: "Blue shoe", price: "$45", url: "https://shop.example/products/blue-shoe" },
];

function searchDriver(extra: ConstructorParameters<typeof FakeDriver>[0] = {}) {
  return new FakeDriver({ lists: { "#results .product": products }, ...extra });
}

describe("runRecipe: happy path", () => {
  it("runs a read recipe end to end and returns data plus a trace", async () => {
    const d = searchDriver();
    const r = await runRecipe(searchProducts, { query: "shoe" }, d, { origin: ORIGIN });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toEqual({
      products: [
        { title: "Red shoe", price: "$40", url: "https://shop.example/products/red-shoe" },
        { title: "Blue shoe", price: "$45", url: "https://shop.example/products/blue-shoe" },
      ],
    });
    expect(d.ops()).toEqual(["open", "goto", "waitFor", "list", "close"]);
    expect(d.calls[0].args[0]).toEqual({ readOnly: true, origin: ORIGIN });
    expect(d.calls[1].args.slice(0, 2)).toEqual(["https://shop.example/search?q=shoe", "load"]);
    expect(d.calls[2].args.slice(0, 2)).toEqual(["#results", "visible"]);
    expect(d.calls[3].args.slice(0, 3)).toEqual([
      "#results .product",
      { title: { selector: ".title" }, price: { selector: ".price" }, url: { selector: "a", attr: "href" } },
      10,
    ]);

    expect(r.steps).toHaveLength(3);
    expect(r.steps.map((s) => [s.index, s.action, s.status])).toEqual([
      [0, "goto", "ok"],
      [1, "wait_for", "ok"],
      [2, "extract_list", "ok"],
    ]);
    for (const s of r.steps) {
      expect(typeof s.ms).toBe("number");
      expect(s.ms).toBeGreaterThanOrEqual(0);
      expect(s.url).toBe("https://shop.example/search");
    }
    expect(d.closed).toBe(true);
  });

  it("passes the clamped step timeout to every driver call", async () => {
    const d = searchDriver();
    await runRecipe(searchProducts, { query: "shoe" }, d, { origin: ORIGIN, stepTimeoutMs: 1234 });
    expect(d.calls[1].args[2]).toBe(1234);
    expect(d.calls[2].args[2]).toBe(1234);
    expect(d.calls[3].args[3]).toBe(1234);
  });

  it("opens write recipes without the read-only request block", async () => {
    const d = new FakeDriver({ texts: { ".thanks": "Thanks!" } });
    const r = await runRecipe(subscribeNewsletter, { email: "alice@example.com" }, d, {
      origin: ORIGIN,
    });
    expect(r.ok).toBe(true);
    expect(d.calls[0].args[0]).toEqual({ readOnly: false, origin: ORIGIN });
    expect(d.ops()).toEqual(["open", "goto", "fill", "submit", "waitFor", "text", "close"]);
    if (r.ok) expect(r.data).toEqual({ message: "Thanks!" });
  });

  it("resolves extract_attr src and href against the current page", async () => {
    const d = new FakeDriver({
      texts: { h1: "Red shoe", ".price": "$40" },
      attrs: { "img.hero": { src: "/img/red.jpg" } },
    });
    const r = await runRecipe(productDetails, { slug: "red-shoe" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data).toEqual({
        title: "Red shoe",
        price: "$40",
        image: "https://shop.example/img/red.jpg",
      });
    }
  });

  it("uses the selector and value of select and submitting click steps", async () => {
    const d = new FakeDriver({ texts: { ".cart-count": "1" } });
    const r = await runRecipe(addToCart, { slug: "red-shoe", size: "M" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(true);
    expect(d.calls.find((c) => c.op === "select")?.args.slice(0, 2)).toEqual(["#size", "M"]);
    expect(d.calls.find((c) => c.op === "click")?.args[0]).toBe("button.add-to-cart");
  });
});

describe("templates", () => {
  it("URL-encodes values in goto and keeps fill values raw", async () => {
    const d = searchDriver();
    await runRecipe(searchProducts, { query: "red shoes & socks/2" }, d, { origin: ORIGIN });
    expect(d.calls[1].args[0]).toBe("https://shop.example/search?q=red%20shoes%20%26%20socks%2F2");

    const w = new FakeDriver({ texts: { ".thanks": "ok" } });
    await runRecipe(subscribeNewsletter, { email: "a+b@example.com" }, w, { origin: ORIGIN });
    expect(w.calls.find((c) => c.op === "fill")?.args.slice(0, 2)).toEqual(["#email", "a+b@example.com"]);
  });

  it("renders numbers as strings and missing optional params as empty", async () => {
    const d = new FakeDriver({
      texts: { h1: "t", ".price": "p" },
      attrs: { "img.hero": { src: "/i.jpg" } },
    });
    await runRecipe(productDetails, { slug: "x", page: 3 }, d, { origin: ORIGIN });
    expect(d.calls[1].args[0]).toBe("https://shop.example/products/x?page=3");

    const e = new FakeDriver({
      texts: { h1: "t", ".price": "p" },
      attrs: { "img.hero": { src: "/i.jpg" } },
    });
    await runRecipe(productDetails, { slug: "x" }, e, { origin: ORIGIN });
    expect(e.calls[1].args[0]).toBe("https://shop.example/products/x?page=");
  });

  it("renderTemplate substitutes declared values with the chosen encoding", () => {
    expect(renderTemplate("/s?q={{q}}&n={{n}}", { q: "a b", n: 2 }, "url")).toBe("/s?q=a%20b&n=2");
    expect(renderTemplate("{{q}}", { q: "a b/c" }, "raw")).toBe("a b/c");
    expect(renderTemplate("x{{flag}}", { flag: true }, "raw")).toBe("xtrue");
    expect(renderTemplate("x{{missing}}", {}, "raw")).toBe("x");
  });
});

describe("validation before running", () => {
  it("returns INVALID_INPUT with issues and never opens the browser", async () => {
    const d = searchDriver();
    const r = await runRecipe(searchProducts, {}, d, { origin: ORIGIN });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("INVALID_INPUT");
    expect(r.error.issues?.map((i) => i.path)).toContain("query");
    expect(r.steps).toEqual([]);
    expect(d.calls).toEqual([]);
  });

  it("rejects unknown and mistyped input keys", async () => {
    const a = await runRecipe(searchProducts, { query: "x", extra: 1 }, searchDriver(), {
      origin: ORIGIN,
    });
    const b = await runRecipe(searchProducts, { query: 42 }, searchDriver(), { origin: ORIGIN });
    const c = await runRecipe(searchProducts, "query=x", searchDriver(), { origin: ORIGIN });
    for (const r of [a, b, c]) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("INVALID_INPUT");
    }
  });

  it("returns INVALID_RECIPE for a recipe that fails the schema", async () => {
    const bad = clone(searchProducts) as Loose;
    bad.steps[0] = { action: "eval", code: "1" };
    const d = searchDriver();
    const r = await runRecipe(bad, { query: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("INVALID_RECIPE");
      expect(r.steps).toEqual([]);
    }
    expect(d.calls).toEqual([]);
  });

  it.each(["ftp://shop.example", "not a url", "file:///etc/passwd"])(
    "returns INVALID_ORIGIN for %j",
    async (origin) => {
      const d = searchDriver();
      const r = await runRecipe(searchProducts, { query: "x" }, d, { origin });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("INVALID_ORIGIN");
      expect(d.calls).toEqual([]);
    },
  );
});

describe("navigation rules", () => {
  function gotoRecipe(url: string): Loose {
    const r = clone(searchProducts) as Loose;
    r.params = {};
    r.steps = [
      { action: "goto", url },
      { action: "extract_text", selector: "h1", as: "title" },
    ];
    return r;
  }

  it.each([
    "https://evil.example/",
    "http://shop.example/",
    "https://shop.example:8443/",
    "https://www.shop.example/",
  ])("refuses a cross-origin goto to %s", async (url) => {
    const d = new FakeDriver({ texts: { h1: "x" } });
    const r = await runRecipe(gotoRecipe(url), {}, d, { origin: ORIGIN });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("NAVIGATION_BLOCKED");
    expect(r.error.step).toBe(0);
    expect(d.ops()).not.toContain("goto");
    expect(r.steps.map((s) => s.status)).toEqual(["error", "skipped"]);
    expect(d.closed).toBe(true);
  });

  it("refuses when a click leaves the site origin", async () => {
    const r0 = clone(searchProducts) as Loose;
    r0.steps = [
      { action: "goto", url: "/" },
      { action: "click", selector: "a.out" },
      { action: "extract_text", selector: "h1", as: "title" },
    ];
    r0.params = {};
    const d = new FakeDriver({
      texts: { h1: "x" },
      onAction: (_op, _sel, drv) => {
        drv.url = "https://evil.example/landing";
      },
    });
    const r = await runRecipe(r0, {}, d, { origin: ORIGIN });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("NAVIGATION_BLOCKED");
    expect(r.error.step).toBe(1);
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "error", "skipped"]);
    expect(d.ops()).not.toContain("text");
  });

  it("accepts an absolute URL on the same origin", async () => {
    const d = new FakeDriver({ texts: { h1: "x" } });
    const r = await runRecipe(gotoRecipe("https://shop.example/about"), {}, d, { origin: ORIGIN });
    expect(r.ok).toBe(true);
  });

  it("uses only the origin of opts.origin", async () => {
    const d = new FakeDriver({ texts: { h1: "x" } });
    const r = await runRecipe(gotoRecipe("/about"), {}, d, { origin: "https://shop.example/some/page?x=1" });
    expect(r.ok).toBe(true);
    expect(d.calls[0].args[0]).toEqual({ readOnly: true, origin: ORIGIN });
    expect(d.calls[1].args[0]).toBe("https://shop.example/about");
  });
});

describe("private hosts", () => {
  it.each([
    "http://127.0.0.1:8787",
    "http://localhost",
    "http://app.localhost",
    "http://[::1]",
    "http://10" + ".0.0.5",
    "http://192" + ".168.1.1",
    "http://172.16.4.2",
    "http://169.254.169.254",
    "http://100" + ".64.0.1",
    "http://0.0.0.0",
    "http://2130706433",
    "http://0x7f.1",
    "http://printer.local",
    "http://db.internal",
    "http://[fd00::1]",
    "http://[fe80::1]",
    "http://[::ffff:127.0.0.1]",
  ])("refuses origin %s", async (origin) => {
    const d = searchDriver();
    const r = await runRecipe(searchProducts, { query: "x" }, d, { origin });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("PRIVATE_HOST_BLOCKED");
      expect(r.steps).toEqual([]);
    }
    expect(d.calls).toEqual([]);
  });

  it.each([
    ["127.0.0.1", true],
    ["10" + ".1.2.3", true],
    ["172.31.255.255", true],
    ["192" + ".168.0.1", true],
    ["169.254.1.1", true],
    ["100" + ".127.0.1", true],
    ["224.0.0.1", true],
    ["255.255.255.255", true],
    ["localhost", true],
    ["LOCALHOST", true],
    ["foo.localhost", true],
    ["nas.local", true],
    ["svc.internal", true],
    ["::1", true],
    ["[::1]", true],
    ["::", true],
    ["fc00::1", true],
    ["fe80::abcd", true],
    ["::ffff:10" + ".0.0.1", true],
    ["example.com", false],
    ["shop.example", false],
    ["93.184.216.34", false],
    ["172.15.0.1", false],
    ["172.32.0.1", false],
    ["100.63.255.255", false],
    ["2606:4700:4700::1111", false],
    ["[2606:4700:4700::1111]", false],
  ])("isBlockedHost(%j) is %s", (host, blocked) => {
    expect(isBlockedHost(host)).toBe(blocked);
  });
});

describe("timeouts", () => {
  it("fails a hanging step with STEP_TIMEOUT and closes the driver", async () => {
    const d = searchDriver({ hang: ["waitFor"] });
    const r = await runRecipe(searchProducts, { query: "x" }, d, {
      origin: ORIGIN,
      stepTimeoutMs: 50,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("STEP_TIMEOUT");
    expect(r.error.step).toBe(1);
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "timeout", "skipped"]);
    expect(d.closed).toBe(true);
  });

  it("fails with TOTAL_TIMEOUT when the run exceeds its total budget", async () => {
    const d = searchDriver({ delayMs: 40 });
    const r = await runRecipe(searchProducts, { query: "x" }, d, {
      origin: ORIGIN,
      stepTimeoutMs: 1000,
      totalTimeoutMs: 60,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("TOTAL_TIMEOUT");
    expect(r.steps.some((s) => s.status === "timeout")).toBe(true);
    expect(r.steps.at(-1)?.status).not.toBe("ok");
    expect(d.closed).toBe(true);
  });

  it("clamps timeouts to the documented bounds", async () => {
    const d = searchDriver();
    await runRecipe(searchProducts, { query: "x" }, d, { origin: ORIGIN, stepTimeoutMs: 999_999 });
    expect(d.calls[1].args[2]).toBe(DEFAULT_RUN_OPTIONS.maxStepTimeoutMs);
  });
});

describe("output limits", () => {
  it("fails with OUTPUT_TOO_LARGE and returns no data", async () => {
    const big = Array.from({ length: 10 }, (_, i) => ({
      title: `item ${i} ${"x".repeat(500)}`,
      price: "$1",
      url: "/p",
    }));
    const d = new FakeDriver({ lists: { "#results .product": big } });
    const r = await runRecipe(searchProducts, { query: "x" }, d, {
      origin: ORIGIN,
      maxOutputBytes: 1000,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("OUTPUT_TOO_LARGE");
    expect(r).not.toHaveProperty("data");
    expect(r.steps.map((s) => s.status)).toEqual(["ok", "ok", "ok"]);
  });

  it("truncates each extracted string to the text limit", async () => {
    const d = new FakeDriver({
      texts: { h1: "y".repeat(5000), ".price": "$1" },
      attrs: { "img.hero": { src: "/i.jpg" } },
    });
    const r = await runRecipe(productDetails, { slug: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.data.title as string).length).toBe(LIMITS.maxTextChars);
  });

  it("cuts lists to the step limit even if the driver returns more", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ title: `t${i}`, price: "1", url: null }));
    const d = new FakeDriver({ lists: { "#results .product": many } });
    const r = await runRecipe(searchProducts, { query: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.data.products as unknown[]).length).toBe(10);
  });
});

describe("element and driver errors", () => {
  it("fails extract_text with no match as ELEMENT_NOT_FOUND", async () => {
    const d = new FakeDriver({ texts: {}, attrs: { "img.hero": { src: "/i.jpg" } } });
    const r = await runRecipe(productDetails, { slug: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("ELEMENT_NOT_FOUND");
      expect(r.error.step).toBe(1);
    }
  });

  it("returns null for an optional extract with no match", async () => {
    const recipe = clone(productDetails) as Loose;
    recipe.steps[2].optional = true;
    const d = new FakeDriver({ texts: { h1: "t" }, attrs: { "img.hero": { src: "/i.jpg" } } });
    const r = await runRecipe(recipe, { slug: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.price).toBeNull();
  });

  it.each([
    ["NOT_FOUND", "ELEMENT_NOT_FOUND"],
    ["NAVIGATION_FAILED", "NAVIGATION_FAILED"],
    ["TIMEOUT", "STEP_TIMEOUT"],
    ["BROWSER_ERROR", "BROWSER_ERROR"],
  ] as const)("maps DriverError %s to %s", async (driverCode, runCode) => {
    const d = searchDriver({ fail: { waitFor: new DriverError(driverCode, "boom") } });
    const r = await runRecipe(searchProducts, { query: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe(runCode);
      expect(r.error.step).toBe(1);
    }
  });

  it("maps any other thrown error to BROWSER_ERROR and never throws", async () => {
    const d = searchDriver({ fail: { goto: new TypeError("socket closed") } });
    const r = await runRecipe(searchProducts, { query: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BROWSER_ERROR");
    expect(d.closed).toBe(true);
  });

  it("reports a failed open as BROWSER_ERROR with every step skipped", async () => {
    const d = searchDriver({ fail: { open: new Error("no browser") } });
    const r = await runRecipe(searchProducts, { query: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("BROWSER_ERROR");
    expect(r.error.step).toBeUndefined();
    expect(r.steps.map((s) => s.status)).toEqual(["skipped", "skipped", "skipped"]);
  });

  it("ignores an error thrown by close", async () => {
    const d = searchDriver({ closeThrows: true });
    const r = await runRecipe(searchProducts, { query: "x" }, d, { origin: ORIGIN });
    expect(r.ok).toBe(true);
  });
});

describe("trace privacy", () => {
  it("never puts input values into the trace", async () => {
    const d = new FakeDriver({ texts: { ".thanks": "Thanks!" } });
    const r = await runRecipe(subscribeNewsletter, { email: "alice@example.com" }, d, {
      origin: ORIGIN,
    });
    expect(JSON.stringify(r.steps)).not.toContain("alice");

    const s = searchDriver();
    const r2 = await runRecipe(searchProducts, { query: "secretterm" }, s, { origin: ORIGIN });
    expect(JSON.stringify(r2.steps)).not.toContain("secretterm");
  });
});
