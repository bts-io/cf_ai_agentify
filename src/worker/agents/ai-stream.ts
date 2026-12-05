/**
 * Workers AI streams through AI Gateway can carry each token twice in one event: as the native
 * `response` field and as the OpenAI style `choices[0].delta`. workers-ai-provider emits a text delta
 * for both, so the chat shows every word doubled. Keep only the OpenAI style copy in such events.
 */
export function dropDuplicateDeltas(event: unknown): unknown {
  if (typeof event !== "object" || event === null) return event;
  const record = event as Record<string, unknown>;
  const choices = record.choices;
  const delta = Array.isArray(choices) ? (choices[0] as { delta?: unknown } | undefined)?.delta : undefined;
  if (typeof delta !== "object" || delta === null) return event;
  const { content, tool_calls: deltaCalls } = delta as { content?: unknown; tool_calls?: unknown };
  const copy = { ...record };
  if (typeof content === "string" && content.length > 0) delete copy.response;
  if (Array.isArray(deltaCalls) && deltaCalls.length > 0) delete copy.tool_calls;
  return copy;
}

export function dedupeSseStream(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const fixLine = (line: string) => {
    if (!line.startsWith("data:")) return line;
    const payload = line.slice(5).trim();
    if (!payload.startsWith("{")) return line;
    try {
      return `data: ${JSON.stringify(dropDuplicateDeltas(JSON.parse(payload)))}`;
    } catch {
      return line;
    }
  };
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        if (lines.length > 0) controller.enqueue(encoder.encode(`${lines.map(fixLine).join("\n")}\n`));
      },
      flush(controller) {
        buffer += decoder.decode();
        if (buffer) controller.enqueue(encoder.encode(fixLine(buffer)));
      },
    }),
  );
}

/** Wraps the AI binding so streamed runs pass through {@link dedupeSseStream}. */
export function singleDeltaAi(ai: Ai): Ai {
  return new Proxy(ai, {
    get(target, property, receiver) {
      if (property === "run") {
        return async (...args: Parameters<Ai["run"]>) => {
          const output = await (target.run as (...a: unknown[]) => Promise<unknown>)(...args);
          return output instanceof ReadableStream ? dedupeSseStream(output) : output;
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
