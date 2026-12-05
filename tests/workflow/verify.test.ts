import { describe, expect, it } from "vitest";
import { RecipeSchema } from "../../src/worker/recipes/schema";
import { verifyProposal } from "../../src/worker/workflows/agentify-steps/verify";
import { fakeRunner } from "./fakes";
import { contactRecipe, DEMO_ORIGIN, ORIGIN, readTitleRecipe } from "./fixtures";

const read = { recipe: RecipeSchema.parse(readTitleRecipe), sampleInput: {} };
const write = {
  recipe: RecipeSchema.parse(contactRecipe),
  sampleInput: { email: "a@b.example", message: "hi" },
};
const demoWrite = {
  recipe: RecipeSchema.parse({
    ...contactRecipe,
    steps: contactRecipe.steps.map((s) => (s.action === "goto" ? { ...s, url: "/demo-shop/contact" } : s)),
  }),
  sampleInput: write.sampleInput,
};

describe("verifyProposal", () => {
  it("never executes a write recipe on a third-party origin", async () => {
    const { runner, calls } = fakeRunner();
    const r = await verifyProposal({ proposal: write, origin: ORIGIN, demoShopOrigin: DEMO_ORIGIN, runner });
    expect(r.verifyStatus).toBe("unverified_write");
    expect(calls).toEqual([]);
  });

  it("never executes a write recipe when no demo shop is configured", async () => {
    const { runner, calls } = fakeRunner();
    const r = await verifyProposal({ proposal: write, origin: ORIGIN, demoShopOrigin: undefined, runner });
    expect(r.verifyStatus).toBe("unverified_write");
    expect(calls).toEqual([]);
  });

  it("executes a write recipe on our own demo shop origin", async () => {
    const { runner, calls } = fakeRunner(() => ({ ok: true, data: {}, steps: [] }));
    const r = await verifyProposal({
      proposal: demoWrite,
      origin: DEMO_ORIGIN,
      demoShopOrigin: DEMO_ORIGIN,
      runner,
    });
    expect(r.verifyStatus).toBe("passed");
    expect(calls).toEqual([
      { name: "send_contact_message", input: demoWrite.sampleInput, origin: DEMO_ORIGIN },
    ]);
  });

  it("passes a read recipe that returns data", async () => {
    const { runner, calls } = fakeRunner(() => ({ ok: true, data: { title: "Shop" }, steps: [] }));
    const r = await verifyProposal({ proposal: read, origin: ORIGIN, demoShopOrigin: DEMO_ORIGIN, runner });
    expect(r.verifyStatus).toBe("passed");
    expect(calls).toHaveLength(1);
    expect(calls[0].origin).toBe(ORIGIN);
  });

  it.each([
    ["all values empty", { ok: true, data: { title: "", items: [], other: null }, steps: [] }],
    ["runner error", { ok: false, error: { code: "ELEMENT_NOT_FOUND", step: 1 }, steps: [] }],
  ])("fails a read recipe with %s", async (_label, result) => {
    const { runner } = fakeRunner(() => result);
    const r = await verifyProposal({ proposal: read, origin: ORIGIN, demoShopOrigin: DEMO_ORIGIN, runner });
    expect(r.verifyStatus).toBe("failed");
  });

  it("keeps the runner error code on failure", async () => {
    const { runner } = fakeRunner(() => ({
      ok: false,
      error: { code: "NAVIGATION_BLOCKED", step: 0 },
      steps: [],
    }));
    const r = await verifyProposal({ proposal: read, origin: ORIGIN, demoShopOrigin: DEMO_ORIGIN, runner });
    expect(r).toMatchObject({ verifyStatus: "failed", errorCode: "NAVIGATION_BLOCKED" });
  });
});
