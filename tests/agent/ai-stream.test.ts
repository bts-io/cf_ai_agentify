import { describe, expect, it } from "vitest";
import { dedupeSseStream, dropDuplicateDeltas, singleDeltaAi } from "../../src/worker/agents/ai-stream";

const both = { response: "The", choices: [{ index: 0, delta: { content: "The" } }] };

function sse(...events: string[]): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(events.join(""));
  return new ReadableStream({
    start(controller) {
      // Split mid-event to prove lines are rebuilt across chunks.
      controller.enqueue(bytes.slice(0, 17));
      controller.enqueue(bytes.slice(17));
      controller.close();
    },
  });
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  return await new Response(stream).text();
}

describe("dropDuplicateDeltas", () => {
  it("drops the native response copy when the OpenAI delta carries the same token", () => {
    expect(dropDuplicateDeltas(both)).toEqual({ choices: [{ index: 0, delta: { content: "The" } }] });
  });

  it("keeps the native response when there is no delta text", () => {
    const event = { response: "Hi", choices: [{ index: 0, delta: {} }] };
    expect(dropDuplicateDeltas(event)).toEqual(event);
    expect(dropDuplicateDeltas({ response: "Hi" })).toEqual({ response: "Hi" });
  });
});

describe("dedupeSseStream", () => {
  it("keeps one copy of tool arguments when both stream formats supply them", async () => {
    const args = JSON.stringify({ query: "mug" });
    const nativeCall = { name: "search_products", arguments: args };
    const deltaCall = { index: 0, id: "call-1", type: "function", function: nativeCall };
    const choices = [{ index: 0, delta: { tool_calls: [deltaCall] } }];
    const event = { tool_calls: [nativeCall], choices };

    const text = await readAll(dedupeSseStream(sse(`data: ${JSON.stringify(event)}\n\n`)));
    expect(text).toBe(`data: ${JSON.stringify({ choices })}\n\n`);
  });

  it("emits each token once across chunk boundaries and keeps [DONE]", async () => {
    const text = await readAll(dedupeSseStream(sse(`data: ${JSON.stringify(both)}\n\n`, "data: [DONE]\n\n")));
    const events = text
      .split("\n")
      .filter((line) => line.startsWith("data: {"))
      .map((line) => JSON.parse(line.slice(6)));
    expect(events).toEqual([{ choices: [{ index: 0, delta: { content: "The" } }] }]);
    expect(text).toContain("data: [DONE]");
  });
});

describe("singleDeltaAi", () => {
  it("wraps streamed runs and passes other results through", async () => {
    const fake = {
      run: async (_model: string, inputs: { stream?: boolean }) =>
        inputs.stream ? sse(`data: ${JSON.stringify(both)}\n\n`) : { response: "ok" },
    } as unknown as Ai;
    const ai = singleDeltaAi(fake);
    expect(await ai.run("@cf/x" as never, {} as never)).toEqual({ response: "ok" });
    const streamed = (await ai.run(
      "@cf/x" as never,
      { stream: true } as never,
    )) as ReadableStream<Uint8Array>;
    expect(await readAll(streamed)).not.toContain('"response"');
  });
});
