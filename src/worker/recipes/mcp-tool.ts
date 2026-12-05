import { type JsonSchemaObject, paramsToJsonSchema, type RecipeInput, RecipeSchema } from "./schema";

export const WRITE_APPROVAL_NOTE = "This action changes data on the site and needs human approval.";

export type McpToolDefinition = {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
  annotations: { readOnlyHint: boolean; openWorldHint: true };
};

export function recipeToMcpTool(recipe: RecipeInput): McpToolDefinition {
  const { name, description, kind, params } = RecipeSchema.parse(recipe);
  const readOnly = kind === "read";
  return {
    name,
    description: readOnly ? description : `${description} ${WRITE_APPROVAL_NOTE}`,
    inputSchema: paramsToJsonSchema(params),
    annotations: { readOnlyHint: readOnly, openWorldHint: true },
  };
}
