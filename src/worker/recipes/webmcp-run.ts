import { z } from "zod";
import {
  type BrowserDriver,
  DEFAULT_RUN_OPTIONS,
  DriverError,
  isBlockedHost,
  type RunResult,
  withTimeout,
} from "./runner";

/** A tool the page declares through WebMCP. Agentify runs it by opening the page and invoking it there. */
export const WebMcpRefSchema = z.object({
  source: z.literal("webmcp"),
  pageUrl: z.string().url(),
  toolName: z.string().min(1).max(200),
});
export type WebMcpRef = z.output<typeof WebMcpRefSchema>;

export function isWebMcpRef(recipe: unknown): recipe is WebMcpRef {
  return WebMcpRefSchema.safeParse(recipe).success;
}

const TIMEOUT_MS = 20_000;

export async function runWebMcpTool(
  ref: WebMcpRef,
  input: Record<string, unknown>,
  driver: BrowserDriver,
  opts: { origin: string; kind: "read" | "write" },
): Promise<RunResult> {
  const fail = (
    code: "INVALID_ORIGIN" | "NAVIGATION_BLOCKED" | "BROWSER_ERROR",
    message: string,
  ): RunResult => ({ ok: false, error: { code, message }, steps: [] });
  const origin = URL.parse(opts.origin);
  const page = URL.parse(ref.pageUrl);
  if (!origin || isBlockedHost(origin.hostname)) return fail("INVALID_ORIGIN", "origin is not allowed");
  if (!page || page.origin !== origin.origin) return fail("NAVIGATION_BLOCKED", "tool page left site origin");
  if (!driver.invokeWebMcp) return fail("BROWSER_ERROR", "this browser cannot run page tools");
  const { stepTimeoutMs, maxOutputBytes } = DEFAULT_RUN_OPTIONS;
  try {
    await withTimeout(driver.open({ readOnly: opts.kind === "read", origin: origin.origin }), stepTimeoutMs);
    await driver.goto(page.href, "load", TIMEOUT_MS);
    const current = URL.parse(await driver.currentUrl());
    if (current?.origin !== origin.origin) return fail("NAVIGATION_BLOCKED", "tool page left site origin");

    const output = await driver.invokeWebMcp(ref.toolName, input, TIMEOUT_MS);
    if (new TextEncoder().encode(JSON.stringify(output)).length > maxOutputBytes) {
      return fail("BROWSER_ERROR", "page tool output too large");
    }
    return { ok: true, data: { result: output }, steps: [] };
  } catch (error) {
    return fail("BROWSER_ERROR", error instanceof DriverError ? error.message : "page tool failed");
  } finally {
    await withTimeout(driver.close(), stepTimeoutMs).catch(() => {});
  }
}
