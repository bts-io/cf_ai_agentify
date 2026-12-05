import { CheckIcon, ExclamationCircleIcon } from "@heroicons/react/20/solid";
import { type CrawlProgress, crawlSteps } from "../types";

const labels: Record<CrawlProgress["step"], string> = {
  robots: "Robots and sitemap",
  crawl: "Crawl pages",
  webmcp: "Check WebMCP",
  infer: "Infer tools",
  verify: "Test tools",
  done: "Done",
};

const appearances = {
  complete: { label: "Complete", marker: "bg-teal-700 text-white" },
  current: { label: "In progress", marker: "bg-sky-100 text-sky-800" },
  upcoming: { label: "Waiting", marker: "bg-slate-100 text-slate-500" },
  failed: { label: "Failed", marker: "bg-rose-100 text-rose-800" },
};

function stepStatus(index: number, current: number, progress: CrawlProgress): keyof typeof appearances {
  if (index < current) return "complete";
  if (index > current) return "upcoming";
  if (progress.failed) return "failed";
  return progress.step === "done" ? "complete" : "current";
}

export function CrawlTimeline({ progress }: { progress: CrawlProgress }) {
  const current = crawlSteps.indexOf(progress.step);
  const announcement = progress.failed
    ? `Crawl failed at ${labels[progress.step]}.`
    : `Crawl: ${labels[progress.step]}.`;

  return (
    <section
      aria-labelledby="crawl-heading"
      className="rounded-xl bg-white px-4 py-5 shadow-xs ring-1 ring-slate-200 sm:px-6"
    >
      <h2 id="crawl-heading" className="text-base font-semibold text-slate-950">
        Crawl progress
      </h2>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {/* biome-ignore lint/a11y/noRedundantRoles: Preserve list semantics in Safari when list markers are hidden. */}
      <ol role="list" className="mt-5">
        {crawlSteps.map((step, index) => {
          const status = stepStatus(index, current, progress);
          const { label, marker } = appearances[status];

          return (
            <li
              key={step}
              className="relative pb-3.5 last:pb-0"
              aria-current={status === "current" ? "step" : undefined}
            >
              {step !== "done" && (
                <span aria-hidden="true" className="absolute top-3 -bottom-3 left-3.5 w-px bg-slate-300" />
              )}
              <div className="relative flex items-center gap-x-3">
                <span
                  aria-hidden="true"
                  className={`flex size-7 shrink-0 items-center justify-center rounded-full ring-4 ring-white ${marker}`}
                >
                  {status === "complete" && <CheckIcon className="size-4" />}
                  {status === "failed" && <ExclamationCircleIcon className="size-4" />}
                  {(status === "current" || status === "upcoming") && (
                    <span className="size-1.5 rounded-full bg-current" />
                  )}
                </span>
                <span className="min-w-0 grow text-sm/5 font-medium text-slate-900">{labels[step]}</span>
                <span className="text-right text-xs/4 text-slate-600">{label}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
