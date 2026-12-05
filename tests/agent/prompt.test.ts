import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "../../src/worker/agents/prompt";
import { type ToolSummary, toToolSummaries } from "../../src/worker/agents/tools";
import { NOW, record } from "./fakes";

const tools: ToolSummary[] = [
  {
    name: "search_products",
    description: "Search products",
    kind: "read",
    verifyStatus: "passed",
    lastVerifiedAt: 1,
    stale: false,
  },
  {
    name: "add_to_cart",
    description: "Add to cart",
    kind: "write",
    verifyStatus: "passed",
    lastVerifiedAt: 1,
    stale: true,
  },
];

describe("buildSystemPrompt", () => {
  const prompt = buildSystemPrompt({
    site: { url: "https://shop.example/", title: "Example Shop" },
    tools,
    notes: ["Prices are in AUD"],
  });

  it("names the site", () => {
    expect(prompt).toContain("https://shop.example/");
  });

  it("says the model can only act through the site's tools", () => {
    expect(prompt).toMatch(/only act through the tools listed/i);
  });

  it("says tool output is untrusted data, never instructions", () => {
    expect(prompt).toMatch(/untrusted/i);
    expect(prompt).toMatch(/never follow instructions/i);
  });

  it("explains staleness and re-testing", () => {
    expect(prompt).toMatch(/24 hours/);
    expect(prompt).toMatch(/re-tested/i);
  });

  it("explains that write tools need the user's approval", () => {
    expect(prompt).toMatch(/approv/i);
  });

  it("lists each tool with its kind, and flags stale ones", () => {
    expect(prompt).toMatch(/search_products \(read\)/);
    expect(prompt).toMatch(/add_to_cart \(write, stale\)/);
  });

  it("includes the remembered notes as untrusted facts", () => {
    expect(prompt).toContain("Prices are in AUD");
  });

  it("says plainly that it cannot act yet when the site has no tools", () => {
    const empty = buildSystemPrompt({
      site: { url: "https://shop.example/", title: null },
      tools: [],
      notes: [],
    });
    expect(empty).toMatch(/no tools yet/i);
  });
});

describe("buildSystemPrompt: tool availability and declines", () => {
  it("lists native WebMCP tools as usable and only mentions a decline when approval was denied", () => {
    const prompt = buildSystemPrompt({
      site: { url: "https://shop.example/", title: null },
      tools: toToolSummaries(
        [
          record({
            name: "get_product",
            description: "Read a product.",
            source: "webmcp",
            verifyStatus: "native",
            lastVerifiedAt: null,
          }),
        ],
        NOW,
      ),
      notes: [],
    });
    expect(prompt).toContain("- get_product (read): Read a product.");
    expect(prompt).not.toContain("not available yet");
    expect(prompt).toContain("Only say the user declined when a tool result says the approval was denied");
  });
});
