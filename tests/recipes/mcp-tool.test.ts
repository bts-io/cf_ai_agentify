import { describe, expect, it } from "vitest";
import { recipeToMcpTool, WRITE_APPROVAL_NOTE } from "../../src/worker/recipes/mcp-tool";
import { paramsToJsonSchema, RecipeSchema } from "../../src/worker/recipes/schema";
import { addToCart, clone, searchProducts } from "./fixtures";

describe("recipeToMcpTool", () => {
  it("maps a read recipe to an MCP tool definition", () => {
    const tool = recipeToMcpTool(searchProducts);
    expect(Object.keys(tool).sort()).toEqual(["annotations", "description", "inputSchema", "name"]);
    expect(tool.name).toBe("search_products");
    expect(tool.description).toBe("Search the shop catalogue and list matching products");
    expect(tool.annotations).toEqual({ readOnlyHint: true, openWorldHint: true });
    expect(tool.inputSchema).toEqual(paramsToJsonSchema(RecipeSchema.parse(searchProducts).params));
    expect(tool.inputSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: { query: { type: "string", description: "Search terms", maxLength: 100 } },
      required: ["query"],
    });
    expect(tool.inputSchema).not.toHaveProperty("$schema");
  });

  it("marks write recipes and appends the approval note", () => {
    const tool = recipeToMcpTool(addToCart);
    expect(tool.description).toBe(`Add a product in a chosen size to the cart ${WRITE_APPROVAL_NOTE}`);
    expect(WRITE_APPROVAL_NOTE).toBe("This action changes data on the site and needs human approval.");
    expect(tool.annotations).toEqual({ readOnlyHint: false, openWorldHint: true });
  });

  it("gives a no-param recipe a closed empty object schema", () => {
    const r = clone(searchProducts) as { params: unknown; steps: { url?: string }[] };
    r.params = {};
    r.steps[0].url = "/";
    const tool = recipeToMcpTool(r as typeof searchProducts);
    expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
    expect(tool.inputSchema.properties ?? {}).toEqual({});
  });

  it("follows the MCP tool name rules", () => {
    expect(recipeToMcpTool(searchProducts).name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
  });

  it("throws on an invalid recipe", () => {
    const bad = clone(searchProducts) as { name: string };
    bad.name = "Not Valid";
    expect(() => recipeToMcpTool(bad as typeof searchProducts)).toThrow();
  });
});
