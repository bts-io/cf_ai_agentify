// In-memory stand-ins for the Workflows step API, Kitesurf, Workers AI,
// the recipe runner, R2 and D1. No network, no runtime bindings.
import type { RunResult } from "../../src/worker/recipes/runner";
import type {
  AgentifyDeps,
  AgentifyProgress,
  PageCapture,
  ToolRow,
} from "../../src/worker/workflows/agentify-steps/types";
import { capture } from "./fixtures";

export type StepCall = { name: string; config: unknown };

export class FakeStep {
  calls: StepCall[] = [];
  /** Step names that throw every time (simulates exhausted retries). */
  failing = new Set<string>();

  async do<T>(name: string, config: unknown, cb: () => Promise<T>): Promise<T> {
    this.calls.push({ name, config });
    if (this.failing.has(name)) throw new Error(`step ${name} failed`);
    return cb();
  }

  names(): string[] {
    return this.calls.map((c) => c.name);
  }
}

export class FakeCrawler {
  captured: string[] = [];
  constructor(public pages: Record<string, Partial<PageCapture>> = {}) {}

  async capture(url: string): Promise<PageCapture> {
    this.captured.push(url);
    return capture(url, this.pages[url] ?? {});
  }
}

export type AiCall = { model: string; inputs: Record<string, unknown>; options: unknown };

export class FakeAi {
  calls: AiCall[] = [];
  /** Responses returned in order, one per call; the last one repeats. */
  constructor(public responses: unknown[] = [{ response: { recipes: [] }, usage: { total_tokens: 100 } }]) {}

  async run(model: string, inputs: Record<string, unknown>, options: unknown): Promise<unknown> {
    this.calls.push({ model, inputs, options });
    const i = Math.min(this.calls.length - 1, this.responses.length - 1);
    const r = this.responses[i];
    if (r instanceof Error) throw r;
    return r;
  }
}

export type RunnerCall = { name: string; input: unknown; origin: string };

export function fakeRunner(
  result: (name: string) => unknown = () => ({ ok: true, data: { title: "Hello" }, steps: [] }),
) {
  const calls: RunnerCall[] = [];
  const runner = async (recipe: { name: string }, input: unknown, origin: string) => {
    calls.push({ name: recipe.name, input, origin });
    return result(recipe.name) as RunResult;
  };
  return { runner, calls };
}

export class FakeR2 {
  puts: { key: string; size: number }[] = [];
  async put(key: string, value: unknown): Promise<null> {
    const size =
      typeof value === "string" ? value.length : value instanceof Uint8Array ? value.byteLength : 0;
    this.puts.push({ key, size });
    return null;
  }
}

export class FakeStore {
  running: { id: string; url: string; origin: string }[] = [];
  replaced: { siteId: string; status: string; rows: ToolRow[] }[] = [];
  failed: { siteId: string; status: string }[] = [];

  async markRunning(site: { id: string; url: string; origin: string }) {
    this.running.push(site);
  }
  async replaceSiteTools(site: { id: string }, status: string, rows: ToolRow[]) {
    this.replaced.push({ siteId: site.id, status, rows });
  }
  async markFailed(siteId: string, status: string) {
    this.failed.push({ siteId, status });
  }
}

/** fetch stand-in keyed by full URL; unknown URLs answer 404. */
export function fakeFetch(routes: Record<string, { status?: number; body: string }>) {
  const calls: { url: string; headers: Headers }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, headers: new Headers(init?.headers) });
    const r = routes[url];
    if (!r) return new Response("not found", { status: 404 });
    return new Response(r.body, { status: r.status ?? 200 });
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export type Harness = {
  deps: AgentifyDeps;
  step: FakeStep;
  crawler: FakeCrawler;
  ai: FakeAi;
  runnerCalls: RunnerCall[];
  r2: FakeR2;
  store: FakeStore;
  events: AgentifyProgress[];
};

export function harness(
  opts: {
    pages?: Record<string, Partial<PageCapture>>;
    ai?: unknown[];
    runner?: (name: string) => unknown;
    routes?: Record<string, { status?: number; body: string }>;
    demoShopOrigin?: string;
    now?: () => number;
  } = {},
): Harness {
  const step = new FakeStep();
  const crawler = new FakeCrawler(opts.pages);
  const ai = new FakeAi(opts.ai);
  const { runner, calls: runnerCalls } = fakeRunner(opts.runner);
  const r2 = new FakeR2();
  const store = new FakeStore();
  const events: AgentifyProgress[] = [];
  const { fetch } = fakeFetch(opts.routes ?? {});
  const deps = {
    step,
    fetch,
    crawler,
    ai,
    runner,
    snapshots: r2,
    store,
    progress: async (e: AgentifyProgress) => {
      events.push(e);
    },
    notifyToolsChanged: async () => {},
    now: opts.now ?? (() => 1_000_000),
    config: { gatewayId: "cf-ai-agentify", demoShopOrigin: opts.demoShopOrigin },
  } as unknown as AgentifyDeps;
  return { deps, step, crawler, ai, runnerCalls, r2, store, events };
}

export const META = { runId: "shop-example-com-1", startedAt: 1_000_000 };
