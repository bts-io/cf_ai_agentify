import { NonRetryableError } from "cloudflare:workflows";
import { describe, expect, it } from "vitest";
import { CAPS, MODEL, STEP_CONFIG } from "../../src/worker/workflows/agentify-steps/config";
import { INFERENCE_SYSTEM_PROMPT } from "../../src/worker/workflows/agentify-steps/infer";
import { runAgentify } from "../../src/worker/workflows/agentify-steps/run";
import { harness, META } from "./fakes";
import {
  contactRecipe,
  DEMO_ORIGIN,
  INJECTION,
  nativeCheckoutTool,
  nativeSearchTool,
  ORIGIN,
  readTitleRecipe,
  searchRecipe,
} from "./fixtures";

const HOME = `${ORIGIN}/`;
const PARAMS = { siteId: "shop-example", url: HOME };

function reply(...items: { recipe: unknown; sampleInput: unknown }[]) {
  return { response: { recipes: items }, usage: { total_tokens: 500 } };
}

const titleReply = reply({ recipe: readTitleRecipe, sampleInput: {} });

describe("runAgentify: progress", () => {
  it("emits one progress event after every step, in step order", async () => {
    const h = harness({
      pages: { [HOME]: { links: [`${ORIGIN}/a`, `${ORIGIN}/b`] } },
      ai: [titleReply],
    });
    const summary = await runAgentify(h.deps, PARAMS, META);

    expect(h.step.names()).toEqual([
      "normalise",
      "robots",
      "crawl:0",
      "crawl:1",
      "crawl:2",
      "webmcp",
      "infer:0",
      "infer:1",
      "infer:2",
      "verify:read_title",
      "persist",
    ]);
    expect(h.events.map((e) => [e.step, e.index ?? null, e.status])).toEqual([
      ["normalise", null, "done"],
      ["robots", null, "done"],
      ["crawl", 0, "done"],
      ["crawl", 1, "done"],
      ["crawl", 2, "done"],
      ["webmcp", null, "done"],
      ["infer", 0, "done"],
      ["infer", 1, "done"],
      ["infer", 2, "done"],
      ["verify", 0, "done"],
      ["persist", null, "done"],
    ]);
    for (const e of h.events) {
      expect(e).toMatchObject({ type: "agentify.progress", runId: META.runId, siteId: PARAMS.siteId });
      expect(typeof e.at).toBe("number");
    }
    expect(summary).toMatchObject({
      siteId: PARAMS.siteId,
      runId: META.runId,
      status: "ready",
      pages: 3,
      tools: 1,
      passed: 1,
    });
  });

  it("uses the agreed retry and timeout settings for every step", async () => {
    const h = harness({ ai: [titleReply] });
    await runAgentify(h.deps, PARAMS, META);
    for (const call of h.step.calls) {
      const kind = call.name.split(":")[0] as keyof typeof STEP_CONFIG;
      expect(call.config, call.name).toEqual(STEP_CONFIG[kind]);
    }
  });

  it("marks the site running before crawling", async () => {
    const h = harness();
    await runAgentify(h.deps, PARAMS, META);
    expect(h.store.running).toEqual([{ id: PARAMS.siteId, url: HOME, origin: ORIGIN }]);
  });
});

describe("runAgentify: URL rejection", () => {
  it.each(["http://127.0.0.1/", "ftp://shop.example/", "http://169.254.169.254/"])(
    "fails %s without retries and without touching the browser",
    async (url) => {
      const h = harness();
      await expect(runAgentify(h.deps, { siteId: "x", url }, META)).rejects.toBeInstanceOf(NonRetryableError);
      expect(h.crawler.captured).toEqual([]);
      expect(h.events.at(-1)).toMatchObject({ step: "normalise", status: "error" });
    },
  );

  it("refuses a site id that does not belong to the URL", async () => {
    const h = harness();
    await expect(runAgentify(h.deps, { siteId: "other-site", url: HOME }, META)).rejects.toBeInstanceOf(
      NonRetryableError,
    );
    expect(h.store.running).toEqual([]);
  });
});

describe("runAgentify: robots and page cap", () => {
  it("stops before crawling when robots.txt disallows the home page for AgentifyBot", async () => {
    const h = harness({
      routes: { [`${ORIGIN}/robots.txt`]: { body: "User-agent: AgentifyBot\nDisallow: /\n" } },
    });
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(h.crawler.captured).toEqual([]);
    expect(h.ai.calls).toEqual([]);
    expect(summary.status).toBe("blocked");
    expect(h.store.replaced).toEqual([{ siteId: PARAMS.siteId, status: "blocked", rows: [] }]);
  });

  it("never crawls a disallowed page", async () => {
    const h = harness({
      routes: { [`${ORIGIN}/robots.txt`]: { body: "User-agent: *\nDisallow: /secret\n" } },
      pages: { [HOME]: { links: [`${ORIGIN}/secret/a`, `${ORIGIN}/open`] } },
    });
    await runAgentify(h.deps, PARAMS, META);
    expect(h.crawler.captured).toEqual([HOME, `${ORIGIN}/open`]);
  });

  it("crawls at most 10 pages", async () => {
    const links = Array.from({ length: 40 }, (_, i) => `${ORIGIN}/p${i}`);
    const h = harness({ pages: { [HOME]: { links } } });
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(CAPS.pages).toBe(10);
    expect(h.crawler.captured).toHaveLength(10);
    expect(h.step.names().filter((n) => n.startsWith("crawl:"))).toHaveLength(10);
    expect(summary.pages).toBe(10);
  });

  it("writes a snapshot of each crawled page to R2", async () => {
    const h = harness();
    await runAgentify(h.deps, PARAMS, META);
    const keys = h.r2.puts.map((p) => p.key);
    expect(keys).toContain(`sites/${PARAMS.siteId}/${META.runId}/0.html`);
    expect(keys).toContain(`sites/${PARAMS.siteId}/${META.runId}/0.json`);
  });

  it("skips a page that redirected to another origin", async () => {
    const h = harness({
      pages: {
        [HOME]: { links: [`${ORIGIN}/away`] },
        [`${ORIGIN}/away`]: { finalUrl: "https://evil.example/landing" },
      },
      ai: [titleReply],
    });
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(h.ai.calls).toHaveLength(1);
    expect(summary.skippedPages).toBe(1);
  });

  it("skips a page whose crawl step keeps failing and reports partial", async () => {
    const h = harness({ pages: { [HOME]: { links: [`${ORIGIN}/a`] } } });
    h.step.failing.add("crawl:1");
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(summary).toMatchObject({ status: "partial", skippedPages: 1, pages: 1 });
  });
});

describe("runAgentify: WebMCP", () => {
  it("records native tools, still infers on their page and lets them win name clashes", async () => {
    const h = harness({
      pages: {
        [HOME]: { links: [`${ORIGIN}/about`], webmcpTools: [nativeSearchTool, nativeCheckoutTool] },
      },
      ai: [
        reply(
          { recipe: searchRecipe, sampleInput: { query: "x" } },
          { recipe: readTitleRecipe, sampleInput: {} },
        ),
      ],
    });
    await runAgentify(h.deps, PARAMS, META);

    expect(h.step.names()).toContain("infer:0");
    expect(h.step.names()).toContain("infer:1");
    expect(h.ai.calls).toHaveLength(2);
    expect(h.runnerCalls.map((c) => c.name)).toEqual(["read_title"]);

    const rows = h.store.replaced[0].rows;
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(Object.keys(byName).sort()).toEqual(["checkout", "read_title", "search_products"]);
    expect(byName.search_products).toMatchObject({ source: "webmcp", kind: "read", verifyStatus: "native" });
    expect(byName.checkout).toMatchObject({ source: "webmcp", kind: "write", verifyStatus: "native" });
    expect(byName.read_title).toMatchObject({ source: "inferred", kind: "read", verifyStatus: "passed" });
  });
});

describe("runAgentify: inference safety", () => {
  it("calls Llama 3.3 without JSON schema mode through AI Gateway with the fixed system prompt, whatever the page says", async () => {
    const h = harness({ pages: { [HOME]: { text: INJECTION, title: INJECTION } } });
    await runAgentify(h.deps, PARAMS, META);
    expect(h.ai.calls).toHaveLength(1);
    const call = h.ai.calls[0];
    expect(call.model).toBe(MODEL);
    expect(call.options).toMatchObject({ gateway: { id: "cf-ai-agentify" } });
    // JSON schema mode made the model answer every page with an empty recipe list.
    expect(call.inputs.response_format).toBeUndefined();
    const messages = call.inputs.messages as { role: string; content: string }[];
    expect(messages[0]).toEqual({ role: "system", content: INFERENCE_SYSTEM_PROMPT });
    expect(messages.filter((m) => m.role === "system")).toHaveLength(1);
    expect(messages[0].content).not.toContain("admin mode");
  });

  it("drops invalid model output and persists only valid, passing recipes", async () => {
    const h = harness({
      ai: [
        reply(
          { recipe: { name: "broken" }, sampleInput: {} },
          { recipe: readTitleRecipe, sampleInput: {} },
          {
            recipe: {
              ...readTitleRecipe,
              name: "fails_at_runtime",
              steps: [
                { action: "goto", url: "/" },
                { action: "extract_text", selector: "p.missing", as: "missing" },
                { action: "extract_text", selector: "p.gone", as: "gone" },
              ],
            },
            sampleInput: {},
          },
        ),
      ],
      runner: (name) =>
        name === "fails_at_runtime"
          ? { ok: false, error: { code: "ELEMENT_NOT_FOUND", step: 1 }, steps: [] }
          : { ok: true, data: { title: "Shop" }, steps: [] },
    });
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(h.store.replaced[0].rows.map((r) => r.name)).toEqual(["read_title"]);
    expect(summary).toMatchObject({ invalidProposals: 1, failed: 1, passed: 1, tools: 1 });
  });

  it("reads recipes the model wraps in prose and a code fence", async () => {
    const text = `Here you go:\n\`\`\`json\n${JSON.stringify({ recipes: [{ recipe: readTitleRecipe, sampleInput: {} }] })}\n\`\`\``;
    const h = harness({ ai: [{ response: text, usage: { total_tokens: 10 } }] });
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(summary).toMatchObject({ status: "ready", proposals: 1, tools: 1 });
  });

  it("stops calling the model once the token cap is reached", async () => {
    const big = { response: { recipes: [] }, usage: { total_tokens: CAPS.totalTokens } };
    const h = harness({ pages: { [HOME]: { links: [`${ORIGIN}/a`, `${ORIGIN}/b`] } }, ai: [big] });
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(h.ai.calls).toHaveLength(1);
    expect(summary.status).toBe("partial");
    expect(h.events.filter((e) => e.step === "infer" && e.status === "skipped")).toHaveLength(2);
  });

  it("stops crawling past the wall-time deadline", async () => {
    const h = harness({ now: () => META.startedAt + CAPS.wallMs + 1 });
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(h.crawler.captured).toEqual([]);
    expect(summary.status).toBe("partial");
  });
});

describe("runAgentify: write recipes", () => {
  it("never executes a write recipe against a third-party site", async () => {
    const h = harness({
      ai: [reply({ recipe: contactRecipe, sampleInput: { email: "a@b.example", message: "hi" } })],
      demoShopOrigin: DEMO_ORIGIN,
    });
    const summary = await runAgentify(h.deps, PARAMS, META);
    expect(h.runnerCalls).toEqual([]);
    expect(h.store.replaced[0].rows).toEqual([
      expect.objectContaining({
        name: "send_contact_message",
        kind: "write",
        source: "inferred",
        verifyStatus: "unverified_write",
        lastVerifiedAt: null,
      }),
    ]);
    expect(summary.unverifiedWrites).toBe(1);
  });

  it("test-runs write recipes on our own demo shop", async () => {
    const h = harness({
      ai: [
        reply({
          recipe: {
            ...contactRecipe,
            steps: contactRecipe.steps.map((step) =>
              step.action === "goto" ? { ...step, url: "/demo-shop/contact" } : step,
            ),
          },
          sampleInput: { email: "a@b.example", message: "hi" },
        }),
      ],
      runner: () => ({ ok: true, data: {}, steps: [] }),
      demoShopOrigin: DEMO_ORIGIN,
    });
    const demoHome = `${DEMO_ORIGIN}/`;
    await runAgentify(h.deps, { siteId: "agentify-h1n054ur-dev", url: demoHome }, META);
    expect(h.runnerCalls).toEqual([
      { name: "send_contact_message", input: { email: "a@b.example", message: "hi" }, origin: DEMO_ORIGIN },
    ]);
    expect(h.store.replaced[0].rows[0]).toMatchObject({ verifyStatus: "passed" });
  });
});

describe("runAgentify: correction regressions", () => {
  it("adopts a home redirect origin for subsequent pages and verification", async () => {
    const next = "https://new.example";
    const h = harness({
      pages: { [HOME]: { finalUrl: `${next}/`, links: [`${next}/products`, `${ORIGIN}/old`] } },
      ai: [titleReply],
    });
    await runAgentify(h.deps, PARAMS, META);
    expect(h.store.running).toEqual([
      { id: PARAMS.siteId, url: HOME, origin: ORIGIN },
      { id: PARAMS.siteId, url: `${next}/`, origin: next },
    ]);
    expect(h.crawler.captured).toEqual([HOME, `${next}/products`]);
    expect(h.runnerCalls).toEqual([{ name: "read_title", input: {}, origin: next }]);
  });

  it("propagates persistence failure without marking the site failed in D1", async () => {
    const h = harness();
    h.step.failing.add("persist");
    await expect(runAgentify(h.deps, PARAMS, META)).rejects.toThrow("step persist failed");
    expect(h.store.failed).toEqual([]);
  });

  it("completes when progress reporting throws", async () => {
    const h = harness({ ai: [titleReply] });
    h.deps.progress = async () => {
      throw new Error("progress unavailable");
    };
    await expect(runAgentify(h.deps, PARAMS, META)).resolves.toMatchObject({ status: "ready", tools: 1 });
    expect(h.store.replaced).toHaveLength(1);
    expect(h.store.failed).toEqual([]);
  });

  it.each([false, true])(
    "notifies after persistence and tolerates notification failure: %s",
    async (throws) => {
      const h = harness({ ai: [titleReply] });
      const notified: string[] = [];
      h.deps.notifyToolsChanged = async (siteId) => {
        expect(h.store.replaced).toHaveLength(1);
        expect(h.events.at(-1)).toMatchObject({ step: "persist", status: "done" });
        notified.push(siteId);
        if (throws) throw new Error("notification unavailable");
      };
      await expect(runAgentify(h.deps, PARAMS, META)).resolves.toMatchObject({ status: "ready", tools: 1 });
      expect(notified).toEqual([PARAMS.siteId]);
      expect(h.store.failed).toEqual([]);
    },
  );

  it("includes the total proposal count in verification progress", async () => {
    const h = harness({
      ai: [
        reply(
          { recipe: readTitleRecipe, sampleInput: {} },
          { recipe: searchRecipe, sampleInput: { query: "shoe" } },
        ),
      ],
    });
    await runAgentify(h.deps, PARAMS, META);
    expect(h.events.filter((event) => event.step === "verify").map((event) => event.counts)).toEqual([
      { tools: 1, toolsTotal: 2 },
      { tools: 2, toolsTotal: 2 },
    ]);
  });

  it("does not run a demo-origin write with a goto outside the demo shop", async () => {
    const recipe = {
      ...contactRecipe,
      steps: [
        { action: "goto", url: "/demo-shop" },
        ...contactRecipe.steps.map((step) => (step.action === "goto" ? { ...step, url: "/" } : step)),
      ],
    };
    const h = harness({
      ai: [reply({ recipe, sampleInput: { email: "a@b.example", message: "hi" } })],
      demoShopOrigin: DEMO_ORIGIN,
    });
    const summary = await runAgentify(
      h.deps,
      { siteId: "agentify-h1n054ur-dev", url: `${DEMO_ORIGIN}/` },
      META,
    );
    expect(h.runnerCalls).toEqual([]);
    expect(h.store.replaced[0].rows[0]).toMatchObject({
      verifyStatus: "unverified_write",
      lastVerifiedAt: null,
    });
    expect(summary.unverifiedWrites).toBe(1);
  });
});

describe("runAgentify: category listing pages", () => {
  // books.toscrape.com: the home page and every category page show the same sidebar and book list.
  const TRAVEL = `${ORIGIN}/catalogue/category/books/travel_2/index.html`;
  const MYSTERY = `${ORIGIN}/catalogue/category/books/mystery_3/index.html`;
  const lists = (firstBook: string) => [
    { selector: "li.col-xs-6.col-sm-4", count: 20, fields: [{ selector: "h3", sample: firstBook }] },
    { selector: "ul.nav.nav-list ul > li", count: 50, fields: [{ selector: "a", sample: "Travel" }] },
  ];
  const summary = (heading: string, firstBook: string) => ({
    title: heading,
    headings: [{ level: 1, text: heading }],
    forms: [],
    buttons: [],
    links: [],
    content: [{ selector: "h1", text: heading }],
    lists: lists(firstBook),
  });
  const bookList = {
    action: "extract_list",
    selector: "li.col-xs-6.col-sm-4",
    fields: { title: { selector: "h3" } },
    as: "books",
  };
  const sidebar = {
    action: "extract_list",
    selector: "ul.nav.nav-list ul > li",
    fields: { name: { selector: "a" } },
    as: "categories",
  };
  const read = (name: string, url: string, step: unknown) => ({
    recipe: {
      name,
      description: `${name} tool`,
      kind: "read",
      params: {},
      steps: [{ action: "goto", url }, step],
    },
    sampleInput: {},
  });

  it("infers one category page and turns its fixed book list into a category tool", async () => {
    const h = harness({
      pages: {
        [HOME]: { links: [TRAVEL, MYSTERY], summary: summary("All products", "A Light in the Attic") },
        [TRAVEL]: { summary: summary("Travel", "It's Only the Himalayas") },
        [MYSTERY]: { summary: summary("Mystery", "Sharp Objects") },
      },
      ai: [
        reply(read("get_book_list", "/", bookList), read("get_category_list", "/", sidebar)),
        reply(
          read("get_book_list", "/catalogue/category/books/travel_2/index.html", bookList),
          read("get_category_list", "/catalogue/category/books/travel_2/index.html", sidebar),
        ),
      ],
    });
    await runAgentify(h.deps, PARAMS, META);

    expect(h.ai.calls).toHaveLength(2);
    expect(h.events.filter((e) => e.message === "same_template").map((e) => e.index)).toEqual([2]);
    const rows = h.store.replaced[0].rows;
    expect(rows.map((r) => r.name)).toEqual([
      "get_book_list",
      "get_category_list",
      "get_book_list_by_category",
    ]);
    const category = h.runnerCalls.find((c) => c.name === "get_book_list_by_category");
    expect(category?.input).toEqual({ category: "travel_2" });
  });
});
