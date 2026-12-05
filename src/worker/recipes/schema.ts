import { z } from "zod";

export const LIMITS = {
  maxSteps: 20,
  maxParams: 10,
  minNameLength: 3,
  maxNameLength: 64,
  maxKeyLength: 40,
  maxDescriptionLength: 500,
  maxParamDescriptionLength: 300,
  maxSelectorLength: 300,
  maxUrlLength: 2000,
  maxValueLength: 1000,
  maxStringParamLength: 1000,
  maxEnumValues: 50,
  maxEnumValueLength: 200,
  maxAttrLength: 50,
  maxListItems: 50,
  maxListFields: 10,
  maxTextChars: 2000,
} as const;

export const WRITE_STEP_IN_READ_RECIPE = "write step not allowed in a read recipe";
export const WRITE_RECIPE_WITHOUT_WRITE_STEP = "write recipe needs at least one write step";

const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const TEMPLATE_RE = /\{\{([a-z][a-z0-9_]*)\}\}/g;
const ENGINE_PREFIX = /^[a-z_:-]+=/i;

const nameSchema = z
  .string()
  .min(LIMITS.minNameLength)
  .max(LIMITS.maxNameLength)
  .regex(SNAKE, "must be snake_case");
const keySchema = z.string().min(1).max(LIMITS.maxKeyLength).regex(SNAKE, "must be snake_case");

export function templateRefs(s: string): string[] {
  return [...new Set(Array.from(s.matchAll(TEMPLATE_RE), (match) => match[1]))];
}

function wellFormedTemplates(s: string): boolean {
  const stripped = s.replace(TEMPLATE_RE, "");
  return !stripped.includes("{{") && !stripped.includes("}}");
}

const templated = (max: number) =>
  z.string().max(max).refine(wellFormedTemplates, "malformed template; use {{param_name}}");

const selectorSchema = z
  .string()
  .min(1)
  .max(LIMITS.maxSelectorLength)
  .refine((s) => !s.includes("{{") && !s.includes("}}"), "templates not allowed in selectors")
  .refine((s) => !ENGINE_PREFIX.test(s), "CSS selectors only")
  .refine((s) => !s.includes(">>"), "CSS selectors only")
  .refine((s) => !s.trimStart().startsWith("/"), "CSS selectors only");

const gotoUrlSchema = templated(LIMITS.maxUrlLength).refine((u) => {
  if (u.startsWith("/")) return !u.startsWith("//") && !u.startsWith("/\\");
  // The runner checks the URL after parameter substitution.
  return /^https?:\/\//i.test(u) && (templateRefs(u).length > 0 || URL.canParse(u));
}, "url must be a path starting with / or an absolute http(s) URL");

const GotoStep = z.strictObject({
  action: z.literal("goto"),
  url: gotoUrlSchema,
  waitUntil: z.enum(["load", "domcontentloaded", "networkidle"]).default("load"),
});
const FillStep = z.strictObject({
  action: z.literal("fill"),
  selector: selectorSchema,
  value: templated(LIMITS.maxValueLength),
});
const ClickStep = z.strictObject({
  action: z.literal("click"),
  selector: selectorSchema,
  submit: z.boolean().default(false),
});
const SelectStep = z.strictObject({
  action: z.literal("select"),
  selector: selectorSchema,
  value: templated(LIMITS.maxValueLength),
});
const SubmitStep = z.strictObject({ action: z.literal("submit"), selector: selectorSchema });
const WaitForStep = z.strictObject({
  action: z.literal("wait_for"),
  selector: selectorSchema,
  state: z.enum(["visible", "attached"]).default("visible"),
});
const ExtractTextStep = z.strictObject({
  action: z.literal("extract_text"),
  selector: selectorSchema,
  as: keySchema,
  optional: z.boolean().default(false),
});
const attrSchema = z
  .string()
  .min(1)
  .max(LIMITS.maxAttrLength)
  .regex(/^[a-z][a-z0-9:_-]*$/, "invalid attribute name");
const ExtractAttrStep = z.strictObject({
  action: z.literal("extract_attr"),
  selector: selectorSchema,
  attr: attrSchema,
  as: keySchema,
  optional: z.boolean().default(false),
});
const ListFieldSchema = z.strictObject({
  selector: selectorSchema.optional(),
  attr: attrSchema.optional(),
});
const ExtractListStep = z.strictObject({
  action: z.literal("extract_list"),
  selector: selectorSchema,
  as: keySchema,
  fields: z.record(keySchema, ListFieldSchema).refine((f) => {
    const n = Object.keys(f).length;
    return n >= 1 && n <= LIMITS.maxListFields;
  }, `between 1 and ${LIMITS.maxListFields} fields`),
  limit: z.number().int().min(1).max(LIMITS.maxListItems).default(20),
  optional: z.boolean().default(false),
});

export const StepSchema = z.discriminatedUnion("action", [
  GotoStep,
  FillStep,
  ClickStep,
  SelectStep,
  SubmitStep,
  WaitForStep,
  ExtractTextStep,
  ExtractAttrStep,
  ExtractListStep,
]);
export type Step = z.output<typeof StepSchema>;
export type StepAction = Step["action"];

const paramDescription = z.string().min(1).max(LIMITS.maxParamDescriptionLength);
const StringParam = z
  .strictObject({
    type: z.literal("string"),
    description: paramDescription,
    required: z.boolean().default(true),
    enum: z
      .array(z.string().min(1).max(LIMITS.maxEnumValueLength))
      .min(1)
      .max(LIMITS.maxEnumValues)
      .optional(),
    maxLength: z.number().int().min(1).max(LIMITS.maxStringParamLength).optional(),
  })
  .refine((p) => !(p.enum && p.maxLength !== undefined), "enum and maxLength cannot be combined");
const numberFields = {
  description: paramDescription,
  required: z.boolean().default(true),
  minimum: z.number().finite().optional(),
  maximum: z.number().finite().optional(),
};
const minMax = (p: { minimum?: number; maximum?: number }) =>
  p.minimum === undefined || p.maximum === undefined || p.minimum <= p.maximum;
const NumberParam = z
  .strictObject({ type: z.literal("number"), ...numberFields })
  .refine(minMax, "minimum must not exceed maximum");
const IntegerParam = z
  .strictObject({ type: z.literal("integer"), ...numberFields })
  .refine(minMax, "minimum must not exceed maximum");
const BooleanParam = z.strictObject({
  type: z.literal("boolean"),
  description: paramDescription,
  required: z.boolean().default(true),
});
export const ParamSpecSchema = z.discriminatedUnion("type", [
  StringParam,
  NumberParam,
  IntegerParam,
  BooleanParam,
]);
export type ParamSpec = z.output<typeof ParamSpecSchema>;
export const ParamsSchema = z
  .record(keySchema, ParamSpecSchema)
  .refine((p) => Object.keys(p).length <= LIMITS.maxParams, `at most ${LIMITS.maxParams} params`);
export type Params = z.output<typeof ParamsSchema>;

export type RecipeKind = "read" | "write";

export function isWriteStep(step: Step): boolean {
  return step.action === "submit" || (step.action === "click" && step.submit === true);
}

export const RecipeSchema = z
  .strictObject({
    name: nameSchema,
    description: z.string().min(1).max(LIMITS.maxDescriptionLength),
    kind: z.enum(["read", "write"]),
    params: ParamsSchema.default({}),
    steps: z.array(StepSchema).min(1).max(LIMITS.maxSteps),
  })
  .superRefine((recipe, ctx) => {
    if (recipe.steps[0]?.action !== "goto") {
      ctx.addIssue({ code: "custom", path: ["steps", 0], message: "first step must be goto" });
    }
    const outputKeys = new Set<string>();
    let hasWriteStep = false;
    for (const [index, step] of recipe.steps.entries()) {
      if (isWriteStep(step)) {
        hasWriteStep = true;
        if (recipe.kind === "read") {
          ctx.addIssue({ code: "custom", path: ["steps", index], message: WRITE_STEP_IN_READ_RECIPE });
        }
      }
      if ("as" in step) {
        if (outputKeys.has(step.as)) {
          ctx.addIssue({ code: "custom", path: ["steps", index, "as"], message: "duplicate output key" });
        }
        outputKeys.add(step.as);
      }
      let field: "url" | "value";
      let template: string;
      if (step.action === "goto") {
        field = "url";
        template = step.url;
      } else if (step.action === "fill" || step.action === "select") {
        field = "value";
        template = step.value;
      } else {
        continue;
      }
      for (const ref of templateRefs(template)) {
        if (!Object.hasOwn(recipe.params, ref)) {
          ctx.addIssue({ code: "custom", path: ["steps", index, field], message: `undeclared param ${ref}` });
        }
      }
    }
    if (recipe.kind === "write" && !hasWriteStep) {
      ctx.addIssue({ code: "custom", path: ["steps"], message: WRITE_RECIPE_WITHOUT_WRITE_STEP });
    }
    if (recipe.kind === "read" && outputKeys.size === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["steps"],
        message: "read recipe needs at least one extract step",
      });
    }
  });

export type Recipe = z.output<typeof RecipeSchema>;
export type RecipeInput = z.input<typeof RecipeSchema>;

function paramValueSchema(param: ParamSpec): z.ZodType {
  switch (param.type) {
    case "string": {
      if (param.enum) return z.enum(param.enum);
      const string = z.string().max(param.maxLength ?? LIMITS.maxStringParamLength);
      return param.required ? string.min(1) : string;
    }
    case "integer":
    case "number": {
      let number = param.type === "integer" ? z.number().int() : z.number();
      if (param.minimum !== undefined) number = number.min(param.minimum);
      if (param.maximum !== undefined) number = number.max(param.maximum);
      return number;
    }
    case "boolean":
      return z.boolean();
  }
}

export function paramsToZod(params: Params): z.ZodObject {
  return z.strictObject(
    Object.fromEntries(
      Object.entries(params).map(([name, param]) => {
        const schema = paramValueSchema(param).describe(param.description);
        return [name, param.required ? schema : schema.optional()];
      }),
    ),
  );
}

export type JsonSchemaObject = {
  type: "object";
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
  [key: string]: unknown;
};

export function paramsToJsonSchema(params: Params): JsonSchemaObject {
  const { $schema: _draft, ...schema } = z.toJSONSchema(paramsToZod(params), {
    target: "draft-2020-12",
  });
  return { ...schema, type: "object", additionalProperties: false };
}
