import { siteStatusBadge, type Tone } from "../lib/status";

const tones = {
  emerald: "bg-emerald-50 text-emerald-800 inset-ring-emerald-700/20",
  sky: "bg-sky-50 text-sky-800 inset-ring-sky-700/20",
  amber: "bg-amber-50 text-amber-900 inset-ring-amber-700/20",
  rose: "bg-rose-50 text-rose-800 inset-ring-rose-700/20",
  slate: "bg-slate-100 text-slate-700 inset-ring-slate-700/15",
} satisfies Record<Tone, string>;

export function Badge({ label, tone, dot }: { label: string; tone: Tone; dot?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-x-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap inset-ring ${tones[tone]}`}
    >
      {dot && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />}
      {label}
    </span>
  );
}

export function SiteStatus({ status }: { status: string }) {
  return <Badge {...siteStatusBadge(status)} dot />;
}
