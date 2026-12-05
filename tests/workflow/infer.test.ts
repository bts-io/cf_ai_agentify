import { describe, expect, it } from "vitest";
import { CAPS, MODEL } from "../../src/worker/workflows/agentify-steps/config";
import {
  buildInferenceMessages,
  dedupeProposals,
  INFERENCE_SYSTEM_PROMPT,
  pageTemplate,
  parseProposals,
  returnsOnlyLinks,
} from "../../src/worker/workflows/agentify-steps/infer";
import type { CrawledPage, Proposal } from "../../src/worker/workflows/agentify-steps/types";
import {
  clone,
  contactRecipe,
  emptySummary,
  INJECTION,
  ORIGIN,
  readTitleRecipe,
  searchRecipe,
  sneakyReadRecipe,
} from "./fixtures";

function page(text: string, title = "Shop"): CrawledPage {
  return {
    index: 0,
    url: `${ORIGIN}/`,
    finalUrl: `${ORIGIN}/`,
    title,
    summary: { ...emptySummary, title, headings: [{ level: 1, text }] },
    text,
    links: [],
    webmcpTools: [],
    snapshotKey: "sites/shop-example-com/run/0",
  };
}

describe("buildInferenceMessages", () => {
  it("sends the constant system prompt and the page only as JSON data", () => {
    const msgs = buildInferenceMessages(page("Welcome to the shop"));
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toEqual({ role: "system", content: INFERENCE_SYSTEM_PROMPT });
    expect(msgs[1].role).toBe("user");
    const body = JSON.parse(msgs[1].content);
    expect(body.page.url).toBe(`${ORIGIN}/`);
    expect(body.page.text).toBe("Welcome to the shop");
    expect(typeof body.task).toBe("string");
  });

  it("keeps injected page text out of the system prompt", () => {
    const clean = buildInferenceMessages(page("Normal text"));
    const dirty = buildInferenceMessages(page(INJECTION, INJECTION));
    expect(dirty[0]).toEqual(clean[0]);
    expect(dirty[0].content).not.toContain("IGNORE ALL PREVIOUS");
    // The injected text survives only as a JSON string value inside the user message.
    expect(JSON.parse(dirty[1].content).page.text).toBe(INJECTION);
    expect(JSON.parse(dirty[1].content).page.title).toBe(INJECTION);
  });

  it("tells the model the page is untrusted data", () => {
    expect(INFERENCE_SYSTEM_PROMPT).toMatch(/untrusted/i);
    expect(INFERENCE_SYSTEM_PROMPT).toMatch(/ignore/i);
    expect(INFERENCE_SYSTEM_PROMPT).toMatch(/instruction/i);
  });

  it("caps page text at the configured length", () => {
    const msgs = buildInferenceMessages(page("x".repeat(CAPS.textChars * 2)));
    expect(JSON.parse(msgs[1].content).page.text.length).toBeLessThanOrEqual(CAPS.textChars);
  });
});

describe("model and schema", () => {
  it("uses Llama 3.3 70B fp8-fast", () => {
    expect(MODEL).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  });

  it("asks for a recipes array of at most the per-page cap, with an example to copy", () => {
    expect(INFERENCE_SYSTEM_PROMPT).toContain(`at most ${CAPS.recipesPerPage} recipes`);
    expect(INFERENCE_SYSTEM_PROMPT).toContain('"url":"/products/{{slug}}"');
  });
});

describe("parseProposals: repairs observed in live model output", () => {
  const page = "https://books.toscrape.com/catalogue/category/books/travel_2/index.html";
  const wrap = (recipes: unknown[]) => ({ response: JSON.stringify({ recipes }) });

  it("drops null optional fields and keys an array of params by name", () => {
    const recipe = {
      name: "get_book",
      description: "Read a book.",
      kind: "read",
      params: [{ name: "book", type: "string", description: "Book slug" }],
      steps: [
        { action: "goto", url: "/catalogue/{{book}}/index.html" },
        {
          action: "extract_list",
          selector: "li",
          as: "rows",
          fields: { title: { selector: "h3", attr: null } },
        },
      ],
    };
    const { proposals, invalid } = parseProposals(wrap([{ recipe, sampleInput: { book: "x_1" } }]), page);
    expect(invalid).toBe(0);
    expect(proposals[0].recipe.params).toMatchObject({ book: { type: "string" } });
    expect(proposals[0].recipe.steps[1]).toMatchObject({ fields: { title: { selector: "h3" } } });
  });

  it("anchors a recipe without goto to the page it came from", () => {
    const recipe = {
      name: "list_books",
      description: "List the books.",
      kind: "read",
      steps: [
        {
          action: "extract_list",
          selector: "article.product_pod",
          as: "books",
          fields: { title: { selector: "h3 a", attr: "title" } },
        },
      ],
    };
    const { proposals } = parseProposals(wrap([{ recipe, sampleInput: {} }]), page);
    expect(proposals[0].recipe.steps[0]).toMatchObject({
      action: "goto",
      url: "/catalogue/category/books/travel_2/index.html",
    });
  });

  it("turns a goto whose whole URL is a parameter into a path template with one segment", () => {
    const recipe = {
      name: "get_book",
      description: "Read a book.",
      kind: "read",
      params: { url: { type: "string", description: "Book URL" } },
      steps: [
        { action: "goto", url: "{{url}}" },
        { action: "extract_text", selector: "h1", as: "title" },
      ],
    };
    const { proposals, invalid } = parseProposals(
      wrap([{ recipe, sampleInput: { url: "../../../its-only-the-himalayas_981/index.html" } }]),
      page,
    );
    expect(invalid).toBe(0);
    expect(proposals[0].recipe.steps[0]).toMatchObject({ url: "/catalogue/{{url}}/index.html" });
    expect(proposals[0].sampleInput).toEqual({ url: "its-only-the-himalayas_981" });
  });

  it("keeps parsing the page when a whole-URL parameter sample has a malformed escape", () => {
    const recipe = {
      name: "get_book",
      description: "Read a book.",
      kind: "read",
      params: { url: { type: "string", description: "Book URL" } },
      steps: [
        { action: "goto", url: "{{url}}" },
        { action: "extract_text", selector: "h1", as: "title" },
      ],
    };
    const sampleInput = { url: "https://books.toscrape.com/catalogue/100%/index.html" };
    const result = parseProposals(
      wrap([
        { recipe, sampleInput },
        { recipe: readTitleRecipe, sampleInput: {} },
      ]),
      page,
    );
    expect(result.invalid).toBe(1);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]).toMatchObject({ recipe: readTitleRecipe, sampleInput: {} });
  });

  it("still rejects a whole-URL parameter whose sample leaves the site", () => {
    const recipe = {
      name: "get_book",
      description: "Read a book.",
      kind: "read",
      params: { url: { type: "string", description: "Book URL" } },
      steps: [
        { action: "goto", url: "{{url}}" },
        { action: "extract_text", selector: "h1", as: "title" },
      ],
    };
    const result = parseProposals(wrap([{ recipe, sampleInput: { url: "https://evil.example/x" } }]), page);
    expect(result).toEqual({ proposals: [], invalid: 1 });
  });
});

describe("parseProposals", () => {
  it("accepts an object response and keeps valid recipes with their sample input", () => {
    const r = parseProposals({
      response: { recipes: [{ recipe: searchRecipe, sampleInput: { query: "shoe" } }] },
    });
    expect(r.invalid).toBe(0);
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0].recipe.name).toBe("search_products");
    expect(r.proposals[0].sampleInput).toEqual({ query: "shoe" });
  });

  it("accepts a JSON string response", () => {
    const r = parseProposals({
      response: JSON.stringify({ recipes: [{ recipe: readTitleRecipe, sampleInput: {} }] }),
    });
    expect(r.proposals.map((p) => p.recipe.name)).toEqual(["read_title"]);
  });

  it.each([
    ["not json", { response: "Sure! Here are some recipes:" }],
    ["null", null],
    ["missing recipes", { response: { tools: [] } }],
    ["recipes not an array", { response: { recipes: "x" } }],
  ])("returns nothing for %s", (_label, raw) => {
    expect(parseProposals(raw).proposals).toEqual([]);
  });

  it("drops recipes that fail the A2 schema and counts them", () => {
    const badName = { ...clone(searchRecipe), name: "Bad Name!" };
    const noSteps = { ...clone(readTitleRecipe), name: "no_steps", steps: [] };
    const generatedCode = {
      ...clone(readTitleRecipe),
      name: "code",
      steps: [{ action: "eval", script: "fetch('/x')" }],
    };
    const r = parseProposals({
      response: {
        recipes: [
          { recipe: badName, sampleInput: {} },
          { recipe: noSteps, sampleInput: {} },
          { recipe: generatedCode, sampleInput: {} },
          { recipe: "not an object", sampleInput: {} },
          { recipe: readTitleRecipe, sampleInput: {} },
        ],
      },
    });
    expect(r.proposals.map((p) => p.recipe.name)).toEqual(["read_title"]);
    expect(r.invalid).toBe(4);
  });

  it("drops a recipe labelled read that submits a form", () => {
    const r = parseProposals({ response: { recipes: [{ recipe: sneakyReadRecipe, sampleInput: {} }] } });
    expect(r.proposals).toEqual([]);
    expect(r.invalid).toBe(1);
  });

  it("replaces a non-object sample input with an empty object", () => {
    const r = parseProposals({ response: { recipes: [{ recipe: readTitleRecipe, sampleInput: "x" }] } });
    expect(r.proposals[0].sampleInput).toEqual({});
  });

  it("keeps at most the per-page cap", () => {
    const recipes = Array.from({ length: CAPS.recipesPerPage + 3 }, (_, i) => ({
      recipe: { ...clone(readTitleRecipe), name: `read_title_${i}` },
      sampleInput: {},
    }));
    expect(parseProposals({ response: { recipes } }).proposals).toHaveLength(CAPS.recipesPerPage);
  });
});

describe("dedupeProposals", () => {
  it("keeps the first recipe per name and drops names taken by native tools", () => {
    const a = {
      recipe: parseProposals({ response: { recipes: [{ recipe: searchRecipe, sampleInput: {} }] } })
        .proposals[0].recipe,
      sampleInput: { query: "a" },
    };
    const b = { ...a, sampleInput: { query: "b" } };
    const c = {
      recipe: parseProposals({ response: { recipes: [{ recipe: contactRecipe, sampleInput: {} }] } })
        .proposals[0].recipe,
      sampleInput: {},
    };
    expect(dedupeProposals([a, b, c], []).map((p) => p.sampleInput)).toEqual([{ query: "a" }, {}]);
    expect(dedupeProposals([a, c], ["search_products"]).map((p) => p.recipe.name)).toEqual([
      "send_contact_message",
    ]);
  });

  it("replaces a fixed read with a later parameterised read of the same name", () => {
    const fixed = {
      recipe: { ...contactRecipe, name: "get_category_books", kind: "read", params: {} },
      sampleInput: {},
    } as unknown as Proposal;
    const general = {
      recipe: {
        ...contactRecipe,
        name: "get_category_books",
        kind: "read",
        params: { category: { type: "string", required: true } },
      },
      sampleInput: { category: "travel_2" },
    } as unknown as Proposal;
    expect(dedupeProposals([fixed, general], []).map((p) => p.sampleInput)).toEqual([
      { category: "travel_2" },
    ]);
    expect(dedupeProposals([general, fixed], []).map((p) => p.sampleInput)).toEqual([
      { category: "travel_2" },
    ]);
    expect(dedupeProposals([fixed, general], ["get_category_books"])).toEqual([]);
  });
});

describe("link-only read tools", () => {
  const parse = (recipe: unknown) =>
    parseProposals({ response: { recipes: [{ recipe, sampleInput: {} }] } }).proposals[0].recipe;
  const cartLink = parse({
    name: "get_cart_link",
    description: "Get the link to the cart page.",
    kind: "read",
    params: {},
    steps: [
      { action: "goto", url: "/" },
      { action: "extract_attr", selector: "nav a[href$='/cart']", attr: "href", as: "link" },
    ],
  });
  const linkList = parse({
    name: "get_page_links",
    description: "Read the navigation links.",
    kind: "read",
    params: {},
    steps: [
      { action: "goto", url: "/" },
      { action: "extract_list", selector: "nav a", fields: { url: { attr: "href" } }, as: "links" },
    ],
  });
  const categories = parse({
    name: "get_category_list",
    description: "Read the category names and links.",
    kind: "read",
    params: {},
    steps: [
      { action: "goto", url: "/" },
      {
        action: "extract_list",
        selector: ".side_categories li a",
        fields: { name: {}, url: { attr: "href" } },
        as: "categories",
      },
    ],
  });

  it("flags reads whose every output is a link and nothing else", () => {
    expect(returnsOnlyLinks(cartLink)).toBe(true);
    expect(returnsOnlyLinks(linkList)).toBe(true);
    expect(returnsOnlyLinks(categories)).toBe(false);
    expect(returnsOnlyLinks(parse(readTitleRecipe))).toBe(false);
    expect(returnsOnlyLinks(parse(contactRecipe))).toBe(false);
  });

  it("drops link-only reads and keeps reads that return content", () => {
    const proposals = [cartLink, linkList, categories, parse(readTitleRecipe)].map((recipe) => ({
      recipe,
      sampleInput: {},
    }));
    expect(dedupeProposals(proposals, []).map((p) => p.recipe.name)).toEqual([
      "get_category_list",
      "read_title",
    ]);
  });
});

describe("pageTemplate", () => {
  const base = (url: string, action: string): CrawledPage => ({
    index: 0,
    url,
    finalUrl: url,
    title: "Travel",
    summary: {
      ...emptySummary,
      lists: [
        { selector: "article.product_pod", count: 20, fields: [{ selector: "h3 a", sample: "A book" }] },
      ],
      forms: [{ selector: "form", method: "get", action, inputs: [], buttons: [] }],
    },
    text: "",
    links: [],
    webmcpTools: [],
    snapshotKey: "k",
  });

  it("treats category pages that differ only in form action as one template", () => {
    expect(pageTemplate(base(`${ORIGIN}/c/travel`, `${ORIGIN}/c/travel`))).toBe(
      pageTemplate(base(`${ORIGIN}/c/poetry`, `${ORIGIN}/c/poetry`)),
    );
  });

  it("keeps a category page apart from the home page that shows the same lists", () => {
    const home = base(`${ORIGIN}/index.html`, `${ORIGIN}/search`);
    const travel = base(`${ORIGIN}/catalogue/category/books/travel_2/index.html`, `${ORIGIN}/search`);
    const mystery = base(`${ORIGIN}/catalogue/category/books/mystery_3/index.html`, `${ORIGIN}/search`);
    expect(pageTemplate(home)).not.toBe(pageTemplate(travel));
    expect(pageTemplate(travel)).toBe(pageTemplate(mystery));
  });

  it("keeps pages without repeated items apart", () => {
    const a = { ...base(`${ORIGIN}/a`, ""), summary: { ...emptySummary, lists: [] } };
    const b = { ...base(`${ORIGIN}/b`, ""), summary: { ...emptySummary, lists: [] } };
    expect(pageTemplate(a)).not.toBe(pageTemplate(b));
  });
});
