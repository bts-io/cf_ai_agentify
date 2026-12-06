import { ArrowUpRightIcon, ChevronLeftIcon } from "@heroicons/react/20/solid";
import { Link } from "@tanstack/react-router";
import { SiteStatus } from "./badge";
import { SiteTile } from "./site-tile";

export interface ToolStats {
  total: number;
  read: number;
  write: number;
  passed: number;
}

/** What a finished status means. Running, failed and blocked sites are explained by the crawl card. */
const summaries: Record<string, string> = {
  ready: "Crawled and tested. Chat with it below, or connect it to your own agent over MCP.",
  partial: "Finished, but some pages or tools could not be processed. The tools below are the ones it found.",
};

export function SiteHeading({
  name,
  origin,
  status,
  stats,
}: {
  name: string;
  origin: string;
  status: string;
  stats: ToolStats;
}) {
  const items = [
    { label: "Tools", value: stats.total },
    { label: "Read", value: stats.read, tone: "text-cyan-200" },
    { label: "Write", value: stats.write, tone: "text-amber-200" },
    { label: "Passed", value: stats.passed, tone: "text-phosphor-300" },
  ];
  const summary = summaries[status];

  return (
    <header className="relative isolate overflow-x-clip border-b border-white/6">
      <div
        aria-hidden="true"
        className="absolute -top-52 left-0 -z-10 h-96 w-[48rem] bg-[radial-gradient(closest-side,oklch(0.89_0.18_134/0.09),transparent)]"
      />
      <div className="mx-auto max-w-6xl px-4 pt-2 pb-7 sm:px-6 sm:pt-4 sm:pb-9 lg:px-8">
        <nav aria-label="Breadcrumb">
          <Link
            to="/"
            className="group inline-flex items-center gap-1 rounded-sm font-mono text-xs tracking-wider text-ink-400 uppercase hover:text-phosphor-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-phosphor-300"
          >
            <ChevronLeftIcon
              aria-hidden="true"
              className="size-4 transition-transform group-hover:-translate-x-0.5"
            />
            All sites
          </Link>
        </nav>
        <div className="mt-5 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <SiteTile name={name} origin={origin} size="lg" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h1 className="min-w-0 font-display text-2xl/tight font-medium tracking-tight wrap-anywhere text-ink-50 sm:text-3xl/tight">
                  {name}
                </h1>
                <span role="status">
                  <SiteStatus status={status} />
                </span>
              </div>
              <a
                href={origin}
                target="_blank"
                rel="noopener noreferrer"
                className="group mt-1 inline-flex items-center gap-1 rounded-sm font-mono text-sm wrap-anywhere text-ink-400 hover:text-ink-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor-300"
              >
                {origin}
                <ArrowUpRightIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
              {summary && <p className="mt-2 max-w-xl text-sm/6 text-ink-300">{summary}</p>}
            </div>
          </div>
          {stats.total > 0 && (
            <dl className="grid grid-cols-4 overflow-hidden rounded-xl bg-white/3 ring-1 ring-white/8 lg:shrink-0">
              {items.map((item) => (
                <div
                  key={item.label}
                  className="flex flex-col-reverse px-4 py-2.5 not-first:border-l not-first:border-white/8 sm:px-5"
                >
                  <dt className="font-mono text-[10px] tracking-wider text-ink-400 uppercase">
                    {item.label}
                  </dt>
                  <dd
                    className={`font-display text-xl font-medium tabular-nums ${item.tone ?? "text-ink-50"}`}
                  >
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </header>
  );
}
