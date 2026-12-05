import type { WorkflowStepConfig, WorkflowStepContext } from "cloudflare:workers";
import type { tools } from "../../db/schema";
import type { RunResult } from "../../recipes/runner";
import type { Recipe, RecipeKind } from "../../recipes/schema";

export type AgentifyParams = { siteId: string; url: string };
export type AgentifyStepName = "normalise" | "robots" | "crawl" | "webmcp" | "infer" | "verify" | "persist";

export type AgentifyProgress = {
  type: "agentify.progress";
  runId: string;
  siteId: string;
  step: AgentifyStepName;
  index?: number;
  status: "done" | "skipped" | "error";
  message?: string;
  counts?: { pages?: number; proposals?: number; tools?: number; toolsTotal?: number; tokens?: number };
  at: number;
};

export type AgentifySummary = {
  siteId: string;
  runId: string;
  status: "ready" | "partial" | "blocked";
  pages: number;
  skippedPages: number;
  proposals: number;
  invalidProposals: number;
  tools: number;
  passed: number;
  failed: number;
  unverifiedWrites: number;
  native: number;
  tokens: number;
};

export type DomSummary = {
  title: string;
  headings: { level: number; text: string }[];
  forms: {
    selector: string;
    method: string;
    action: string;
    inputs: { selector: string; name: string; type: string; label: string; required: boolean }[];
    buttons: { selector: string; text: string; type: string }[];
  }[];
  buttons: { selector: string; text: string }[];
  links: { href: string; text: string }[];
  /** Short CSS selectors for text on the page, with a sample of what each one reads. */
  content?: { selector: string; text: string }[];
  /** Repeated items (product cards, table rows, nav entries) with field selectors relative to each item. */
  lists?: {
    selector: string;
    count: number;
    fields: { selector: string; attr?: string; sample: string }[];
  }[];
};

export type WebMcpTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  consequential?: boolean;
};

export type CrawledPage = {
  index: number;
  url: string;
  finalUrl: string;
  title: string;
  summary: DomSummary;
  text: string;
  links: string[];
  webmcpTools: WebMcpTool[];
  snapshotKey: string;
};

export type PageCapture = Omit<CrawledPage, "index" | "snapshotKey"> & {
  status: number;
  html: string;
  screenshot?: Uint8Array;
};

export type Proposal = { recipe: Recipe; sampleInput: Record<string, unknown> };
export type VerifyStatus = "passed" | "failed" | "unverified_write" | "native";
export type ToolSource = "inferred" | "webmcp";

export type CandidateTool = {
  name: string;
  description: string;
  kind: RecipeKind;
  verifyStatus: VerifyStatus;
} & (
  | { source: "inferred"; recipe: Recipe; sampleInput?: Proposal["sampleInput"] }
  | {
      source: "webmcp";
      recipe: { source: "webmcp"; pageUrl: string; toolName: string };
      inputSchema: WebMcpTool["inputSchema"];
    }
);

export type ToolRow = typeof tools.$inferInsert & { source: ToolSource; verifyStatus: VerifyStatus };

type Site = { id: string; url: string; origin: string };
export type ToolStore = {
  markRunning(site: Site): Promise<void>;
  replaceSiteTools(site: Site, status: AgentifySummary["status"], rows: ToolRow[]): Promise<void>;
};

export type PageCrawler = { capture(url: string): Promise<PageCapture> };
export type RecipeRunner = (
  recipe: Recipe,
  input: Proposal["sampleInput"],
  origin: string,
) => Promise<RunResult>;
export type AiClient = {
  run(model: string, inputs: Record<string, unknown>, options: { gateway: { id: string } }): Promise<unknown>;
};
export type StepRunner = {
  do<T>(
    name: string,
    config: WorkflowStepConfig,
    cb: (context?: Pick<WorkflowStepContext, "attempt">) => Promise<T>,
  ): Promise<T>;
};

export type AgentifyDeps = {
  step: StepRunner;
  fetch: typeof fetch;
  crawler: PageCrawler;
  ai: AiClient;
  runner: RecipeRunner;
  snapshots: Pick<R2Bucket, "put">;
  store: ToolStore;
  progress(event: AgentifyProgress): Promise<void>;
  notifyToolsChanged(siteId: string): Promise<void>;
  now(): number;
  config: { gatewayId: string; demoShopOrigin?: string };
};
