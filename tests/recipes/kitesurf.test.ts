import type { BrowserWorker, SessionlessBrowser } from "@cloudflare/playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kitesurfDriver } from "../../src/worker/recipes/kitesurf";

vi.mock("@cloudflare/playwright", () => ({ launch: vi.fn() }));

class FakeForm {
  requestSubmit = vi.fn();
}

type Target = FakeForm | { closest: (selector: string) => FakeForm | null };

async function openDriver(target: Target) {
  let completeEvaluate!: (error?: Error) => void;
  const response = new Promise<void>((resolve, reject) => {
    completeEvaluate = (error) => (error ? reject(error) : resolve());
  });
  let evaluated!: () => void;
  const evaluation = new Promise<void>((resolve) => {
    evaluated = resolve;
  });
  const page = {
    exposeFunction: async (name: string, callback: () => Promise<boolean>) => {
      vi.stubGlobal(name, callback);
    },
    locator: () => ({
      first: () => ({
        evaluate: async (callback: (element: Target, name: string) => unknown, name: string) => {
          const result = callback(target, name);
          evaluated();
          await response;
          return result;
        },
      }),
    }),
  };
  const browser = { newContext: async () => ({ newPage: async () => page }) };
  const driver = kitesurfDriver({} as BrowserWorker, { browser: browser as unknown as SessionlessBrowser });
  await driver.open({ readOnly: false, origin: "https://shop.example" });
  return { driver, evaluation, completeEvaluate };
}

describe("Kitesurf submit", () => {
  beforeEach(() => {
    vi.stubGlobal("HTMLFormElement", FakeForm);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["form", "descendant"])("defers submission for a %s until evaluate returns", async (selector) => {
    const form = new FakeForm();
    const closest = vi.fn(() => form);
    const { driver, evaluation, completeEvaluate } = await openDriver(
      selector === "form" ? form : { closest },
    );
    const submit = driver.submit(`#${selector}`, 1000);

    await evaluation;
    expect(form.requestSubmit).not.toHaveBeenCalled();
    if (selector === "descendant") expect(closest).toHaveBeenCalledWith("form");

    completeEvaluate();
    await submit;
    expect(form.requestSubmit).toHaveBeenCalledTimes(1);
  });

  it("reports NOT_FOUND when the target has no form", async () => {
    const { driver, evaluation, completeEvaluate } = await openDriver({ closest: () => null });
    const submit = driver.submit("#unrelated", 1000);
    await evaluation;
    completeEvaluate();

    await expect(submit).rejects.toMatchObject({ code: "NOT_FOUND", message: "no form" });
  });

  it("does not submit when evaluation fails after validating the form", async () => {
    const form = new FakeForm();
    const { driver, evaluation, completeEvaluate } = await openDriver(form);
    const submit = driver.submit("#cart", 1000);
    await evaluation;
    completeEvaluate(new Error("evaluation failed"));

    await expect(submit).rejects.toMatchObject({ code: "BROWSER_ERROR" });
    expect(form.requestSubmit).not.toHaveBeenCalled();
  });
});
