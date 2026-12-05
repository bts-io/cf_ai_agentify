import { describe, expect, it } from "vitest";
import {
  allowChatMessage,
  chatRateLimitKey,
  clientIp,
  isChatRequestFrame,
  rateLimitedFrame,
} from "../../src/worker/agents/rate-limit";

function limiter(success: boolean) {
  const keys: string[] = [];
  return {
    keys,
    limit: async ({ key }: { key: string }) => {
      keys.push(key);
      return { success };
    },
  };
}

describe("chat rate limit per IP", () => {
  it("recognises only chat request frames", () => {
    expect(
      isChatRequestFrame(JSON.stringify({ type: "cf_agent_use_chat_request", id: "r1", init: {} })),
    ).toBe(true);
    expect(isChatRequestFrame(JSON.stringify({ type: "cf_agent_tool_approval", toolCallId: "c1" }))).toBe(
      false,
    );
    expect(isChatRequestFrame("not json")).toBe(false);
    expect(isChatRequestFrame(new ArrayBuffer(4))).toBe(false);
  });

  it("reads the client IP from cf-connecting-ip", () => {
    expect(clientIp(new Headers({ "cf-connecting-ip": "203.0.113.7" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers())).toBeNull();
  });

  it("keys the limiter by IP with a chat prefix", () => {
    expect(chatRateLimitKey("203.0.113.7")).toBe("chat:203.0.113.7");
    expect(chatRateLimitKey(null)).toBe("chat:unknown");
  });

  it("allows a message when the limiter succeeds", async () => {
    const rl = limiter(true);
    expect(await allowChatMessage(rl, "203.0.113.7")).toBe(true);
    expect(rl.keys).toEqual(["chat:203.0.113.7"]);
  });

  it("refuses a message when the limiter says the IP is over its limit", async () => {
    expect(await allowChatMessage(limiter(false), "203.0.113.7")).toBe(false);
  });

  it("allows messages when no limiter is bound (tests, local dev)", async () => {
    expect(await allowChatMessage(undefined, "203.0.113.7")).toBe(true);
  });

  it("answers a refused request with a terminal error frame for that request id", () => {
    const frame = JSON.parse(rateLimitedFrame("r1"));
    expect(frame).toMatchObject({ type: "cf_agent_use_chat_response", id: "r1", done: true, error: true });
    expect(String(frame.body)).toMatch(/too many messages/i);
  });
});
