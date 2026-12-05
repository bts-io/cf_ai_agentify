export function parseChatFrame(message: unknown): Record<string, unknown> | undefined {
  if (typeof message !== "string") return;
  try {
    const value: unknown = JSON.parse(message);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Ignore messages outside the chat protocol.
  }
}

export function isChatRequestFrame(message: unknown): boolean {
  return parseChatFrame(message)?.type === "cf_agent_use_chat_request";
}

export function clientIp(headers: Headers): string | null {
  return headers.get("cf-connecting-ip");
}

export function chatRateLimitKey(ip: string | null): string {
  return `chat:${ip ?? "unknown"}`;
}

export async function allowChatMessage(
  limiter: { limit(options: { key: string }): Promise<{ success: boolean }> } | undefined,
  ip: string | null,
): Promise<boolean> {
  return limiter ? (await limiter.limit({ key: chatRateLimitKey(ip) })).success : true;
}

export function rateLimitedFrame(id: string): string {
  return JSON.stringify({
    type: "cf_agent_use_chat_response",
    id,
    body: "Too many messages. Please wait a minute and try again.",
    done: true,
    error: true,
  });
}
