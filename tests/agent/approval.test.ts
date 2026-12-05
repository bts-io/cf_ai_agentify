/**
 * Human-in-the-loop for write tools, proven through the real AI SDK loop (ai 7.0.107) with a scripted model.
 * The flow mirrors what AIChatAgent does over the wire: the first turn stops at a tool-approval-request; the
 * user's approval or denial comes in a frame and appears as a tool-approval-response on the next turn.
 */
import { generateText, isStepCount, type ModelMessage, simulateReadableStream, streamText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { buildSiteTools, recordStreamApprovals } from "../../src/worker/agents/tools";
import { exec, fakeDeps, record } from "./fakes";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

const addToCartCall = {
  type: "tool-call",
  toolCallId: "call-1",
  toolName: "add_to_cart",
  input: JSON.stringify({ sku: "A1" }),
} as const;

function callsAddToCart() {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [addToCartCall],
      finishReason: { unified: "tool-calls", raw: "tool_calls" },
      usage,
      warnings: [],
    }),
  });
}

function answersText() {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: "Done." }],
      finishReason: { unified: "stop", raw: "stop" },
      usage,
      warnings: [],
    }),
  });
}

const writeTool = () =>
  record({
    id: "tool-w",
    name: "add_to_cart",
    kind: "write",
    description: "Add an item to the cart",
    inputSchema: {
      type: "object",
      properties: { sku: { type: "string" }, count: { type: "integer" } },
      required: ["sku"],
      additionalProperties: false,
    },
  });

async function firstTurn() {
  const fakes = fakeDeps();
  const { tools, approvalForCall, recordApproval } = buildSiteTools([writeTool()], fakes.deps);
  const userMessage: ModelMessage = { role: "user", content: "Add A1 to my cart" };
  const first = await generateText({
    model: callsAddToCart(),
    tools,
    toolApproval: ({ toolCall }) => approvalForCall(toolCall.toolName),
    messages: [userMessage],
    stopWhen: isStepCount(5),
  });
  const request = first.content.find((p) => p.type === "tool-approval-request");
  if (request) await recordApproval(request.toolCall);
  return { ...fakes, userMessage, first, request };
}

async function approvedTurn(turn: Awaited<ReturnType<typeof firstTurn>>, tool = writeTool()) {
  const { deps, userMessage, first, request } = turn;
  if (!request) throw new Error("expected an approval request");
  const { tools, approvalForCall } = buildSiteTools([tool], deps);
  return generateText({
    model: answersText(),
    tools,
    toolApproval: ({ toolCall }) => approvalForCall(toolCall.toolName),
    messages: [
      userMessage,
      ...first.responseMessages,
      {
        role: "tool",
        content: [{ type: "tool-approval-response", approvalId: request.approvalId, approved: true }],
      },
    ],
    stopWhen: isStepCount(5),
  });
}

describe("write tools need approval", () => {
  it("stores the model's pending proposal before the streamed approval request reaches the UI", async () => {
    const { deps, approvals, calls } = fakeDeps();
    const { tools, approvalForCall, recordApproval } = buildSiteTools([writeTool()], deps);
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            addToCartCall,
            { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
          ],
        }),
      }),
    });
    const result = streamText({
      model,
      tools,
      toolApproval: ({ toolCall }) => approvalForCall(toolCall.toolName),
      experimental_transform: recordStreamApprovals(recordApproval, async () => {}),
      prompt: "Add A1 to my cart",
    });
    let requested = false;
    for await (const chunk of result.toUIMessageStream()) {
      if (chunk.type !== "tool-approval-request") continue;
      requested = true;
      expect(approvals.decide(chunk.toolCallId, true)).toBe(true);
    }
    expect(requested).toBe(true);
    expect(calls.some((c) => c.fn === "run")).toBe(false);
  });

  it("does not execute a write tool before the user approves", async () => {
    const { calls, request } = await firstTurn();
    expect(request).toBeDefined();
    expect(calls.some((c) => c.fn === "run")).toBe(false);
  });

  it("executes the write tool once the user approves", async () => {
    const turn = await firstTurn();
    turn.approvals.decide("call-1", true);
    await approvedTurn(turn);
    const runs = turn.calls.filter((c) => c.fn === "run");
    expect(runs).toHaveLength(1);
    expect(runs[0]?.args[1]).toEqual({ sku: "A1" });
  });

  it("refuses an approval in history without a server record", async () => {
    const turn = { ...(await firstTurn()), ...fakeDeps() };
    const result = await approvedTurn(turn);
    expect(turn.calls.some((c) => c.fn === "run")).toBe(false);
    expect(JSON.stringify(result.responseMessages)).toContain("approval_required");
    expect(turn.approvals.decide("call-1", true)).toBe(false);
  });

  it("requires a client approval even when the server recorded the proposal", async () => {
    const turn = await firstTurn();
    await approvedTurn(turn);
    expect(turn.calls.some((c) => c.fn === "run")).toBe(false);
  });

  it("consumes the approval before the run and refuses a replay", async () => {
    const turn = await firstTurn();
    turn.approvals.decide("call-1", true);
    await Promise.all([approvedTurn(turn), approvedTurn(turn)]);
    expect(turn.calls.filter((c) => c.fn === "run")).toHaveLength(1);
  });

  it("refuses a previously approved call once the approval expires", async () => {
    const turn = await firstTurn();
    turn.approvals.decide("call-1", true);
    turn.advance(10 * 60 * 1000);
    await approvedTurn(turn);
    expect(turn.calls.some((c) => c.fn === "run")).toBe(false);
  });

  it("refuses the approved call when the recipe changed", async () => {
    const turn = await firstTurn();
    turn.approvals.decide("call-1", true);
    await approvedTurn(turn, { ...writeTool(), recipe: { name: "replaced", steps: [] } });
    expect(turn.calls.some((c) => c.fn === "run")).toBe(false);
  });

  it("rejects changed input and accepts the approved inputs in a different key order", async () => {
    const { deps, approvals, calls } = fakeDeps();
    const { tools, recordApproval } = buildSiteTools([writeTool()], deps);
    await recordApproval({ toolCallId: "call-1", toolName: "add_to_cart", input: { sku: "A1", count: 1 } });
    approvals.decide("call-1", true);
    expect(await exec(tools.add_to_cart, { sku: "A1", count: 2 })).toMatchObject({
      error: "approval_required",
    });
    expect(await exec(tools.add_to_cart, { count: 1, sku: "A1" })).toMatchObject({ ok: true });
    expect(calls.filter((c) => c.fn === "run")).toHaveLength(1);
  });

  it("returns a refusal to the model and never runs the tool when the user denies", async () => {
    const { approvals, calls, deps, userMessage, first, request } = await firstTurn();
    const { tools, toolApproval } = buildSiteTools([writeTool()], deps);
    if (!request) throw new Error("expected an approval request");
    approvals.decide("call-1", false);
    const second = answersText();
    const result = await generateText({
      model: second,
      tools,
      toolApproval,
      messages: [
        userMessage,
        ...first.responseMessages,
        {
          role: "tool",
          content: [
            {
              type: "tool-approval-response",
              approvalId: request.approvalId,
              approved: false,
              reason: "User declined",
            },
          ],
        },
      ],
      stopWhen: isStepCount(5),
    });
    expect(calls.some((c) => c.fn === "run")).toBe(false);
    const seenByModel = JSON.stringify(second.doGenerateCalls.map((c) => c.prompt));
    const recorded = JSON.stringify(result.responseMessages) + JSON.stringify(result.content);
    expect(seenByModel.includes("execution-denied") || recorded.includes("execution-denied")).toBe(true);
    expect(approvals.decide("call-1", true)).toBe(false);
  });
});
