import { ExclamationTriangleIcon } from "@heroicons/react/20/solid";
import { apiErrorMessage } from "../lib/api";
import { AppHeader } from "./app-header";
import { LogoMark } from "./logo";

export function PageStatus({ error }: { error?: unknown }) {
  const failed = error !== undefined;
  return (
    <div className="min-h-screen">
      <AppHeader />
      <main className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center sm:px-6 lg:px-8">
        {failed ? (
          <span
            aria-hidden="true"
            className="flex size-14 animate-pop items-center justify-center rounded-2xl bg-rose-400/10 text-rose-200 ring-1 ring-rose-300/30"
          >
            <ExclamationTriangleIcon className="size-7" />
          </span>
        ) : (
          <span aria-hidden="true" className="relative flex size-14 items-center justify-center">
            <span className="absolute inset-0 animate-ping-soft rounded-2xl bg-phosphor-300/30" />
            <span className="absolute -inset-2 animate-spin-slow rounded-3xl border border-transparent border-t-phosphor-300/70" />
            <LogoMark className="relative size-12 text-ink-950" />
          </span>
        )}
        <p
          role={failed ? "alert" : "status"}
          className={`mt-6 text-sm ${failed ? "max-w-md text-rose-200" : "font-mono tracking-wider text-ink-400 uppercase"}`}
        >
          {failed ? apiErrorMessage(error) : "Loading..."}
        </p>
      </main>
    </div>
  );
}
