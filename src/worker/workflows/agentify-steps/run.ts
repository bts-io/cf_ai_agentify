import { NonRetryableError } from "cloudflare:workflows";
import { CAPS, MODEL, STEP_CONFIG } from "./config";
import { foldAndGeneralise } from "./fold";
import {
  buildInferenceMessages,
  dedupeProposals,
  pageTemplate,
  parseProposals,
  returnsOnlyLinks,
} from "./infer";
import { selectPages } from "./pages";
import { buildToolRows } from "./persist";
import { fetchRobotsAndSitemap, isAllowed, type RobotsRules } from "./robots";
import { snapshotKeys, toCrawledPage } from "./snapshot";
import type {
  AgentifyDeps,
  AgentifyParams,
  AgentifyProgress,
  AgentifySummary,
  CandidateTool,
  CrawledPage,
  Proposal,
  ToolStore,
} from "./types";
import { normaliseSiteUrl, siteIdForOrigin, UrlRejectedError } from "./url";
import { verifyProposal } from "./verify";
import { collectWebMcpTools } from "./webmcp";

type Site = Parameters<ToolStore["markRunning"]>[0];
type Discovery = { rules: RobotsRules; sitemapUrls: string[] };
type Progress = (
  event: Pick<AgentifyProgress, "step" | "status" | "index" | "message" | "counts">,
) => Promise<void>;
type CapturedPage = {
  page: CrawledPage;
  redirect?: { site: Site; discovery: Discovery };
};
type CrawlResult = CapturedPage | { blocked: Site } | { skipped: true };

const DISALLOW_ALL: Discovery = { rules: { allow: [], disallow: ["/"], sitemaps: [] }, sitemapUrls: [] };

function allowsUrl(rules: RobotsRules, href: string): boolean {
  const url = new URL(href);
  return isAllowed(rules, url.pathname + url.search);
}

function tokenUsage(raw: unknown): number {
  if (!raw || typeof raw !== "object" || !("usage" in raw)) return 0;
  const usage = raw.usage;
  if (!usage || typeof usage !== "object" || !("total_tokens" in usage)) return 0;
  const tokens = usage.total_tokens;
  return typeof tokens === "number" && Number.isFinite(tokens) && tokens > 0 ? tokens : 0;
}

async function crawlPage(
  deps: AgentifyDeps,
  {
    site,
    runId,
    discovery,
    deadline,
    emit,
    pagesDone,
  }: {
    site: Site;
    runId: string;
    discovery: Discovery;
    deadline: number;
    emit: Progress;
    pagesDone: number;
  },
  index: number,
  url: string,
): Promise<CrawlResult> {
  async function skip(message: string) {
    await emit({ step: "crawl", index, status: "skipped", message });
    return { skipped: true } as const;
  }

  try {
    return await deps.step.do(`crawl:${index}`, STEP_CONFIG.crawl, async (context) => {
      if (deps.now() >= deadline) return skip("deadline");
      const capture = await deps.crawler.capture(url);
      let final: ReturnType<typeof normaliseSiteUrl>;
      try {
        final = normaliseSiteUrl(capture.finalUrl);
      } catch (error) {
        if (!(error instanceof UrlRejectedError)) throw error;
        return skip("redirect_guard");
      }

      let redirect: { site: Site; discovery: Discovery } | undefined;
      if (final.origin !== site.origin) {
        if (index !== 0) return skip("redirect_guard");
        const redirectedSite = { id: site.id, ...final };
        const redirectedDiscovery = await fetchRobotsAndSitemap(deps.fetch, final.origin).catch((error) => {
          if (context && context.attempt <= STEP_CONFIG.crawl.retries.limit) throw error;
          return DISALLOW_ALL;
        });
        await deps.store.markRunning(redirectedSite);
        redirect = { site: redirectedSite, discovery: redirectedDiscovery };
      }
      if (!allowsUrl((redirect?.discovery ?? discovery).rules, final.url)) {
        if (index !== 0) return skip("robots_disallowed");
        await emit({ step: "crawl", index, status: "skipped", message: "robots_disallowed" });
        return { blocked: redirect?.site ?? site };
      }
      if (capture.status >= 400) throw new Error("page_http_error");

      const keys = snapshotKeys(site.id, runId, index);
      const page = toCrawledPage({ ...capture, finalUrl: final.url }, index, keys.html);
      const html = new TextEncoder().encode(capture.html).subarray(0, 1024 * 1024);
      await deps.snapshots.put(keys.html, new TextDecoder().decode(html, { stream: true }), {
        httpMetadata: { contentType: "text/html; charset=utf-8" },
      });
      await deps.snapshots.put(keys.json, JSON.stringify(page.summary), {
        httpMetadata: { contentType: "application/json" },
      });
      if (capture.screenshot) {
        await deps.snapshots.put(keys.png, capture.screenshot, {
          httpMetadata: { contentType: "image/png" },
        });
      }

      await emit({ step: "crawl", index, status: "done", counts: { pages: pagesDone + 1 } });
      return { page, ...(redirect && { redirect }) };
    });
  } catch {
    return skip("crawl_failed");
  }
}

async function persist(
  deps: AgentifyDeps,
  site: Site,
  summary: AgentifySummary,
  kept: CandidateTool[],
  emit: Progress,
): Promise<AgentifySummary> {
  await deps.step.do("persist", STEP_CONFIG.persist, async () => {
    await deps.store.replaceSiteTools(site, summary.status, buildToolRows(site.id, kept, deps.now()));
    await emit({
      step: "persist",
      status: "done",
      counts: { pages: summary.pages, tools: summary.tools, tokens: summary.tokens },
    });
  });
  try {
    await deps.notifyToolsChanged(site.id);
  } catch {
    console.warn("Agentify could not notify the site MCP server");
  }
  return summary;
}

export async function runAgentify(
  deps: AgentifyDeps,
  params: AgentifyParams,
  { runId, startedAt }: { runId: string; startedAt: number },
): Promise<AgentifySummary> {
  const summary: AgentifySummary = {
    siteId: params.siteId,
    runId,
    status: "ready",
    pages: 0,
    skippedPages: 0,
    proposals: 0,
    invalidProposals: 0,
    tools: 0,
    passed: 0,
    failed: 0,
    unverifiedWrites: 0,
    native: 0,
    tokens: 0,
  };

  const emit: Progress = async (event) => {
    try {
      await deps.progress({
        type: "agentify.progress",
        runId,
        siteId: params.siteId,
        ...event,
        at: deps.now(),
      });
    } catch {
      console.warn("Agentify could not report progress", event.step);
    }
  };

  const normalised = await deps.step.do("normalise", STEP_CONFIG.normalise, async () => {
    let target: ReturnType<typeof normaliseSiteUrl>;
    try {
      target = normaliseSiteUrl(params.url);
      if (params.siteId !== siteIdForOrigin(target.origin)) throw new UrlRejectedError("site_mismatch");
    } catch (error) {
      if (!(error instanceof UrlRejectedError)) throw error;
      await emit({ step: "normalise", status: "error", message: error.reason });
      throw new NonRetryableError(error.reason);
    }
    const site = { ...target, id: params.siteId };
    await deps.store.markRunning(site);
    await emit({ step: "normalise", status: "done" });
    return { site, deadline: startedAt + CAPS.wallMs };
  });
  let { site } = normalised;
  const { deadline } = normalised;
  const originalUrl = site.url;
  let discovery: Discovery;
  try {
    discovery = await deps.step.do("robots", STEP_CONFIG.robots, async () => {
      const result = await fetchRobotsAndSitemap(deps.fetch, normalised.site.origin);
      if (allowsUrl(result.rules, originalUrl)) {
        await emit({ step: "robots", status: "done" });
      } else {
        await emit({ step: "robots", status: "error", message: "robots_disallowed" });
      }
      return result;
    });
  } catch {
    discovery = DISALLOW_ALL;
    await emit({ step: "robots", status: "error", message: "robots_unavailable" });
  }
  if (!allowsUrl(discovery.rules, originalUrl)) {
    summary.status = "blocked";
    return persist(deps, site, summary, [], emit);
  }

  const pages: CapturedPage[] = [];
  const homeResult = await crawlPage(
    deps,
    { site, runId, discovery, deadline, emit, pagesDone: 0 },
    0,
    originalUrl,
  );
  if ("blocked" in homeResult) {
    site = homeResult.blocked;
    summary.status = "blocked";
    summary.skippedPages++;
    return persist(deps, site, summary, [], emit);
  }
  const home = "page" in homeResult ? homeResult : undefined;
  if (home?.redirect) {
    site = home.redirect.site;
    discovery = home.redirect.discovery;
  }
  if (home) pages.push(home);
  else summary.skippedPages++;

  const selection = {
    origin: site.origin,
    home: home?.page.finalUrl ?? originalUrl,
    sitemapUrls: discovery.sitemapUrls,
    linkUrls: home?.page.links ?? [],
    rules: discovery.rules,
  };
  const [normalisedHome] = selectPages({ ...selection, sitemapUrls: [], linkUrls: [], cap: 1 });
  const [normalisedOriginal] =
    selection.home === originalUrl
      ? [normalisedHome]
      : selectPages({ ...selection, home: originalUrl, sitemapUrls: [], linkUrls: [], cap: 1 });
  const extraAlias = normalisedOriginal && normalisedOriginal !== normalisedHome ? 1 : 0;
  const next = selectPages({ ...selection, cap: CAPS.pages + extraAlias })
    .filter((url) => url !== normalisedHome && url !== normalisedOriginal)
    .slice(0, CAPS.pages - 1);
  for (const [offset, url] of next.entries()) {
    const result = await crawlPage(
      deps,
      { site, runId, discovery, deadline, emit, pagesDone: pages.length },
      offset + 1,
      url,
    );
    if ("page" in result) pages.push(result);
    else summary.skippedPages++;
  }
  summary.pages = pages.length;
  if (summary.skippedPages > 0) summary.status = "partial";

  const native = await deps.step.do("webmcp", STEP_CONFIG.webmcp, async () => {
    const tools = collectWebMcpTools(pages.map(({ page }) => page));
    await emit({ step: "webmcp", status: "done", counts: { tools: tools.length } });
    return tools;
  });

  const proposals: Proposal[] = [];
  // Infer on every page, native tools included: a page can declare some tools and still offer forms.
  // Pages built from the same template (category pages, product pages) yield the same recipes, so the
  // model sees one of each. This keeps sites with many similar pages under the token cap.
  const templates = new Set<string>();
  for (const { page } of pages) {
    const { index } = page;
    const template = pageTemplate(page);
    if (templates.has(template)) {
      await emit({ step: "infer", index, status: "skipped", message: "same_template" });
      continue;
    }
    templates.add(template);
    try {
      const result = await deps.step.do(`infer:${index}`, STEP_CONFIG.infer, async () => {
        const message =
          deps.now() >= deadline ? "deadline" : summary.tokens >= CAPS.totalTokens ? "token_cap" : undefined;
        if (message) {
          await emit({ step: "infer", index, status: "skipped", message });
          return { skipped: true } as const;
        }
        // No JSON schema mode: with it Llama 3.3 answers every page with an empty recipe list.
        const raw: unknown = await deps.ai.run(
          MODEL,
          { messages: buildInferenceMessages(page), max_tokens: 2048, temperature: 0.2 },
          { gateway: { id: deps.config.gatewayId } },
        );
        const parsed = parseProposals(raw, page.finalUrl);
        const tokens = tokenUsage(raw);
        await emit({
          step: "infer",
          index,
          status: "done",
          counts: { proposals: parsed.proposals.length, tokens },
        });
        return { ...parsed, tokens };
      });
      if ("skipped" in result) {
        summary.status = "partial";
      } else {
        proposals.push(...result.proposals);
        summary.invalidProposals += result.invalid;
        summary.tokens += result.tokens;
      }
    } catch {
      summary.status = "partial";
      await emit({ step: "infer", index, status: "skipped", message: "infer_failed" });
    }
  }
  summary.proposals = proposals.length;

  // Fold before the name check: a fixed instance on another page often reuses a name (get_book_list on a
  // category page) and must first become the general tool that takes that part of the address.
  const kept = dedupeProposals(
    foldAndGeneralise(
      proposals.filter(({ recipe }) => !returnsOnlyLinks(recipe)),
      pages.map(({ page }) => page),
      native,
    ),
    native.map(({ name }) => name),
  ).slice(0, CAPS.totalRecipes);
  const candidates = [...native];
  const { origin } = site;
  for (const [index, proposal] of kept.entries()) {
    const candidate = await deps.step.do(`verify:${proposal.recipe.name}`, STEP_CONFIG.verify, async () => {
      const toolsTotal = kept.length;
      if (deps.now() >= deadline) {
        await emit({
          step: "verify",
          index,
          status: "skipped",
          message: "deadline",
          counts: { toolsTotal },
        });
        return null;
      }
      const result = await verifyProposal({
        proposal,
        origin,
        demoShopOrigin: deps.config.demoShopOrigin,
        runner: deps.runner,
      });
      await emit({
        step: "verify",
        index,
        status: "done",
        message: result.errorCode,
        counts: { tools: index + 1, toolsTotal },
      });
      return result;
    });
    if (!candidate) {
      summary.status = "partial";
      continue;
    }
    if (candidate.verifyStatus === "failed") {
      summary.failed++;
      continue;
    }
    if (candidate.verifyStatus === "passed") summary.passed++;
    if (candidate.verifyStatus === "unverified_write") summary.unverifiedWrites++;
    candidates.push(candidate);
  }
  summary.native = native.length;
  summary.tools = candidates.length;
  return persist(deps, site, summary, candidates, emit);
}
