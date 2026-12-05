import { ArrowRightIcon, LinkIcon } from "@heroicons/react/20/solid";
import type { FormEventHandler } from "react";

export interface ExampleSite {
  label: string;
  url: string;
}

interface UrlHeroProps {
  onSubmit: FormEventHandler<HTMLFormElement>;
  onExample: (url: string) => void;
  examples: readonly ExampleSite[];
  error: string;
  busy: boolean;
}

export function UrlHero({ onSubmit, onExample, examples, error, busy }: UrlHeroProps) {
  return (
    <section
      aria-labelledby="home-heading"
      className="relative isolate overflow-hidden bg-slate-950 px-4 text-white sm:px-6 lg:px-8"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,var(--color-teal-900),transparent_70%)]"
      />
      <div className="mx-auto max-w-3xl py-14 text-center sm:py-20 lg:py-24">
        <h1
          id="home-heading"
          className="text-4xl font-semibold tracking-tight text-balance sm:text-6xl lg:text-7xl"
        >
          Turn any website into <span className="text-teal-300">agent tools</span>
        </h1>
        <p className="mx-auto mt-4 max-w-lg text-base/7 text-pretty text-slate-300 sm:mt-5 sm:text-lg/8">
          Paste a public URL to discover and test tools you can use in chat or connect to an MCP client.
        </p>
        <form className="mx-auto mt-7 max-w-xl text-left sm:mt-9" onSubmit={onSubmit}>
          <label htmlFor="website-url" className="block text-sm/6 font-medium text-slate-200">
            Website URL
          </label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
            <div className="grid min-w-0 flex-1 grid-cols-1">
              <input
                id="website-url"
                name="url"
                type="url"
                autoComplete="url"
                placeholder="https://example.com"
                required
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "website-url-error" : undefined}
                className="col-start-1 row-start-1 min-h-12 w-full rounded-lg bg-white py-2 pr-3 pl-10 text-base text-slate-950 ring-1 ring-white/20 outline-none placeholder:text-slate-500 focus-visible:ring-2 focus-visible:ring-teal-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
              />
              <LinkIcon
                aria-hidden="true"
                className="pointer-events-none col-start-1 row-start-1 ml-3 size-5 self-center text-slate-500"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-lg bg-teal-300 px-4 text-sm font-semibold text-slate-950 hover:bg-teal-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300 disabled:opacity-60"
            >
              Agentify site
              <ArrowRightIcon aria-hidden="true" className="size-4" />
            </button>
          </div>
          <p className="mt-3 text-sm/6 text-slate-300">
            Agentify reads up to 10 pages, proposes tools and tests each one. That takes a minute or two, then
            you can chat with the site or connect its MCP server.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-400">Try an example:</span>
            {examples.map((example) => (
              <button
                key={example.url}
                type="button"
                disabled={busy}
                onClick={() => onExample(example.url)}
                className="rounded-full bg-white/10 px-3 py-1 font-medium text-teal-200 ring-1 ring-white/15 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300 disabled:opacity-60"
              >
                {example.label}
              </button>
            ))}
          </div>
          <p
            id="website-url-error"
            role="status"
            className={error ? "mt-2 text-sm text-rose-200" : "sr-only"}
          >
            {error}
          </p>
        </form>
      </div>
    </section>
  );
}
