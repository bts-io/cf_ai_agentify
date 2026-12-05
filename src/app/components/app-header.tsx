import { CubeTransparentIcon } from "@heroicons/react/24/outline";
import { Link } from "@tanstack/react-router";

export function AppHeader() {
  return (
    <header className="border-b border-white/10 bg-slate-950 text-white">
      <nav
        aria-label="Main"
        className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8"
      >
        <Link
          to="/"
          className="inline-flex items-center gap-2.5 rounded-lg text-lg font-semibold tracking-tight focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-300"
        >
          <span className="flex size-8 items-center justify-center rounded-lg bg-teal-300 text-slate-950">
            <CubeTransparentIcon className="size-5" aria-hidden="true" />
          </span>
          Agentify
        </Link>
      </nav>
    </header>
  );
}
