import { env, runInDurableObject, SELF } from "cloudflare:test";
import { AIChatAgent } from "@cloudflare/ai-chat";
import { type Connection, getAgentByName } from "agents";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingWriteApprovals } from "../../src/worker/agents/approvals";
import type { SiteAgent } from "../../src/worker/agents/site-agent";
import type { SiteChatAgent } from "../../src/worker/agents/site-chat-agent";
import { beginRun, markRunRunning, type SiteAgentState } from "../../src/worker/agents/state";
import { chatInstanceName, VISITOR_COOKIE } from "../../src/worker/api/visitor";
import { clearSites, seedSite } from "../api/helpers";

const VISITOR_A = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const VISITOR_B = "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d";

beforeEach(clearSites);

function approvalsOf(agent: SiteChatAgent) {
  return (agent as unknown as { approvals: PendingWriteApprovals }).approvals;
}

describe("per-browser chats", () => {
  it("keeps the shared per-site agent out of chat", async () => {
    const stub = await getAgentByName(env.SiteAgent, "split-site");
    await runInDurableObject(stub, (agent: SiteAgent) => {
      expect(agent).not.toBeInstanceOf(AIChatAgent);
    });
    const chat = await getAgentByName(env.SiteChatAgent, chatInstanceName("split-site", VISITOR_A));
    await runInDurableObject(chat, (agent: SiteChatAgent) => {
      expect(agent).toBeInstanceOf(AIChatAgent);
    });
  });

  it("does not let visitor B approve or deny visitor A's pending write", async () => {
    const call = { toolCallId: "call-a1", toolName: "add_to_cart", input: { sku: "A1" } };
    const recipe = { name: "add_to_cart", steps: [] };
    const a = await getAgentByName(env.SiteChatAgent, chatInstanceName("split-site", VISITOR_A));
    const b = await getAgentByName(env.SiteChatAgent, chatInstanceName("split-site", VISITOR_B));
    await runInDurableObject(a, async (agent: SiteChatAgent) => {
      expect(await approvalsOf(agent).request(call, recipe)).toBe(true);
    });

    for (const approved of [true, false]) {
      await runInDurableObject(b, async (agent: SiteChatAgent) => {
        const chat = vi.spyOn(agent, "onChatMessage").mockResolvedValue(new Response("unused"));
        const connection = { id: "b", state: {}, send: vi.fn() } as unknown as Connection;
        try {
          await agent.onMessage(
            connection,
            JSON.stringify({ type: "cf_agent_tool_approval", toolCallId: call.toolCallId, approved }),
          );
          expect(chat).not.toHaveBeenCalled();
        } finally {
          chat.mockRestore();
        }
      });
    }

    await runInDurableObject(a, async (agent: SiteChatAgent) => {
      expect(await approvalsOf(agent).isPending(call)).toBe(true);
      expect(await approvalsOf(agent).consume(call, recipe)).toBe(false);
    });
  });

  it("sends workflow progress to every visitor viewing the site", async () => {
    await seedSite("split-site", "https://split.example", "agentifying", Date.now());
    const sockets = await Promise.all(
      [VISITOR_A, VISITOR_B].map(async (visitor) => {
        const res = await SELF.fetch("https://agentify.test/agents/site-agent/split-site", {
          headers: { upgrade: "websocket", cookie: `${VISITOR_COOKIE}=${visitor}` },
        });
        const ws = res.webSocket;
        if (!ws) throw new Error(`expected a websocket, got ${res.status}`);
        ws.accept();
        const seen = new Promise<SiteAgentState>((resolve) => {
          ws.addEventListener("message", (event) => {
            const frame = JSON.parse(String(event.data)) as { type?: string; state?: SiteAgentState };
            if (frame.type === "cf_agent_state" && frame.state?.progress.message === "Crawled /about") {
              resolve(frame.state);
            }
          });
        });
        return { ws, seen };
      }),
    );

    const stub = await getAgentByName(env.SiteAgent, "split-site");
    await runInDurableObject(stub, async (agent: SiteAgent) => {
      const started = beginRun(agent.state, { url: "https://split.example/", now: Date.now() });
      if (!started.ok) throw new Error("run should start");
      agent.setState(markRunRunning(started.state, started.workflowId));
      await agent.onWorkflowProgress("AGENTIFY_WORKFLOW", started.workflowId, {
        type: "agentify.progress",
        runId: started.workflowId,
        siteId: "split-site",
        step: "crawl",
        index: 0,
        status: "done",
        message: "Crawled /about",
        counts: { pages: 3 },
        at: Date.now(),
      });
    });

    for (const { ws, seen } of sockets) {
      const state = await seen;
      expect(state.progress.stage).toBe("crawl");
      expect(state.progress.pagesDone).toBe(3);
      ws.close();
    }
  });
});
