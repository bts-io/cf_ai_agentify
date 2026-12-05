import { ChevronLeftIcon, LinkIcon } from "@heroicons/react/20/solid";
import { Link } from "@tanstack/react-router";
import { SiteStatus } from "./badge";

export function SiteHeading({ name, origin, status }: { name: string; origin: string; status: string }) {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <nav aria-label="Breadcrumb">
          <Link
            to="/"
            className="inline-flex items-center gap-1 rounded-sm text-sm font-medium text-slate-600 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-700"
          >
            <ChevronLeftIcon aria-hidden="true" className="size-4" />
            All sites
          </Link>
        </nav>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="min-w-0 text-3xl font-semibold tracking-tight wrap-anywhere text-slate-950 sm:text-4xl">
            {name}
          </h1>
          <span role="status">
            <SiteStatus status={status} />
          </span>
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-sm/6 wrap-anywhere text-slate-600">
          <LinkIcon aria-hidden="true" className="mt-1 size-4 shrink-0" />
          {origin}
        </p>
      </div>
    </header>
  );
}
