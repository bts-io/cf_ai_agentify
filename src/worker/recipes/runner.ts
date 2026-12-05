import { LIMITS, paramsToZod, type RecipeInput, RecipeSchema, type Step, type StepAction } from "./schema";

export type WaitUntil = "load" | "domcontentloaded" | "networkidle";
export type WaitState = "visible" | "attached";
export type ListField = { selector?: string; attr?: string };

export interface BrowserDriver {
  open(opts: { readOnly: boolean; origin: string }): Promise<void>;
  goto(url: string, waitUntil: WaitUntil, timeoutMs: number): Promise<void>;
  fill(selector: string, value: string, timeoutMs: number): Promise<void>;
  click(selector: string, timeoutMs: number): Promise<void>;
  select(selector: string, value: string, timeoutMs: number): Promise<void>;
  submit(selector: string, timeoutMs: number): Promise<void>;
  waitFor(selector: string, state: WaitState, timeoutMs: number): Promise<void>;
  text(selector: string, timeoutMs: number): Promise<string | null>;
  attr(selector: string, attr: string, timeoutMs: number): Promise<string | null>;
  list(
    selector: string,
    fields: Record<string, ListField>,
    limit: number,
    timeoutMs: number,
  ): Promise<Array<Record<string, string | null>>>;
  currentUrl(): Promise<string>;
  /** Invokes a tool the open page registered through WebMCP and returns its output. */
  invokeWebMcp?(toolName: string, input: Record<string, unknown>, timeoutMs: number): Promise<unknown>;
  close(): Promise<void>;
}

export type DriverErrorCode = "NOT_FOUND" | "NAVIGATION_FAILED" | "TIMEOUT" | "BROWSER_ERROR";
export class DriverError extends Error {
  constructor(
    public readonly code: DriverErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DriverError";
  }
}

export type RunErrorCode =
  | "INVALID_RECIPE"
  | "INVALID_INPUT"
  | "INVALID_ORIGIN"
  | "PRIVATE_HOST_BLOCKED"
  | "NAVIGATION_BLOCKED"
  | "NAVIGATION_FAILED"
  | "ELEMENT_NOT_FOUND"
  | "STEP_TIMEOUT"
  | "TOTAL_TIMEOUT"
  | "OUTPUT_TOO_LARGE"
  | "BROWSER_ERROR";

export type StepStatus = "ok" | "error" | "timeout" | "skipped";
export type StepTrace = {
  index: number;
  action: StepAction;
  status: StepStatus;
  ms: number;
  url?: string;
  detail?: string;
};
export type RunError = {
  code: RunErrorCode;
  message: string;
  step?: number;
  issues?: Array<{ path: string; message: string }>;
};
export type RunResult =
  | { ok: true; data: Record<string, unknown>; steps: StepTrace[] }
  | { ok: false; error: RunError; steps: StepTrace[] };

export type RunOptions = {
  origin: string;
  stepTimeoutMs?: number;
  totalTimeoutMs?: number;
  maxOutputBytes?: number;
};

export const DEFAULT_RUN_OPTIONS = {
  stepTimeoutMs: 10_000,
  maxStepTimeoutMs: 30_000,
  totalTimeoutMs: 60_000,
  maxTotalTimeoutMs: 120_000,
  maxOutputBytes: 32_768,
  maxMaxOutputBytes: 262_144,
} as const;

const TEMPLATE_RE = /\{\{([a-z][a-z0-9_]*)\}\}/g;
export function renderTemplate(
  template: string,
  values: Record<string, unknown>,
  mode: "url" | "raw",
): string {
  return template.replace(TEMPLATE_RE, (_, name: string) => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    const text = value == null ? "" : String(value);
    return mode === "url" ? encodeURIComponent(text) : text;
  });
}

function ipv4Blocked(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

export function isBlockedHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^\[(.*)\]$/, "$1");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  )
    return true;

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const octets = host.split(".").map(Number);
    return octets.every((octet) => octet <= 255) && ipv4Blocked(octets[0], octets[1]);
  }
  if (!host.includes(":")) return false;

  // Normalize IPv6, including expanded and dotted IPv4-mapped forms.
  const ipv6 = URL.parse(`http://[${host}]/`)?.hostname.slice(1, -1);
  if (!ipv6) return false;
  if (ipv6 === "::" || ipv6 === "::1") return true;
  const mapped = ipv6.match(/^::ffff:([0-9a-f]+):[0-9a-f]+$/);
  if (mapped) {
    const firstTwoOctets = Number.parseInt(mapped[1], 16);
    return ipv4Blocked(firstTwoOctets >> 8, firstTwoOctets & 0xff);
  }
  const first = Number.parseInt(ipv6.split(":")[0], 16);
  return (first >= 0xfc00 && first <= 0xfdff) || (first >= 0xfe80 && first <= 0xfebf);
}

class StepTimeout extends Error {}
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    p,
    new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new StepTimeout()), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function clamp(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || Number.isNaN(value)) return fallback;
  return Math.min(Math.max(1, Math.floor(value)), max);
}

function containsInput(text: string, inputs: string[]): boolean {
  const decoded = text.replace(/(?:%[a-f\d]{2})+/gi, (escapes) => {
    try {
      return decodeURIComponent(escapes);
    } catch {
      return escapes;
    }
  });
  return inputs.some((input) => text.includes(input) || decoded.includes(input));
}

function resolveAttr(attr: string | undefined, value: string | null, base: string): string | null {
  if (value === null || (attr !== "href" && attr !== "src")) return value;
  try {
    return new URL(value, base).href;
  } catch {
    return value;
  }
}

function truncate(value: string | null): string | null {
  return value === null ? null : value.slice(0, LIMITS.maxTextChars);
}

class RunFailure extends Error {
  constructor(
    public readonly code: RunErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function checkNavigation(url: URL | null, origin: string): URL {
  if (!url) throw new RunFailure("NAVIGATION_BLOCKED", "invalid page URL");
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new RunFailure("NAVIGATION_BLOCKED", "non-http URL");
  }
  if (isBlockedHost(url.hostname)) throw new RunFailure("NAVIGATION_BLOCKED", "private host");
  if (url.origin !== origin) throw new RunFailure("NAVIGATION_BLOCKED", "left site origin");
  return url;
}

function validationFailure(
  code: "INVALID_RECIPE" | "INVALID_INPUT",
  message: string,
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): RunResult {
  return {
    ok: false,
    error: {
      code,
      message,
      issues: issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message })),
    },
    steps: [],
  };
}

export async function runRecipe(
  recipe: RecipeInput,
  input: unknown,
  driver: BrowserDriver,
  opts: RunOptions,
): Promise<RunResult> {
  const parsed = RecipeSchema.safeParse(recipe);
  if (!parsed.success) {
    return validationFailure("INVALID_RECIPE", "recipe failed validation", parsed.error.issues);
  }
  const { kind, params, steps: recipeSteps } = parsed.data;
  const originUrl = URL.parse(opts.origin);
  if (!originUrl || (originUrl.protocol !== "http:" && originUrl.protocol !== "https:")) {
    return {
      ok: false,
      error: { code: "INVALID_ORIGIN", message: "origin must be http or https" },
      steps: [],
    };
  }
  if (isBlockedHost(originUrl.hostname)) {
    return {
      ok: false,
      error: { code: "PRIVATE_HOST_BLOCKED", message: "origin host is private" },
      steps: [],
    };
  }
  const origin = originUrl.origin;
  const inputParsed = paramsToZod(params).safeParse(input);
  if (!inputParsed.success) {
    return validationFailure("INVALID_INPUT", "input failed validation", inputParsed.error.issues);
  }
  const values = inputParsed.data;
  const suppliedInputs = Object.values(values)
    .filter((value) => value !== undefined && value !== "")
    .map(String);
  const stepTimeout = clamp(
    opts.stepTimeoutMs,
    DEFAULT_RUN_OPTIONS.stepTimeoutMs,
    DEFAULT_RUN_OPTIONS.maxStepTimeoutMs,
  );
  const totalTimeout = clamp(
    opts.totalTimeoutMs,
    DEFAULT_RUN_OPTIONS.totalTimeoutMs,
    DEFAULT_RUN_OPTIONS.maxTotalTimeoutMs,
  );
  const maxBytes = clamp(
    opts.maxOutputBytes,
    DEFAULT_RUN_OPTIONS.maxOutputBytes,
    DEFAULT_RUN_OPTIONS.maxMaxOutputBytes,
  );
  const steps: StepTrace[] = recipeSteps.map(({ action }, index) => ({
    index,
    action,
    status: "skipped",
    ms: 0,
  }));
  const deadline = Date.now() + totalTimeout;
  const data: Record<string, unknown> = {};
  try {
    try {
      await withTimeout(driver.open({ readOnly: kind === "read", origin }), stepTimeout);
    } catch {
      return { ok: false, error: { code: "BROWSER_ERROR", message: "browser failed to open" }, steps };
    }
    for (const [index, step] of recipeSteps.entries()) {
      const started = Date.now();
      const remaining = deadline - started;
      const timeout = Math.min(stepTimeout, remaining);
      const { action } = step;
      try {
        if (timeout <= 0) throw new RunFailure("TOTAL_TIMEOUT", "run exceeded its total time");
        const url = await withTimeout(
          executeStep(step, values, driver, origin, timeout, data).then(async () =>
            checkNavigation(URL.parse(await driver.currentUrl()), origin),
          ),
          timeout,
        );
        const trace: StepTrace = {
          index,
          action,
          status: "ok",
          ms: Date.now() - started,
        };
        if (!containsInput(url.pathname, suppliedInputs)) trace.url = url.origin + url.pathname;
        steps[index] = trace;
      } catch (cause) {
        const { code, message } = stepFailure(cause, remaining < stepTimeout, suppliedInputs);
        const status = code === "STEP_TIMEOUT" || code === "TOTAL_TIMEOUT" ? "timeout" : "error";
        steps[index] = { index, action, status, ms: Date.now() - started };
        return { ok: false, error: { code, message, step: index }, steps };
      }
    }
    if (new TextEncoder().encode(JSON.stringify(data)).length > maxBytes) {
      return {
        ok: false,
        error: { code: "OUTPUT_TOO_LARGE", message: `output over ${maxBytes} bytes` },
        steps,
      };
    }
    return { ok: true, data, steps };
  } finally {
    try {
      await withTimeout(driver.close(), stepTimeout);
    } catch {
      // A cleanup error must not replace the recipe result.
    }
  }
}

const DRIVER_ERROR_CODES = {
  NOT_FOUND: "ELEMENT_NOT_FOUND",
  NAVIGATION_FAILED: "NAVIGATION_FAILED",
  TIMEOUT: "STEP_TIMEOUT",
  BROWSER_ERROR: "BROWSER_ERROR",
} as const satisfies Record<DriverErrorCode, RunErrorCode>;

function stepFailure(cause: unknown, totalBound: boolean, inputs: string[]): RunError {
  if (cause instanceof RunFailure) return { code: cause.code, message: cause.message };
  if (cause instanceof StepTimeout) {
    return totalBound
      ? { code: "TOTAL_TIMEOUT", message: "run exceeded its total time" }
      : { code: "STEP_TIMEOUT", message: "step timed out" };
  }
  if (cause instanceof DriverError) {
    const message = containsInput(cause.message, inputs) ? "browser error" : cause.message.slice(0, 300);
    return { code: DRIVER_ERROR_CODES[cause.code], message };
  }
  return { code: "BROWSER_ERROR", message: "browser error" };
}

async function executeStep(
  step: Step,
  values: Record<string, unknown>,
  driver: BrowserDriver,
  origin: string,
  timeout: number,
  data: Record<string, unknown>,
): Promise<void> {
  switch (step.action) {
    case "goto": {
      let rendered: string;
      try {
        rendered = renderTemplate(step.url, values, "url");
      } catch {
        throw new RunFailure("NAVIGATION_BLOCKED", "invalid page URL");
      }
      const target = checkNavigation(URL.parse(rendered, origin), origin);
      return driver.goto(target.href, step.waitUntil, timeout);
    }
    case "fill":
      return driver.fill(step.selector, renderTemplate(step.value, values, "raw"), timeout);
    case "select":
      return driver.select(step.selector, renderTemplate(step.value, values, "raw"), timeout);
    case "click":
      return driver.click(step.selector, timeout);
    case "submit":
      return driver.submit(step.selector, timeout);
    case "wait_for":
      return driver.waitFor(step.selector, step.state, timeout);
    case "extract_text": {
      const value = await driver.text(step.selector, timeout);
      if (value === null && !step.optional) throw new RunFailure("ELEMENT_NOT_FOUND", "no matching element");
      data[step.as] = truncate(value);
      return;
    }
    case "extract_attr": {
      const value = await driver.attr(step.selector, step.attr, timeout);
      if (value === null && !step.optional)
        throw new RunFailure("ELEMENT_NOT_FOUND", "no matching attribute");
      const base =
        value !== null && (step.attr === "href" || step.attr === "src") ? await driver.currentUrl() : origin;
      data[step.as] = truncate(resolveAttr(step.attr, value, base));
      return;
    }
    case "extract_list": {
      const rows = await driver.list(step.selector, step.fields, step.limit, timeout);
      if (rows.length === 0 && !step.optional) throw new RunFailure("ELEMENT_NOT_FOUND", "no matching items");
      const fields = Object.entries(step.fields);
      const hasLinks = fields.some(([, { attr }]) => attr === "href" || attr === "src");
      const base = rows.length > 0 && hasLinks ? await driver.currentUrl() : origin;
      data[step.as] = rows
        .slice(0, step.limit)
        .map((row) =>
          Object.fromEntries(
            fields.map(([key, { attr }]) => [
              key,
              truncate(resolveAttr(attr, Object.hasOwn(row, key) ? (row[key] ?? null) : null, base)),
            ]),
          ),
        );
      return;
    }
  }
}
