import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { getAgentByName } from "agents";
import type { UIMessage } from "ai";
import { expect, it, vi } from "vitest";
import type { SiteChatAgent } from "../../src/worker/agents/site-chat-agent";
import { chatInstanceName } from "../../src/worker/api/visitor";

const DAY = 24 * 60 * 60 * 1000;
const message: UIMessage = { id: "idle-message", role: "user", parts: [{ type: "text", text: "Hello" }] };

it("replaces the idle sweep on each turn and destroys the chat after 30 idle days", async () => {
  const start = Math.ceil(Date.now() / 1000) * 1000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  try {
    const name = chatInstanceName("idle-site", crypto.randomUUID());
    const stub = await getAgentByName(env.SiteChatAgent, name);
    const turn = (expectedExpiry: number) =>
      runInDurableObject(stub, async (agent: SiteChatAgent, state) => {
        await agent.persistMessages([message]);
        // biome-ignore lint/complexity/useLiteralKeys: Replace the AI binding on the real Durable Object.
        const bindings = agent["env"];
        Object.assign(agent, { env: { ...bindings, AI: { run: async () => ({ response: "Hello" }) } } });
        try {
          const response = await agent.onChatMessage(() => {});
          expect(await response.text()).toContain("Hello");
        } finally {
          Object.assign(agent, { env: bindings });
        }
        expect(await agent.listSchedules()).toEqual([
          expect.objectContaining({ time: expectedExpiry / 1000 }),
        ]);
        expect(await state.storage.getAlarm()).toBe(expectedExpiry);
      });

    await turn(start + 30 * DAY);
    clock.mockReturnValue(start + DAY);
    await turn(start + 31 * DAY);

    clock.mockReturnValue(start + 30 * DAY);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await runInDurableObject(stub, (agent: SiteChatAgent) => {
      expect(agent.messages).toEqual([message]);
    });

    clock.mockReturnValue(start + 31 * DAY);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    // The SDK aborts the old isolate on a timer after clearing storage.
    const reopened = await vi.waitFor(() => getAgentByName(env.SiteChatAgent, name));
    await runInDurableObject(reopened, async (agent: SiteChatAgent) => {
      expect(agent.messages).toEqual([]);
      expect(await agent.listSchedules()).toEqual([]);
    });
  } finally {
    clock.mockRestore();
  }
});
