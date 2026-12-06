import { CheckIcon, ExclamationTriangleIcon, NoSymbolIcon } from "@heroicons/react/16/solid";
import type { SiteAgentState } from "../../worker/agents/state";
import { type CrawlProgress, crawlSteps, type SiteStatus } from "../types";

const labels: Record<CrawlProgress["step"], string> = {
  robots: "Robots and sitemap",
  crawl: "Crawl pages",
  webmcp: "Check WebMCP",
  infer: "Infer tools",
  verify: "Test tools",
  done: "Done",
};

const runningCopy = {
  title: "Agentifying this site",
  body: "This takes a minute or two. Tools show up on this page as they pass their tests.",
};

const copy: Partial<Record<SiteStatus, { title: string; body: string }>> = {
  running: runningCopy,
  failed: {
    title: "The crawl stopped",
    body: "Agentify could not finish this site. Any tools that passed before it stopped are still listed.",
  },
  blocked: {
    title: "This site does not allow crawling",
    body: "Its robots.txt does not allow Agentify to crawl it, so no tools could be made.",
  },
};

type StepState = "complete" | "current" | "upcoming" | "failed";

function stepStatus(index: number, current: number, progress: CrawlProgress): StepState {
  if (index < current) return "complete";
  if (index > current) return "upcoming";
  if (progress.failed) return "failed";
  return progress.step === "done" ? "complete" : "current";
}

/** Live counters for the step in progress, when the run reports them. */
function stepDetail(step: CrawlProgress["step"], live: SiteAgentState["progress"] | undefined) {
  if (!live) return null;
  if (step === "crawl" && live.pagesTotal) return `${live.pagesDone} of ${live.pagesTotal} pages`;
  if (step === "infer" && live.toolsTotal) return `${live.toolsTotal} found`;
  if (step === "verify" && live.toolsTotal) {
    return `${live.toolsTested} of ${live.toolsTotal} tested, ${live.toolsPassed} passed`;
  }
  return null;
}

const stateText: Record<StepState, string> = {
  complete: "Done",
  current: "Working",
  upcoming: "Waiting",
  failed: "Stopped",
};

/**
 * Where a crawl is up to. Shown while a crawl runs, or when it failed or was blocked; a finished site
 * does not need it.
 */
export function CrawlTimeline({
  progress,
  status,
  live,
}: {
  progress: CrawlProgress;
  status: SiteStatus;
  /** The run's live counters. */
  live?: SiteAgentState["progress"];
}) {
  const steps = crawlSteps.filter((step) => step !== "done");
  const current = crawlSteps.indexOf(progress.step);
  const position = Math.min(current, steps.length - 1);
  const running = status === "running";
  const detail = running ? stepDetail(progress.step, live) : null;
  const { title, body } = copy[status] ?? runningCopy;
  const announcement = progress.failed
    ? `Crawl stopped at ${labels[progress.step]}.`
    : `Crawl: ${labels[progress.step]}${detail ? `, ${detail}` : ""}.`;

  const Icon = status === "blocked" ? NoSymbolIcon : ExclamationTriangleIcon;

  return (
    <section
      aria-labelledby="crawl-heading"
      className={`panel px-5 py-5 sm:px-6 ${running ? "" : "shadow-[inset_0_0_0_1px_oklch(0.81_0.1_20/0.25)]"}`}
    >
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden="true"
          className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg ${running ? "bg-phosphor-300/10" : "bg-rose-400/10 text-rose-200"}`}
        >
          {running ? (
            <span className="size-4 animate-spin-slow rounded-full border-2 border-phosphor-300/25 border-t-phosphor-300" />
          ) : (
            <Icon className="size-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="crawl-heading" className="text-base font-semibold text-ink-50">
              {title}
            </h2>
            <p className="font-mono text-xs text-ink-400 tabular-nums">
              Step {position + 1} of {steps.length}
              <span className="sm:hidden">: {labels[steps[position]]}</span>
            </p>
          </div>
          <p className="mt-1 text-sm/6 text-ink-300">{body}</p>
        </div>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {/* biome-ignore lint/a11y/noRedundantRoles: Preserve list semantics in Safari when list markers are hidden. */}
      <ol role="list" className="mt-5 grid grid-cols-5 gap-2">
        {steps.map((step, index) => {
          const state = stepStatus(index, current, progress);
          return (
            <li key={step} aria-current={state === "current" ? "step" : undefined} className="min-w-0">
              <span aria-hidden="true" className="relative block h-1 overflow-hidden rounded-full bg-white/8">
                {state === "complete" && <span className="absolute inset-0 bg-phosphor-300" />}
                {state === "failed" && <span className="absolute inset-0 bg-rose-400" />}
                {state === "current" && (
                  <>
                    <span className="absolute inset-0 bg-phosphor-300/25" />
                    <span className="absolute inset-0 animate-shimmer bg-[linear-gradient(90deg,transparent,var(--color-phosphor-300),transparent)] bg-size-[200%_100%]" />
                  </>
                )}
              </span>
              <div className="mt-2.5 hidden sm:block">
                <p
                  className={`flex items-center gap-1.5 text-xs font-medium ${state === "upcoming" ? "text-ink-500" : state === "failed" ? "text-rose-200" : "text-ink-100"}`}
                >
                  {state === "complete" && (
                    <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-phosphor-300" />
                  )}
                  <span className="truncate">{labels[step]}</span>
                </p>
                <p className="sr-only">{stateText[state]}</p>
                {state === "current" && detail && (
                  <p className="mt-0.5 font-mono text-[11px] text-phosphor-200 tabular-nums">{detail}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {detail && (
        <p className="mt-3 font-mono text-[11px] text-phosphor-200 tabular-nums sm:hidden">{detail}</p>
      )}
    </section>
  );
}
