import { env, introspectWorkflow, runInDurableObject, SELF } from "cloudflare:test";
import { getAgentByName } from "agents";
import { beforeEach, describe, expect, it } from "vitest";
import type { SiteAgent } from "../../src/worker/agents/site-agent";
import { clearSites, seedSite } from "../api/helpers";

beforeEach(clearSites);

describe("terminal workflow failure", () => {
  it.each([
    ["normalise", "running"],
    ["normalise", "missing"],
    ["normalise", "failed"],
    ["persist", "running"],
  ])("reports failure in %s when the D1 row is %s", async (step, initialStatus) => {
    const siteId = `${step}-${initialStatus}-example`;
    const origin = `https://${step}-${initialStatus}.example`;
    const updatedAt = 1000;
    if (initialStatus !== "missing") await seedSite(siteId, origin, initialStatus, updatedAt);
    const workflow = await introspectWorkflow(env.AGENTIFY_WORKFLOW);
    try {
      const message = `${step} failed permanently`;
      await workflow.modifyAll(async (modifier) => {
        await modifier.disableRetryDelays();
        await modifier.mockStepResult(
          { name: "robots" },
          { rules: { allow: [], disallow: ["/"], sitemaps: [] }, sitemapUrls: [] },
        );
        await modifier.mockStepError({ name: step }, new Error(message));
      });

      const stub = await getAgentByName(env.SiteAgent, siteId);
      expect(await stub.startAgentify(origin)).toMatchObject({ ok: true });
      const [instance] = await workflow.get();
      await instance.waitForStatus("errored");

      await runInDurableObject(stub, (agent: SiteAgent) => {
        expect(agent.state.run).toMatchObject({ status: "failed", error: message });
        expect(agent.state.site.status).toBe("failed");
        expect(agent.state.progress.stage).toBe("failed");
      });
      const response = await SELF.fetch(`https://agentify.test/api/sites/${siteId}`);
      expect(response.status).toBe(200);
      const snapshot = await response.json();
      expect(snapshot).toMatchObject({ site: { id: siteId, status: "failed" } });
      if (initialStatus === "failed") expect(snapshot).toMatchObject({ site: { updatedAt } });
    } finally {
      await workflow.dispose();
    }
  });
});
