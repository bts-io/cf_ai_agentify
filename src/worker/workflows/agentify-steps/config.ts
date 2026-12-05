import type { WorkflowStepConfig } from "cloudflare:workers";
import type { AgentifyStepName } from "./types";

export const USER_AGENT = "AgentifyBot/1.0 (+https://agentify.h1n054ur.dev)";
export const CAPS = {
  pages: 10,
  recipesPerPage: 5,
  totalRecipes: 40,
  totalTokens: 60_000,
  wallMs: 10 * 60_000,
  textChars: 12_000,
};
export const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const STEP_CONFIG = {
  normalise: { retries: { limit: 0, delay: 0 }, timeout: "10 seconds" },
  robots: { retries: { limit: 2, delay: "2 seconds", backoff: "exponential" }, timeout: "30 seconds" },
  crawl: { retries: { limit: 2, delay: "5 seconds", backoff: "exponential" }, timeout: "60 seconds" },
  webmcp: { retries: { limit: 0, delay: 0 }, timeout: "10 seconds" },
  infer: { retries: { limit: 2, delay: "10 seconds", backoff: "exponential" }, timeout: "2 minutes" },
  verify: { retries: { limit: 1, delay: "5 seconds", backoff: "constant" }, timeout: "60 seconds" },
  persist: { retries: { limit: 3, delay: "2 seconds", backoff: "exponential" }, timeout: "30 seconds" },
} satisfies Record<AgentifyStepName, WorkflowStepConfig>;
