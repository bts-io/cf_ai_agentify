// Runs the whole Agentify pipeline (crawl, infer, fold, verify) once per request on the throwaway smoke
// Worker, with in-memory steps, snapshots and tool store and without AI Gateway, and serves the demo shop
// itself so write tests never reach the live site. GET /run?url=<site> with the smoke token header.
import type { BrowserWorker } from "@cloudflare/playwright";
import { Hono } from "hono";
import { demoShop } from "../../src/worker/demo-shop";
import { kitesurfDriver } from "../../src/worker/recipes/kitesurf";
import { runRecipe } from "../../src/worker/recipes/runner";
import { kitesurfCrawler } from "../../src/worker/workflows/agentify-steps/crawl";
import { runAgentify } from "../../src/worker/workflows/agentify-steps/run";
import type { AgentifyDeps, ToolRow } from "../../src/worker/workflows/agentify-steps/types";
import { normaliseSiteUrl, siteIdForOrigin } from "../../src/worker/workflows/agentify-steps/url";

type Env = { BROWSER: BrowserWorker; AI: Ai; SMOKE_TOKEN?: string };
const app = new Hono<{ Bindings: Env }>();
app.route("/demo-shop", demoShop);

app.get("/run", async (c) => {
  if (!c.env.SMOKE_TOKEN || c.req.header("x-smoke-token") !== c.env.SMOKE_TOKEN) return c.text("no", 403);
  const target = normaliseSiteUrl(c.req.query("url") ?? "");
  const siteId = siteIdForOrigin(target.origin);
  let rows: ToolRow[] = [];
  const env = c.env as unknown as Env & Cloudflare.Env;
  const deps: AgentifyDeps = {
    step: { do: (_name, _config, cb) => cb({ attempt: 1 }) },
    fetch: (input, init) => fetch(input, init),
    crawler: kitesurfCrawler(env),
    ai: { run: (model, inputs) => env.AI.run(model as never, inputs as never) },
    runner: (recipe, input, origin) => runRecipe(recipe, input, kitesurfDriver(env.BROWSER), { origin }),
    snapshots: { put: async () => null } as unknown as AgentifyDeps["snapshots"],
    store: {
      markRunning: async () => {},
      replaceSiteTools: async (_site, _status, next) => {
        rows = next;
      },
    },
    progress: async () => {},
    notifyToolsChanged: async () => {},
    now: () => Date.now(),
    config: { gatewayId: "none", demoShopOrigin: new URL(c.req.url).origin },
  };
  const summary = await runAgentify(deps, { siteId, url: target.url }, { runId: crypto.randomUUID(), startedAt: Date.now() });
  return c.json({
    summary,
    tools: rows.map((row) => ({
      name: row.name,
      kind: row.kind,
      source: row.source,
      verifyStatus: row.verifyStatus,
      recipe: row.source === "inferred" ? row.recipe : undefined,
    })),
  });
});

export default app;
