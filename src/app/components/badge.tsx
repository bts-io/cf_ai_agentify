import { siteStatusBadge, type Tone } from "../lib/status";

const tones = {
  emerald: "bg-phosphor-300/10 text-phosphor-200 inset-ring-phosphor-300/25",
  sky: "bg-cyan-400/10 text-cyan-200 inset-ring-cyan-300/25",
  amber: "bg-amber-400/10 text-amber-200 inset-ring-amber-300/30",
  rose: "bg-rose-400/10 text-rose-200 inset-ring-rose-300/30",
  slate: "bg-white/5 text-ink-300 inset-ring-white/12",
} satisfies Record<Tone, string>;

export function Badge({
  label,
  tone,
  dot,
  live,
}: {
  label: string;
  tone: Tone;
  dot?: boolean;
  /** Pulse the dot, for work in progress. */
  live?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-x-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap inset-ring ${tones[tone]}`}
    >
      {dot && (
        <span aria-hidden="true" className="relative flex size-1.5 shrink-0">
          {live && <span className="absolute inset-0 animate-ping-soft rounded-full bg-current" />}
          <span className="relative size-1.5 rounded-full bg-current" />
        </span>
      )}
      {label}
    </span>
  );
}

export function SiteStatus({ status }: { status: string }) {
  return <Badge {...siteStatusBadge(status)} dot live={status === "running"} />;
}
