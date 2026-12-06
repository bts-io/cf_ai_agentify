import { CheckIcon, LockClosedIcon } from "@heroicons/react/16/solid";
import { type CSSProperties, useId } from "react";

const tools = [
  { name: "search_books", args: "query", kind: "read", n: 1 },
  { name: "get_book", args: "id", kind: "read", n: 2 },
  { name: "send_message", args: "email, text", kind: "write", n: 3 },
] as const;

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * Decorative: a page is scanned, wires run out of it and three tools light up.
 * The animation lives in styles.css (.hero-*) and only runs without reduced motion.
 */
export function HeroGraphic() {
  const maskId = `wire${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <div aria-hidden="true" className="relative mx-auto aspect-[10/11] w-full max-w-md select-none">
      {/* Glow behind the scene */}
      <div className="absolute inset-[12%] -z-10 rounded-full bg-phosphor-400/15 blur-3xl" />

      {/* Browser */}
      <div className="absolute top-0 left-0 w-[78%] -rotate-2 overflow-hidden rounded-2xl bg-ink-850 shadow-2xl ring-1 shadow-black/60 ring-white/10">
        <div className="flex items-center gap-1.5 border-b border-white/6 px-3 py-2.5">
          <span className="size-2 rounded-full bg-white/15" />
          <span className="size-2 rounded-full bg-white/15" />
          <span className="size-2 rounded-full bg-white/15" />
          <span className="ml-2 flex min-w-0 flex-1 items-center rounded-md bg-white/5 px-2 py-1 font-mono text-[10px] text-ink-300">
            <span className="text-ink-500">https://</span>
            <span className="hero-typed inline-block overflow-hidden whitespace-nowrap">books.example</span>
            <span className="hero-caret ml-px h-3 w-px bg-phosphor-300" />
          </span>
        </div>
        <div className="relative space-y-2.5 p-3.5">
          <div className="hero-block h-3 w-2/5 rounded bg-phosphor-300/12" style={delay(0)} />
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="space-y-1.5">
                <div
                  className="hero-block aspect-[16/11] rounded-md bg-phosphor-300/12"
                  style={delay(200 + i * 160)}
                />
                <div
                  className="hero-block h-1.5 w-4/5 rounded bg-phosphor-300/12"
                  style={delay(260 + i * 160)}
                />
              </div>
            ))}
          </div>
          <div className="flex gap-2 pt-1">
            <div className="hero-block h-5 flex-1 rounded bg-phosphor-300/12" style={delay(1400)} />
            <div className="hero-block h-5 w-14 rounded bg-phosphor-300/12" style={delay(1500)} />
          </div>
          {/* Scan beam */}
          <div className="hero-scan pointer-events-none absolute inset-x-0 top-0 h-[10%] opacity-0">
            <div className="h-full bg-gradient-to-b from-transparent to-phosphor-300/30" />
            <div className="h-px bg-phosphor-200 shadow-[0_0_12px_2px] shadow-phosphor-300/70" />
          </div>
        </div>
      </div>

      {/* Wires from the page to each tool */}
      <svg
        viewBox="0 0 400 440"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
        fill="none"
      >
        <title>Wires</title>
        {[
          "M64 236 C 64 290, 96 281, 140 281",
          "M88 236 C 88 340, 104 338, 140 338",
          "M112 236 C 112 392, 112 395, 140 395",
        ].map((d, index) => (
          <g key={d}>
            {/* The mask draws the wire in along its path; the dashes keep flowing inside it. */}
            <mask id={`${maskId}-${index}`} maskUnits="userSpaceOnUse" x="0" y="0" width="400" height="440">
              <path
                d={d}
                className="hero-wire-draw"
                style={delay(index * 800)}
                stroke="white"
                strokeWidth="6"
                pathLength={1}
                strokeDasharray="1 1"
                strokeDashoffset={0}
              />
            </mask>
            <path
              d={d}
              mask={`url(#${maskId}-${index})`}
              className="hero-wire"
              stroke="var(--color-phosphor-300)"
              strokeWidth="1.5"
              strokeDasharray="4 4"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </svg>

      {/* Tools */}
      {tools.map((tool, index) => {
        const write = tool.kind === "write";
        return (
          <div
            key={tool.name}
            className={`hero-tool-${tool.n} absolute right-0 z-10 flex w-[66%] items-center gap-2.5 rounded-xl bg-ink-850/95 px-3 py-2.5 shadow-xl ring-1 shadow-black/50 backdrop-blur ${write ? "ring-amber-300/25" : "ring-white/10"}`}
            style={{ top: `${58 + index * 13}%` }}
          >
            <span
              className={`flex size-6 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-semibold ${write ? "bg-amber-300/15 text-amber-200" : "bg-cyan-300/15 text-cyan-200"}`}
            >
              {write ? "W" : "R"}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-100">
              {tool.name}
              <span className="text-ink-500">({tool.args})</span>
            </span>
            <span
              className={`hero-check-${tool.n} flex size-5 shrink-0 items-center justify-center rounded-full ${write ? "bg-amber-300 text-ink-950" : "bg-phosphor-300 text-ink-950"}`}
            >
              {write ? <LockClosedIcon className="size-3" /> : <CheckIcon className="size-3.5" />}
            </span>
          </div>
        );
      })}

      {/* MCP endpoint badge */}
      <div className="absolute top-[30%] right-0 animate-float rounded-full bg-ink-900/90 px-3 py-1.5 font-mono text-[10px] tracking-wide text-ink-200 shadow-lg ring-1 shadow-black/40 ring-phosphor-300/30 backdrop-blur">
        <span className="mr-1.5 inline-block size-1.5 rounded-full bg-phosphor-300 align-middle shadow-[0_0_8px] shadow-phosphor-300" />
        MCP <span className="text-ink-500">/</span> live
      </div>
    </div>
  );
}
