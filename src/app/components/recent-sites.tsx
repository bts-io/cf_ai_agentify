import { ChevronRightIcon, GlobeAltIcon } from "@heroicons/react/20/solid";
import { Link } from "@tanstack/react-router";
import type { SiteListItem } from "../../worker/api/types";
import { SiteStatus } from "./badge";

export function RecentSites({ sites }: { sites: readonly SiteListItem[] }) {
  return (
    <section
      aria-labelledby="recent-sites-heading"
      className="mx-auto max-w-6xl px-4 py-9 sm:px-6 sm:py-12 lg:px-8"
    >
      <h2 id="recent-sites-heading" className="text-xl font-semibold tracking-tight text-slate-950">
        Recently agentified sites
      </h2>
      {sites.length ? (
        <ul
          // biome-ignore lint/a11y/noRedundantRoles: Preserve list semantics in Safari when list markers are hidden.
          role="list"
          className="mt-4 divide-y divide-slate-200 rounded-xl bg-white shadow-xs ring-1 ring-slate-200"
        >
          {sites.map((site) => (
            <li key={site.id}>
              <Link
                to="/sites/$siteId"
                params={{ siteId: site.id }}
                className="group relative flex items-center justify-between gap-2 rounded-lg px-3 py-3.5 hover:bg-slate-50 focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700 sm:gap-6 sm:px-5"
              >
                <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                  <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700 min-[400px]:flex">
                    <GlobeAltIcon aria-hidden="true" className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm/6 font-semibold wrap-anywhere text-slate-950">{site.name}</p>
                    <p className="text-xs/5 wrap-anywhere text-slate-600">{site.origin}</p>
                    <p className="mt-0.5 text-xs text-slate-600 sm:hidden">
                      {site.toolCount} {site.toolCount === 1 ? "tool" : "tools"}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 sm:gap-6">
                  <p className="hidden text-sm text-slate-600 tabular-nums sm:block">
                    {site.toolCount} {site.toolCount === 1 ? "tool" : "tools"}
                  </p>
                  <div className="flex justify-end sm:min-w-24">
                    <SiteStatus status={site.status} />
                  </div>
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-5 text-slate-500 group-hover:text-teal-700"
                  />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-slate-600">Start with a website URL to see it here.</p>
      )}
    </section>
  );
}
