import { Link } from "@tanstack/react-router";
import { LogoMark } from "./logo";

/** The logo bar. It has no surface of its own, so it reads as the top of whatever section follows. */
export function AppHeader() {
  return (
    <header className="relative z-10">
      <nav
        aria-label="Main"
        className="mx-auto flex h-16 max-w-6xl items-center px-4 sm:h-20 sm:px-6 lg:px-8"
      >
        <Link
          to="/"
          className="group inline-flex items-center gap-2.5 rounded-lg text-lg font-semibold tracking-tight text-ink-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-phosphor-300"
        >
          <LogoMark className="size-8 text-ink-950 transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-105" />
          Agentify
        </Link>
      </nav>
    </header>
  );
}
