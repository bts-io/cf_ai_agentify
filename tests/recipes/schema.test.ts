import { describe, expect, it } from "vitest";
import {
  isWriteStep,
  LIMITS,
  paramsToJsonSchema,
  paramsToZod,
  RecipeSchema,
  templateRefs,
  WRITE_RECIPE_WITHOUT_WRITE_STEP,
  WRITE_STEP_IN_READ_RECIPE,
} from "../../src/worker/recipes/schema";
import { addToCart, clone, productDetails, searchProducts, subscribeNewsletter } from "./fixtures";

// biome-ignore lint/suspicious/noExplicitAny: tests build deliberately broken recipes
type Loose = any;

function parse(recipe: unknown) {
  return RecipeSchema.safeParse(recipe);
}

function messages(recipe: unknown): string[] {
  const r = parse(recipe);
  return r.success ? [] : r.error.issues.map((i) => i.message);
}

function withSteps(base: Loose, steps: Loose[]): Loose {
  const r = clone(base);
  r.steps = steps;
  return r;
}

describe("RecipeSchema: valid recipes", () => {
  it.each([
    ["search_products", searchProducts],
    ["product_details", productDetails],
    ["subscribe_newsletter", subscribeNewsletter],
    ["add_to_cart", addToCart],
  ])("accepts %s", (_name, recipe) => {
    const r = parse(recipe);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it("applies defaults", () => {
    const r = RecipeSchema.parse({
      name: "read_title",
      description: "Read the page title",
      kind: "read",
      steps: [
        { action: "goto", url: "/" },
        { action: "wait_for", selector: "h1" },
        { action: "click", selector: "a.more" },
        { action: "extract_text", selector: "h1", as: "title" },
        {
          action: "extract_list",
          selector: "li",
          as: "items",
          fields: { text: {} },
        },
      ],
    });
    expect(r.params).toEqual({});
    expect(r.steps[0]).toEqual({ action: "goto", url: "/", waitUntil: "load" });
    expect(r.steps[1]).toMatchObject({ state: "visible" });
    expect(r.steps[2]).toMatchObject({ submit: false });
    expect(r.steps[3]).toMatchObject({ optional: false });
    expect(r.steps[4]).toMatchObject({ limit: 20, optional: false });
  });

  it("accepts an absolute same-site URL in goto", () => {
    const r = withSteps(searchProducts, clone(searchProducts.steps));
    r.steps[0].url = "https://shop.example/search?q={{query}}";
    expect(parse(r).success).toBe(true);
  });

  it("accepts exactly the step limit", () => {
    const steps: Loose[] = [{ action: "goto", url: "/" }];
    while (steps.length < LIMITS.maxSteps - 1) {
      steps.push({ action: "wait_for", selector: "body" });
    }
    steps.push({ action: "extract_text", selector: "h1", as: "title" });
    expect(steps).toHaveLength(LIMITS.maxSteps);
    expect(parse(withSteps(searchProducts, steps)).success).toBe(true);
  });
});

describe("RecipeSchema: invalid recipes", () => {
  it.each(["SearchProducts", "search-products", "1search", "", "a", "search__x", "x_"])(
    "rejects name %j",
    (name) => {
      const r = clone(searchProducts) as Loose;
      r.name = name;
      expect(parse(r).success).toBe(false);
    },
  );

  it("rejects a name over the limit", () => {
    const r = clone(searchProducts) as Loose;
    r.name = "a".repeat(LIMITS.maxNameLength + 1);
    expect(parse(r).success).toBe(false);
  });

  it("rejects empty and overlong descriptions", () => {
    const a = clone(searchProducts) as Loose;
    a.description = "";
    const b = clone(searchProducts) as Loose;
    b.description = "x".repeat(LIMITS.maxDescriptionLength + 1);
    expect(parse(a).success).toBe(false);
    expect(parse(b).success).toBe(false);
  });

  it("rejects an unknown kind", () => {
    const r = clone(searchProducts) as Loose;
    r.kind = "delete";
    expect(parse(r).success).toBe(false);
  });

  it("rejects unknown keys on the recipe and on steps", () => {
    const a = clone(searchProducts) as Loose;
    a.code = "document.cookie";
    const b = clone(searchProducts) as Loose;
    b.steps[1].script = "alert(1)";
    expect(parse(a).success).toBe(false);
    expect(parse(b).success).toBe(false);
  });

  it("rejects an action outside the vocabulary", () => {
    const r = withSteps(searchProducts, [
      { action: "goto", url: "/" },
      { action: "eval", code: "1+1" },
      { action: "extract_text", selector: "h1", as: "title" },
    ]);
    expect(parse(r).success).toBe(false);
  });

  it("rejects empty steps and too many steps", () => {
    expect(parse(withSteps(searchProducts, [])).success).toBe(false);
    const steps: Loose[] = [{ action: "goto", url: "/" }];
    while (steps.length < LIMITS.maxSteps) {
      steps.push({ action: "wait_for", selector: "body" });
    }
    steps.push({ action: "extract_text", selector: "h1", as: "title" });
    expect(steps).toHaveLength(LIMITS.maxSteps + 1);
    expect(parse(withSteps(searchProducts, steps)).success).toBe(false);
  });

  it("requires the first step to be goto", () => {
    const r = withSteps(searchProducts, [
      { action: "wait_for", selector: "h1" },
      { action: "goto", url: "/" },
      { action: "extract_text", selector: "h1", as: "title" },
    ]);
    expect(parse(r).success).toBe(false);
  });

  it.each([
    "x".repeat(301),
    "",
    "#results {{query}}",
    "xpath=//a",
    "text=Buy now",
    "css=a",
    "div >> a",
    "//div[@id='x']",
  ])("rejects selector %j", (selector) => {
    const r = withSteps(searchProducts, [
      { action: "goto", url: "/" },
      { action: "wait_for", selector },
      { action: "extract_text", selector: "h1", as: "title" },
    ]);
    expect(parse(r).success).toBe(false);
  });

  it.each([
    "javascript:alert(1)",
    "//evil.example/x",
    "ftp://shop.example/file",
    "search",
    "data:text/html,hi",
    `/${"a".repeat(2000)}`,
  ])("rejects goto url %j", (url) => {
    const r = withSteps(searchProducts, [
      { action: "goto", url },
      { action: "extract_text", selector: "h1", as: "title" },
    ]);
    expect(parse(r).success).toBe(false);
  });

  it("rejects templates that reference undeclared params", () => {
    const r = withSteps(searchProducts, [
      { action: "goto", url: "/search?q={{missing}}" },
      { action: "extract_text", selector: "h1", as: "title" },
    ]);
    expect(parse(r).success).toBe(false);
  });

  it.each(["/search?q={{Query}}", "/search?q={{query", "/s?q={{ query }}{{"])(
    "rejects malformed template %j",
    (url) => {
      const r = withSteps(searchProducts, [
        { action: "goto", url },
        { action: "extract_text", selector: "h1", as: "title" },
      ]);
      expect(parse(r).success).toBe(false);
    },
  );

  it("rejects a fill value over the limit", () => {
    const r = clone(subscribeNewsletter) as Loose;
    r.steps[1].value = "x".repeat(LIMITS.maxValueLength + 1);
    expect(parse(r).success).toBe(false);
  });

  it("rejects a read recipe with no extract step", () => {
    const r = withSteps(searchProducts, [
      { action: "goto", url: "/" },
      { action: "wait_for", selector: "h1" },
    ]);
    expect(parse(r).success).toBe(false);
  });

  it("rejects duplicate output keys", () => {
    const r = withSteps(searchProducts, [
      { action: "goto", url: "/" },
      { action: "extract_text", selector: "h1", as: "title" },
      { action: "extract_text", selector: "h2", as: "title" },
    ]);
    expect(parse(r).success).toBe(false);
  });

  it("rejects bad output keys and attribute names", () => {
    const a = withSteps(searchProducts, [
      { action: "goto", url: "/" },
      { action: "extract_text", selector: "h1", as: "Title" },
    ]);
    const b = withSteps(searchProducts, [
      { action: "goto", url: "/" },
      { action: "extract_attr", selector: "a", attr: "Bad Attr", as: "link" },
    ]);
    expect(parse(a).success).toBe(false);
    expect(parse(b).success).toBe(false);
  });

  it("rejects extract_list limits and field counts outside the bounds", () => {
    const base = clone(searchProducts) as Loose;
    const overLimit = clone(base);
    overLimit.steps[2].limit = LIMITS.maxListItems + 1;
    const zeroLimit = clone(base);
    zeroLimit.steps[2].limit = 0;
    const noFields = clone(base);
    noFields.steps[2].fields = {};
    const manyFields = clone(base);
    manyFields.steps[2].fields = Object.fromEntries(
      Array.from({ length: LIMITS.maxListFields + 1 }, (_, i) => [`f${i}`, {}]),
    );
    for (const r of [overLimit, zeroLimit, noFields, manyFields]) {
      expect(parse(r).success).toBe(false);
    }
  });
});

describe("RecipeSchema: write-step rule", () => {
  it("classifies write steps", () => {
    expect(isWriteStep({ action: "submit", selector: "form" })).toBe(true);
    expect(isWriteStep({ action: "click", selector: "button", submit: true })).toBe(true);
    expect(isWriteStep({ action: "click", selector: "a", submit: false })).toBe(false);
    expect(isWriteStep({ action: "fill", selector: "#q", value: "x" })).toBe(false);
    expect(isWriteStep({ action: "goto", url: "/", waitUntil: "load" })).toBe(false);
  });

  it("refuses a submit step in a read recipe", () => {
    const r = clone(subscribeNewsletter) as Loose;
    r.kind = "read";
    expect(messages(r)).toContain(WRITE_STEP_IN_READ_RECIPE);
    const issue = parse(r).error?.issues.find((i) => i.message === WRITE_STEP_IN_READ_RECIPE);
    expect(issue?.path).toEqual(["steps", 2]);
  });

  it("refuses a submitting click in a read recipe", () => {
    const r = clone(addToCart) as Loose;
    r.kind = "read";
    expect(messages(r)).toContain(WRITE_STEP_IN_READ_RECIPE);
  });

  it("allows a plain click and fill in a read recipe", () => {
    const r = withSteps(searchProducts, [
      { action: "goto", url: "/" },
      { action: "fill", selector: "#q", value: "{{query}}" },
      { action: "click", selector: "button.search" },
      { action: "extract_text", selector: "h1", as: "title" },
    ]);
    expect(parse(r).success).toBe(true);
  });

  it("refuses a write recipe without a write step", () => {
    const r = clone(searchProducts) as Loose;
    r.kind = "write";
    expect(messages(r)).toContain(WRITE_RECIPE_WITHOUT_WRITE_STEP);
  });

  it("allows a write recipe with no extract step", () => {
    const r = withSteps(subscribeNewsletter, clone(subscribeNewsletter.steps).slice(0, 3));
    expect(parse(r).success).toBe(true);
  });
});

describe("params", () => {
  it.each([
    [
      "too many params",
      Object.fromEntries(
        Array.from({ length: LIMITS.maxParams + 1 }, (_, i) => [
          `p${i}`,
          { type: "string", description: "x" },
        ]),
      ),
    ],
    ["bad param name", { "Bad-Name": { type: "string", description: "x" } }],
    ["unknown type", { q: { type: "object", description: "x" } }],
    ["missing description", { q: { type: "string" } }],
    ["maxLength over cap", { q: { type: "string", description: "x", maxLength: 1001 } }],
    ["enum with maxLength", { q: { type: "string", description: "x", enum: ["a"], maxLength: 5 } }],
    ["empty enum", { q: { type: "string", description: "x", enum: [] } }],
    ["minimum above maximum", { n: { type: "number", description: "x", minimum: 5, maximum: 1 } }],
    ["unknown param key", { q: { type: "string", description: "x", pattern: ".*" } }],
  ])("rejects %s", (_label, params) => {
    const r = clone(searchProducts) as Loose;
    r.params = params;
    r.steps[0].url = "/";
    expect(parse(r).success).toBe(false);
  });

  it("converts params to a strict Zod object", () => {
    const schema = paramsToZod(RecipeSchema.parse(productDetails).params);
    expect(schema.safeParse({ slug: "red-shoe" }).success).toBe(true);
    expect(schema.safeParse({ slug: "red-shoe", page: 3 }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ slug: "" }).success).toBe(false);
    expect(schema.safeParse({ slug: "x", page: 1.5 }).success).toBe(false);
    expect(schema.safeParse({ slug: "x", page: 0 }).success).toBe(false);
    expect(schema.safeParse({ slug: "x", page: "2" }).success).toBe(false);
    expect(schema.safeParse({ slug: "x", extra: 1 }).success).toBe(false);
    expect(schema.safeParse({ slug: "x".repeat(LIMITS.maxStringParamLength + 1) }).success).toBe(false);
  });

  it("converts params to JSON Schema with z.toJSONSchema", () => {
    const js = paramsToJsonSchema(RecipeSchema.parse(productDetails).params);
    expect(js).not.toHaveProperty("$schema");
    expect(js).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: {
        slug: { type: "string", description: "Product slug from the product URL", minLength: 1 },
        page: { type: "integer", description: "Review page", minimum: 1, maximum: 50 },
      },
    });
    expect(js.required).toEqual(["slug"]);
  });

  it("emits enum and boolean params", () => {
    const js = paramsToJsonSchema(RecipeSchema.parse(addToCart).params) as Loose;
    expect(js.properties.size).toMatchObject({ type: "string", enum: ["S", "M", "L"] });
    expect(js.properties.gift).toMatchObject({ type: "boolean", description: "Gift wrap" });
    expect(js.required).toEqual(["slug", "size"]);
  });

  it("emits a closed empty object for no params", () => {
    const js = paramsToJsonSchema({});
    expect(js).toMatchObject({ type: "object", additionalProperties: false });
    expect(js.required ?? []).toEqual([]);
  });
});

describe("templateRefs", () => {
  it("lists referenced param names in order without duplicates", () => {
    expect(templateRefs("/p/{{slug}}?page={{page}}&again={{slug}}")).toEqual(["slug", "page"]);
    expect(templateRefs("no templates")).toEqual([]);
  });
});
