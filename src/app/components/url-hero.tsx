import { ArrowRightIcon, LinkIcon } from "@heroicons/react/20/solid";
import type { CSSProperties, FormEventHandler } from "react";
import { HeroGraphic } from "./hero-graphic";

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

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

const specs = [
  { value: "10", label: "pages per crawl, at most" },
  { value: "2", label: "ways in: chat or MCP" },
  { value: "0", label: "writes without your approval" },
];

export function UrlHero({ onSubmit, onExample, examples, error, busy }: UrlHeroProps) {
  return (
    <section
      aria-labelledby="home-heading"
      className="relative isolate overflow-x-clip pt-8 pb-16 sm:pt-12 lg:pt-14 lg:pb-24"
    >
      <div
        aria-hidden="true"
        className="absolute -top-64 left-1/2 -z-10 h-[40rem] w-[64rem] -translate-x-1/2 bg-[radial-gradient(closest-side,oklch(0.89_0.18_134/0.13),transparent)]"
      />
      <div className="mx-auto grid max-w-6xl items-center px-4 sm:px-6 lg:px-8 gap-x-12 gap-y-14 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <h1
            id="home-heading"
            className="font-display text-[2.4rem]/[1.08] font-medium tracking-tight text-balance text-ink-50 sm:text-6xl/[1.04] lg:text-[4rem]/[1.04]"
          >
            {["Turn", "any", "website", "into"].map((word, index) => (
              <span key={word} className="rise-in inline-block" style={delay(80 + index * 70)}>
                {word}&nbsp;
              </span>
            ))}
            <span className="rise-in inline-block text-phosphor-300 text-glow" style={delay(400)}>
              agent tools
            </span>
          </h1>
          <p
            className="rise-in mt-6 max-w-xl text-base/7 text-pretty text-ink-300 sm:text-lg/8"
            style={delay(500)}
          >
            Paste a public URL to discover and test tools you can use in chat or connect to an MCP client.
          </p>

          <form className="rise-in mt-8 max-w-xl" style={delay(600)} onSubmit={onSubmit}>
            <label htmlFor="website-url" className="block text-sm/6 font-medium text-ink-200">
              Website URL
            </label>
            <div className="group/field mt-2 rounded-2xl bg-white/5 p-1.5 ring-1 ring-white/10 transition-[box-shadow,background-color] duration-300 focus-within:bg-white/7 focus-within:shadow-[0_0_0_1px_var(--color-phosphor-300),0_0_40px_-6px_oklch(0.89_0.18_134/0.45)]">
              <div className="flex flex-col gap-1.5 sm:flex-row">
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
                    className="col-start-1 row-start-1 min-h-12 w-full rounded-xl bg-transparent py-2 pr-3 pl-10 font-mono text-base text-ink-50 outline-none placeholder:text-ink-500 sm:text-sm"
                  />
                  <LinkIcon
                    aria-hidden="true"
                    className="pointer-events-none col-start-1 row-start-1 ml-3 size-5 self-center text-ink-500 transition-colors group-focus-within/field:text-phosphor-300"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="group/btn relative inline-flex min-h-12 shrink-0 items-center justify-center gap-2 overflow-hidden rounded-xl bg-phosphor-300 px-5 text-sm font-semibold text-ink-950 shadow-[inset_0_1px_0_oklch(1_0_0/0.5),0_8px_24px_-8px_oklch(0.89_0.18_134/0.6)] transition hover:bg-phosphor-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor-300 active:scale-[0.98] disabled:cursor-wait disabled:opacity-70"
                >
                  {busy && (
                    <span
                      aria-hidden="true"
                      className="size-4 animate-spin-slow rounded-full border-2 border-ink-950/25 border-t-ink-950"
                    />
                  )}
                  Agentify site
                  {!busy && (
                    <ArrowRightIcon
                      aria-hidden="true"
                      className="size-4 transition-transform duration-300 group-hover/btn:translate-x-0.5"
                    />
                  )}
                </button>
              </div>
            </div>
            <p
              id="website-url-error"
              role="status"
              className={
                error
                  ? "mt-3 rounded-lg bg-rose-400/10 px-3 py-2 text-sm text-rose-200 ring-1 ring-rose-300/25"
                  : "sr-only"
              }
            >
              {error}
            </p>
            <p className="mt-4 text-sm/6 text-ink-400">
              Agentify reads up to 10 pages, proposes tools and tests each one. That takes a minute or two,
              then you can chat with the site or connect its MCP server.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-mono text-[11px] tracking-wider text-ink-500 uppercase">
                Try an example
              </span>
              {examples.map((example) => (
                <button
                  key={example.url}
                  type="button"
                  disabled={busy}
                  onClick={() => onExample(example.url)}
                  className="group/ex inline-flex items-center gap-1.5 rounded-full bg-white/4 px-3 py-1 font-medium text-ink-200 ring-1 ring-white/10 transition hover:bg-phosphor-300/10 hover:text-phosphor-200 hover:ring-phosphor-300/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor-300 disabled:opacity-60"
                >
                  {example.label}
                  <ArrowRightIcon
                    aria-hidden="true"
                    className="size-3.5 -translate-x-1 opacity-0 transition duration-200 group-hover/ex:translate-x-0 group-hover/ex:opacity-100"
                  />
                </button>
              ))}
            </div>
          </form>
        </div>

        <div className="rise-in lg:col-span-5" style={delay(500)}>
          <HeroGraphic />
        </div>
      </div>

      <div className="mx-auto mt-16 max-w-6xl px-4 sm:px-6 lg:mt-20 lg:px-8">
        <dl
          className="rise-in grid grid-cols-3 divide-x divide-white/8 border-y border-white/8"
          style={delay(800)}
        >
          {specs.map((spec) => (
            <div key={spec.label} className="flex flex-col-reverse gap-1 px-3 py-5 sm:px-6">
              <dt className="font-mono text-[10px] tracking-wider text-ink-400 uppercase sm:text-[11px]">
                {spec.label}
              </dt>
              <dd className="font-display text-2xl font-medium text-ink-50 sm:text-4xl">{spec.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
