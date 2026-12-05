import { AgentWorkflow, type AgentWorkflowEvent, type AgentWorkflowStep } from "agents/workflows";
import type { SiteAgent } from "../agents/site-agent";
import { kitesurfDriver } from "../recipes/kitesurf";
import { runRecipe } from "../recipes/runner";
import { kitesurfCrawler } from "./agentify-steps/crawl";
import { d1ToolStore } from "./agentify-steps/persist";
import { runAgentify } from "./agentify-steps/run";
import type { AgentifyDeps, AgentifyParams, AgentifyProgress } from "./agentify-steps/types";

export class AgentifyWorkflow extends AgentWorkflow<SiteAgent, AgentifyParams, AgentifyProgress> {
  async run(event: AgentWorkflowEvent<AgentifyParams>, step: AgentWorkflowStep) {
    try {
      const deps: AgentifyDeps = {
        step,
        fetch: (input, init) => fetch(input, init),
        crawler: kitesurfCrawler(this.env),
        ai: this.env.AI,
        runner: (recipe, input, origin) =>
          runRecipe(recipe, input, kitesurfDriver(this.env.BROWSER), { origin }),
        snapshots: this.env.SNAPSHOTS,
        store: d1ToolStore(this.env.DB),
        progress: (progress) => this.reportProgress(progress),
        notifyToolsChanged: (siteId) => this.env.SiteMcp.getByName(siteId).toolsChanged(),
        now: () => Date.now(),
        config: {
          gatewayId: this.env.AI_GATEWAY_ID,
          demoShopOrigin: this.env.DEMO_SHOP_ORIGIN ? new URL(this.env.DEMO_SHOP_ORIGIN).origin : undefined,
        },
      };
      const summary = await runAgentify(deps, event.payload, {
        runId: event.instanceId,
        startedAt: event.timestamp.getTime(),
      });
      await step.reportComplete(summary);
      return summary;
    } catch (error) {
      try {
        await step.reportError(error instanceof Error ? error.message : String(error));
      } catch {
        console.warn("Agentify error delivery failed");
      }
      throw error;
    }
  }
}
