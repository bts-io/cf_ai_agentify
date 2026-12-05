import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  chatMessagesFromUi,
  pendingApproval,
  progressFromAgent,
  SITE_CHAT_OPTIONS,
  siteStatusFromAgent,
  toolsFromAgent,
  toolsFromApi,
} from "../../src/app/lib/agent-view";
import type { ToolView } from "../../src/app/types";
import { initialSiteState, type SiteAgentState } from "../../src/worker/agents/state";
import type { ToolSummary } from "../../src/worker/agents/tools";
import type { ToolDto } from "../../src/worker/api/types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);

function stateWith(progress: Partial<SiteAgentState["progress"]>, site?: Partial<SiteAgentState["site"]>) {
  const base = initialSiteState("shop-example-com");
  return {
    ...base,
    site: { ...base.site, ...site },
    progress: { ...base.progress, ...progress },
  } as SiteAgentState;
}

describe("siteStatusFromAgent", () => {
  it.each([
    ["agentifying", "ready", "running"],
    ["ready", "running", "ready"],
    ["partial", "running", "partial"],
    ["blocked", "running", "blocked"],
    ["failed", "running", "failed"],
    ["new", "ready", "ready"],
    ["new", "running", "running"],
  ] as const)("agent %s with D1 %s gives %s", (agent, fallback, expected) => {
    expect(siteStatusFromAgent(agent, fallback)).toBe(expected);
  });
});

describe("progressFromAgent", () => {
  it.each([
    ["queued", "robots"],
    ["normalise", "robots"],
    ["robots", "robots"],
    ["crawl", "crawl"],
    ["webmcp", "webmcp"],
    ["infer", "infer"],
    ["verify", "verify"],
    ["persist", "done"],
    ["done", "done"],
  ] as const)("stage %s maps to timeline step %s", (stage, step) => {
    expect(progressFromAgent(stateWith({ stage }), "running")).toEqual({ step });
  });

  it("marks the current stage failed when the site fails before progress updates", () => {
    expect(progressFromAgent(stateWith({ stage: "verify" }), "failed")).toEqual({
      step: "verify",
      failed: true,
    });
  });

  it("a failed run marks the last real stage from the log as failed", () => {
    const state = stateWith({
      stage: "failed",
      log: [
        { stage: "robots", message: null, at: 1 },
        { stage: "crawl", message: "skipped", at: 2 },
        { stage: "failed", message: "boom", at: 3 },
      ],
    });
    expect(progressFromAgent(state, "failed")).toEqual({ step: "crawl", failed: true });
  });

  it("a failed run with no log fails at the first step", () => {
    expect(progressFromAgent(stateWith({ stage: "failed", log: [] }), "failed")).toEqual({
      step: "robots",
      failed: true,
    });
  });

  it("a robots blocked site fails at the robots step whatever the stage", () => {
    expect(progressFromAgent(stateWith({ stage: "done" }), "blocked")).toEqual({
      step: "robots",
      failed: true,
    });
  });

  it.each([
    ["running", { step: "robots" }],
    ["ready", { step: "done" }],
    ["partial", { step: "done" }],
    ["failed", { step: "robots", failed: true }],
    ["blocked", { step: "robots", failed: true }],
  ] as const)("without agent state or with an idle agent, D1 status %s gives %j", (status, expected) => {
    expect(progressFromAgent(undefined, status)).toEqual(expected);
    expect(progressFromAgent(stateWith({ stage: "idle" }), status)).toEqual(expected);
  });
});

describe("tools", () => {
  const summary = (over: Partial<ToolSummary>): ToolSummary =>
    ({
      name: "search_products",
      description: "Find products.",
      kind: "read",
      verifyStatus: "passed",
      lastVerifiedAt: NOW - 1000,
      stale: false,
      ...over,
    }) as ToolSummary;

  it("toolsFromAgent keeps order, builds ids and dates", () => {
    expect(
      toolsFromAgent("shop-example-com", [
        summary({}),
        summary({
          name: "add_to_cart",
          kind: "write",
          verifyStatus: "unverified_write",
          lastVerifiedAt: null,
          stale: true,
        }),
      ]),
    ).toEqual<ToolView[]>([
      {
        id: "shop-example-com:search_products",
        name: "search_products",
        description: "Find products.",
        kind: "read",
        verifyStatus: "passed",
        lastVerifiedAt: new Date(NOW - 1000),
        stale: false,
      },
      {
        id: "shop-example-com:add_to_cart",
        name: "add_to_cart",
        description: "Find products.",
        kind: "write",
        verifyStatus: "unverified_write",
        lastVerifiedAt: null,
        stale: true,
      },
    ]);
  });

  it("toolsFromApi converts epoch ms and computes staleness against now (24 h is not stale)", () => {
    const dto = (name: string, lastVerifiedAt: number | null): ToolDto => ({
      id: `shop-example-com:${name}`,
      name,
      description: "d",
      kind: "read",
      source: "inferred",
      verifyStatus: "passed",
      lastVerifiedAt,
    });
    const views = toolsFromApi([dto("a", NOW - DAY), dto("b", NOW - DAY - 1), dto("c", null)], NOW);
    expect(views.map((v) => [v.name, v.stale, v.lastVerifiedAt?.getTime() ?? null])).toEqual([
      ["a", false, NOW - DAY],
      ["b", true, NOW - DAY - 1],
      ["c", true, null],
    ]);
  });

  it("keeps native WebMCP tools fresh in summaries loaded from the API", () => {
    const tool: ToolDto = {
      id: "shop-example-com:native_search",
      name: "native_search",
      description: "Search the shop.",
      kind: "read",
      source: "webmcp",
      verifyStatus: "native",
      lastVerifiedAt: null,
    };
    expect(toolsFromApi([tool], NOW)).toMatchObject([
      { verifyStatus: "native", lastVerifiedAt: null, stale: false },
    ]);
  });
});

describe("pendingApproval", () => {
  const tools: ToolView[] = [
    {
      id: "s:add_to_cart",
      name: "add_to_cart",
      description: "Add a product to the cart.",
      kind: "write",
      verifyStatus: "passed",
      lastVerifiedAt: new Date(NOW - 3 * DAY - 5),
      stale: true,
    },
    {
      id: "s:subscribe",
      name: "subscribe",
      description: "Subscribe to the newsletter.",
      kind: "write",
      verifyStatus: "unverified_write",
      lastVerifiedAt: null,
      stale: true,
    },
    {
      id: "s:fresh_write",
      name: "fresh_write",
      description: "Fresh.",
      kind: "write",
      verifyStatus: "passed",
      lastVerifiedAt: new Date(NOW - 1000),
      stale: false,
    },
  ];

  const msg = (parts: unknown[]): UIMessage => ({ id: "m1", role: "assistant", parts }) as UIMessage;

  it("returns null when nothing waits for approval", () => {
    expect(pendingApproval([msg([{ type: "text", text: "hi" }])], tools, NOW)).toBeNull();
  });

  it("builds the card from the first approval-requested static tool part, keyed by the approval id", () => {
    const messages = [
      msg([
        { type: "text", text: "I can add it." },
        {
          type: "tool-add_to_cart",
          toolCallId: "call-1",
          state: "approval-requested",
          input: { slug: "canvas-tote", qty: 1 },
          approval: { id: "appr-1" },
        },
      ]),
    ];
    expect(pendingApproval(messages, tools, NOW)).toEqual({
      id: "appr-1",
      toolCallId: "call-1",
      toolName: "add_to_cart",
      description: "Add a product to the cart.",
      inputText: '{"slug":"canvas-tote","qty":1}',
      staleNote: "Last checked 3 days ago.",
    });
  });

  it("reads dynamic tool parts and notes untested writes", () => {
    const messages = [
      msg([
        {
          type: "dynamic-tool",
          toolName: "subscribe",
          toolCallId: "call-2",
          state: "approval-requested",
          input: { email: "a@b.example" },
          approval: { id: "appr-2" },
        },
      ]),
    ];
    expect(pendingApproval(messages, tools, NOW)).toMatchObject({
      id: "appr-2",
      toolName: "subscribe",
      staleNote: "This action has not been tested on this site yet.",
    });
  });

  it("gives no note for a freshly checked tool and a fallback description for an unknown tool", () => {
    const fresh = pendingApproval(
      [
        msg([
          {
            type: "tool-fresh_write",
            toolCallId: "c",
            state: "approval-requested",
            input: {},
            approval: { id: "a" },
          },
        ]),
      ],
      tools,
      NOW,
    );
    expect(fresh?.staleNote).toBeNull();
    const unknown = pendingApproval(
      [
        msg([
          {
            type: "tool-mystery",
            toolCallId: "c",
            state: "approval-requested",
            input: {},
            approval: { id: "a" },
          },
        ]),
      ],
      tools,
      NOW,
    );
    expect(unknown?.description).toBe("This tool changes something on the site.");
    expect(unknown?.staleNote).toBe("This action has not been tested on this site yet.");
  });

  it("says 1 day in the singular", () => {
    const one: ToolView[] = [{ ...tools[0], lastVerifiedAt: new Date(NOW - DAY - 1) }];
    const card = pendingApproval(
      [
        msg([
          {
            type: "tool-add_to_cart",
            toolCallId: "c",
            state: "approval-requested",
            input: {},
            approval: { id: "a" },
          },
        ]),
      ],
      one,
      NOW,
    );
    expect(card?.staleNote).toBe("Last checked 1 day ago.");
  });

  it("clips long input to 300 characters", () => {
    const card = pendingApproval(
      [
        msg([
          {
            type: "tool-add_to_cart",
            toolCallId: "c",
            state: "approval-requested",
            input: { note: "x".repeat(1000) },
            approval: { id: "a" },
          },
        ]),
      ],
      tools,
      NOW,
    );
    expect(card?.inputText.length).toBe(300);
    expect(card?.inputText.endsWith("...")).toBe(true);
  });

  it("ignores parts already answered", () => {
    const messages = [
      msg([
        {
          type: "tool-add_to_cart",
          toolCallId: "c",
          state: "approval-responded",
          input: {},
          approval: { id: "a", approved: true },
        },
      ]),
    ];
    expect(pendingApproval(messages, tools, NOW)).toBeNull();
  });
});

describe("chatMessagesFromUi", () => {
  it("keeps user and assistant text, joins text parts, drops empty and system messages", () => {
    const messages = [
      { id: "s", role: "system", parts: [{ type: "text", text: "secret system" }] },
      { id: "u1", role: "user", parts: [{ type: "text", text: "Find mugs" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "step-start" },
          { type: "text", text: "Here are" },
          { type: "tool-search_products", toolCallId: "c", state: "output-available", input: {}, output: {} },
          { type: "text", text: "three mugs." },
        ],
      },
      { id: "a2", role: "assistant", parts: [{ type: "step-start" }] },
    ] as UIMessage[];
    expect(chatMessagesFromUi(messages)).toEqual([
      { id: "u1", role: "user", text: "Find mugs" },
      { id: "a1", role: "assistant", text: "Here are\nthree mugs." },
    ]);
  });
});

describe("SITE_CHAT_OPTIONS", () => {
  const approvalMessage = (state: "approval-requested" | "approval-responded"): UIMessage[] => [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Send the form" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-send_message",
          toolCallId: "call-1",
          state,
          input: { name: "Ana" },
          approval: state === "approval-responded" ? { id: "ap-1", approved: true } : { id: "ap-1" },
        } as UIMessage["parts"][number],
      ],
    },
  ];

  it("continues an approved write with a new request instead of a resumed stream", () => {
    expect(SITE_CHAT_OPTIONS.autoContinueAfterToolResult).toBe(false);
    expect(SITE_CHAT_OPTIONS.sendAutomaticallyWhen({ messages: approvalMessage("approval-responded") })).toBe(
      true,
    );
    expect(SITE_CHAT_OPTIONS.sendAutomaticallyWhen({ messages: approvalMessage("approval-requested") })).toBe(
      false,
    );
  });
});
