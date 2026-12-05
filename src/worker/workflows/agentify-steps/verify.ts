import type { RunErrorCode } from "../../recipes/runner";
import type { CandidateTool, Proposal, RecipeRunner } from "./types";

export async function verifyProposal({
  proposal: { recipe, sampleInput },
  origin,
  demoShopOrigin,
  runner,
}: {
  proposal: Proposal;
  origin: string;
  demoShopOrigin?: string;
  runner: RecipeRunner;
}): Promise<CandidateTool & { errorCode?: RunErrorCode }> {
  const { name, description, kind } = recipe;
  const candidate = { source: "inferred", name, description, kind, recipe } as const;
  const isDemoShop =
    origin === demoShopOrigin &&
    recipe.steps.every((step) => step.action !== "goto" || step.url.startsWith("/demo-shop"));
  if (kind === "write" && !isDemoShop) {
    return { ...candidate, verifyStatus: "unverified_write" };
  }

  const result = await runner(recipe, sampleInput, origin);
  if (!result.ok) return { ...candidate, verifyStatus: "failed", errorCode: result.error.code };
  if (kind === "write") return { ...candidate, verifyStatus: "passed" };

  const hasData = Object.values(result.data).some(
    (value) => value != null && value !== "" && (!Array.isArray(value) || value.length > 0),
  );
  return hasData
    ? { ...candidate, verifyStatus: "passed", sampleInput }
    : { ...candidate, verifyStatus: "failed" };
}
