const features = [
  {
    name: "Crawl the site",
    description: "Agentify checks robots.txt and the sitemap, then crawls up to 10 pages.",
    art: CrawlArt,
  },
  {
    name: "Discover and test tools",
    description:
      "Agentify checks for WebMCP, infers other tools, and tests them before making them available.",
    art: TestArt,
  },
  {
    name: "Use the tools",
    description: "Chat here or connect an MCP client. Write actions in chat wait for your approval.",
    art: UseArt,
  },
];

export function HowItWorks() {
  return (
    <section
      aria-labelledby="how-it-works-heading"
      className="relative border-t border-white/6 py-14 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <h2
          id="how-it-works-heading"
          className="font-display text-2xl font-medium tracking-tight text-ink-50 sm:text-4xl"
        >
          How it works
        </h2>
        <dl className="relative mt-10 grid gap-4 md:grid-cols-3">
          {/* The pipeline that joins the three steps */}
          <svg
            aria-hidden="true"
            className="absolute top-[4.5rem] right-[16%] left-[16%] hidden h-px overflow-visible md:block"
            preserveAspectRatio="none"
            viewBox="0 0 100 1"
          >
            <line
              x1="0"
              y1="0.5"
              x2="100"
              y2="0.5"
              stroke="oklch(1 0 0 / 0.1)"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1="0"
              y1="0.5"
              x2="100"
              y2="0.5"
              stroke="var(--color-phosphor-300)"
              strokeDasharray="3 5"
              className="animate-flow"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {features.map((feature, index) => (
            <div key={feature.name} className="panel relative flex flex-col p-6">
              <div className="relative flex h-24 items-center justify-center rounded-xl bg-ink-950/60 ring-1 ring-white/6">
                <feature.art />
              </div>
              <dt className="mt-6 flex items-baseline gap-3 text-base/6 font-semibold text-ink-50">
                <span className="font-mono text-xs text-phosphor-300">0{index + 1}</span>
                {feature.name}
              </dt>
              <dd className="mt-2 text-sm/6 text-ink-400">{feature.description}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/** Pages fanned out under a radar sweep. */
function CrawlArt() {
  return (
    <div aria-hidden="true" className="relative flex h-16 w-28 items-center justify-center">
      {[-14, 0, 14].map((rotate, i) => (
        <div
          key={rotate}
          style={{ transform: `rotate(${rotate}deg) translateX(${rotate * 1.6}px)` }}
          className={`absolute flex h-14 w-11 flex-col gap-1 rounded-md p-1.5 ring-1 ${i === 1 ? "z-10 bg-ink-800 ring-phosphor-300/40" : "bg-ink-850 ring-white/10"}`}
        >
          <span className={`h-1 w-3/4 rounded-full ${i === 1 ? "bg-phosphor-300/70" : "bg-white/15"}`} />
          <span className="h-1 w-full rounded-full bg-white/10" />
          <span className="h-1 w-2/3 rounded-full bg-white/10" />
          <span className="mt-auto h-3 w-full rounded-sm bg-white/6" />
        </div>
      ))}
      <div className="absolute z-20 size-20 animate-sweep rounded-full bg-[conic-gradient(from_0deg,transparent_0deg,oklch(0.89_0.18_134/0.35)_40deg,transparent_60deg)] [mask-image:radial-gradient(circle,black_60%,transparent_70%)]" />
    </div>
  );
}

/** A function signature with tests ticking. */
function TestArt() {
  return (
    <div aria-hidden="true" className="space-y-1.5 font-mono text-[11px]">
      {["list_items()", "get_item(id)", "search(q)"].map((name, i) => (
        <div key={name} className="flex items-center gap-2">
          <span
            className="flex size-3.5 animate-pop items-center justify-center rounded-full bg-phosphor-300 text-ink-950"
            style={{ animationDelay: `${300 + i * 250}ms` }}
          >
            <svg aria-hidden="true" viewBox="0 0 12 12" className="size-2.5" fill="none">
              <path d="m3 6.2 2 2L9 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </span>
          <span className="text-ink-200">{name}</span>
        </div>
      ))}
    </div>
  );
}

/** A chat bubble and a plug, the two ways in. */
function UseArt() {
  return (
    <div aria-hidden="true" className="flex items-center gap-3">
      <div className="rounded-xl rounded-bl-sm bg-ink-800 px-3 py-2 ring-1 ring-white/10">
        <div className="flex gap-1">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="size-1.5 animate-typing rounded-full bg-phosphor-300"
              style={{ animationDelay: `${i * 150}ms` }}
            />
          ))}
        </div>
      </div>
      <span className="font-mono text-[10px] text-ink-500">or</span>
      <div className="flex items-center rounded-lg bg-ink-800 px-2.5 py-1.5 font-mono text-[10px] font-semibold tracking-wider text-phosphor-200 ring-1 ring-phosphor-300/30">
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="mr-1.5 size-3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="M5 2v3M11 2v3M3.5 5h9v2.5a4.5 4.5 0 0 1-9 0V5ZM8 12v2.5" strokeLinecap="round" />
        </svg>
        MCP
      </div>
    </div>
  );
}
