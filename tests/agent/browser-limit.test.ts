/** biome-ignore-all lint/complexity/useLiteralKeys: Exercise the chat agent's private tool wiring with a fake binding. */
import { env, runInDurableObject } from "cloudflare:test";
import type { SessionlessBrowser } from "@cloudflare/playwright";
import { getAgentByName } from "agents";
import { describe, expect, it, vi } from "vitest";
import type { SiteChatAgent } from "../../src/worker/agents/site-chat-agent";
import { buildSiteTools } from "../../src/worker/agents/tools";
import { chatInstanceName } from "../../src/worker/api/visitor";
import { fakeLimiter } from "../api/helpers";
import { exec, record } from "./fakes";

const IP = "203.0.113.7";

async function withLimiter(
  success: boolean,
  run: (agent: SiteChatAgent, connect: () => unknown) => Promise<void>,
) {
  const limiter = fakeLimiter(success);
  const browser = { isConnected: () => true, close: vi.fn() } as unknown as SessionlessBrowser;
  const connect = vi.fn(async () => browser);
  const stub = await getAgentByName(
    env.SiteChatAgent,
    chatInstanceName("browser-limit", crypto.randomUUID()),
  );
  await runInDurableObject(stub, async (agent: SiteChatAgent) => {
    const original = agent["env"];
    const options = agent["browser"]["opts"];
    const originalConnect = options.connect;
    agent["env"] = { ...original, RL_BROWSER: limiter } as Env;
    options.connect = connect;
    try {
      await run(agent, connect);
    } finally {
      agent["env"] = original;
      options.connect = originalConnect;
    }
  });
  expect(limiter.keys).toEqual([`browser:${IP}`]);
}

describe("Kitesurf session rate limit", () => {
  it.each(["fresh", "stale"])(
    "returns a busy refusal without opening a browser for a %s tool",
    async (age) => {
      await withLimiter(false, async (agent, connect) => {
        const deps = agent["toolDeps"]("https://shop.example", new Map(), IP);
        const { tools } = buildSiteTools(
          [record({ lastVerifiedAt: age === "fresh" ? Date.now() : null })],
          deps,
        );
        expect(await exec(tools.search_products, { q: "boots" })).toEqual({ refused: true, reason: "busy" });
        expect(connect).not.toHaveBeenCalled();
      });
    },
  );

  it("checks the client's quota only when opening a new session", async () => {
    await withLimiter(true, async (agent, connect) => {
      const { getBrowser } = agent["toolDeps"]("https://shop.example", new Map(), IP);
      const [first, second] = await Promise.all([getBrowser(), getBrowser()]);
      expect(second).toBe(first);
      expect(await getBrowser()).toBe(first);
      expect(connect).toHaveBeenCalledTimes(1);
    });
  });
});
