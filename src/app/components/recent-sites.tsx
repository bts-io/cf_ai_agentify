import { ArrowUpRightIcon } from "@heroicons/react/20/solid";
import { Link } from "@tanstack/react-router";
import type { CSSProperties, PointerEvent } from "react";
import type { SiteListItem } from "../../worker/api/types";
import { SiteStatus } from "./badge";
import { SiteTile } from "./site-tile";

/** Move the card's spotlight to the pointer. */
function trackPointer(event: PointerEvent<HTMLElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty("--x", `${event.clientX - rect.left}px`);
  event.currentTarget.style.setProperty("--y", `${event.clientY - rect.top}px`);
}

/** Placeholder cards while the list loads, shaped like the real ones so nothing jumps. */
function LoadingCards() {
  return (
    <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <p role="status" className="sr-only">
        Loading recent sites
      </p>
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden="true" className="panel flex h-48 flex-col gap-5 p-5">
          <span className="size-11 animate-shimmer rounded-xl skeleton" />
          <div className="space-y-2">
            <span className="block h-4 w-2/3 animate-shimmer rounded skeleton" />
            <span className="block h-3 w-1/2 animate-shimmer rounded skeleton" />
          </div>
          <span className="mt-auto block h-px bg-white/6" />
        </div>
      ))}
    </div>
  );
}

export function RecentSites({ sites }: { sites: readonly SiteListItem[] | null }) {
  return (
    <section
      aria-labelledby="recent-sites-heading"
      className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8"
    >
      <div className="flex items-end justify-between gap-4">
        <h2
          id="recent-sites-heading"
          className="font-display text-2xl font-medium tracking-tight text-ink-50 sm:text-4xl"
        >
          Recently agentified sites
        </h2>
        {sites && sites.length > 0 && (
          <p className="hidden font-mono text-xs text-ink-400 tabular-nums sm:block">
            {String(sites.length).padStart(2, "0")} {sites.length === 1 ? "site" : "sites"}
          </p>
        )}
      </div>
      {sites === null ? (
        <LoadingCards />
      ) : sites.length ? (
        <ul
          // biome-ignore lint/a11y/noRedundantRoles: Preserve list semantics in Safari when list markers are hidden.
          role="list"
          className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {sites.map((site, index) => (
            <li
              key={site.id}
              className="rise-in"
              style={{ "--d": `${Math.min(index, 8) * 60}ms` } as CSSProperties}
            >
              <Link
                to="/sites/$siteId"
                params={{ siteId: site.id }}
                onPointerMove={trackPointer}
                className="group panel flex h-full flex-col gap-5 overflow-hidden p-5 transition duration-300 before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit] before:bg-[radial-gradient(320px_circle_at_var(--x,50%)_var(--y,0%),oklch(0.89_0.18_134/0.1),transparent_60%)] before:opacity-0 before:transition-opacity hover:-translate-y-0.5 hover:shadow-[inset_0_0_0_1px_oklch(0.89_0.18_134/0.3),0_24px_48px_-24px_oklch(0_0_0/0.8)] hover:before:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor-300"
              >
                <div className="relative flex items-start justify-between gap-3">
                  <SiteTile name={site.name} origin={site.origin} />
                  <ArrowUpRightIcon
                    aria-hidden="true"
                    className="size-5 text-ink-500 transition duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-phosphor-300"
                  />
                </div>
                <div className="relative min-w-0">
                  <p className="text-base/6 font-semibold wrap-anywhere text-ink-50">{site.name}</p>
                  <p className="mt-0.5 truncate font-mono text-xs/5 text-ink-400">{site.origin}</p>
                </div>
                <div className="relative mt-auto flex items-center justify-between gap-3 border-t border-white/6 pt-4">
                  <p className="text-sm text-ink-300 tabular-nums">
                    <span className="font-mono text-ink-50">{site.toolCount}</span>{" "}
                    {site.toolCount === 1 ? "tool" : "tools"}
                  </p>
                  <SiteStatus status={site.status} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="panel mt-8 flex flex-col items-center gap-3 px-6 py-12 text-center">
          <span
            aria-hidden="true"
            className="flex size-12 items-center justify-center rounded-2xl border border-dashed border-white/15 font-display text-2xl text-ink-400"
          >
            ?
          </span>
          <p className="text-sm text-ink-300">Start with a website URL to see it here.</p>
        </div>
      )}
    </section>
  );
}
