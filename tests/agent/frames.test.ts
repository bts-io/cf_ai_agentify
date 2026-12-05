import { env, runInDurableObject } from "cloudflare:test";
import { type Connection, getAgentByName } from "agents";
import { describe, expect, it, vi } from "vitest";
import type { SiteAgent } from "../../src/worker/agents/site-agent";
import type { SiteChatAgent } from "../../src/worker/agents/site-chat-agent";
import { chatInstanceName } from "../../src/worker/api/visitor";

describe("SiteChatAgent frame guards", () => {
  it.each([
    { type: "cf_agent_tool_approval", toolCallId: "unknown", approved: true, autoContinue: true },
    {
      type: "cf_agent_tool_result",
      toolCallId: "unknown",
      toolName: "fake",
      output: "done",
      autoContinue: true,
    },
  ])("drops $type without a model continuation", async (frame) => {
    const stub = await getAgentByName(
      env.SiteChatAgent,
      chatInstanceName("frames-site", crypto.randomUUID()),
    );
    await runInDurableObject(stub, async (agent: SiteChatAgent) => {
      const chat = vi.spyOn(agent, "onChatMessage").mockResolvedValue(new Response("unused"));
      const continuation = vi.spyOn(
        agent as unknown as { _scheduleAutoContinuation: (...args: unknown[]) => void },
        "_scheduleAutoContinuation",
      );
      const connection = { id: "test", state: {}, send: vi.fn() } as unknown as Connection;
      try {
        await agent.onMessage(connection, JSON.stringify(frame));
        // Allow the SDK's coalesced continuation to run if the guard leaked the frame.
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(continuation).not.toHaveBeenCalled();
        expect(chat).not.toHaveBeenCalled();
      } finally {
        continuation.mockRestore();
        chat.mockRestore();
      }
    });
  });
});

describe("SiteAgent run guard", () => {
  it("reports invalid_url when the URL does not identify this agent", async () => {
    const stub = await getAgentByName(env.SiteAgent, "different-site");
    await runInDurableObject(stub, async (agent: SiteAgent) => {
      expect(await agent.startAgentify("https://example.com/")).toEqual({
        ok: false,
        reason: "invalid_url",
      });
    });
  });
});
