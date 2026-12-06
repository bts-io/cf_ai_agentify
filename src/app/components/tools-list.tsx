import { CubeTransparentIcon, EyeIcon, PencilSquareIcon } from "@heroicons/react/16/solid";
import { verifyStatusBadge } from "../lib/status";
import type { ToolView } from "../types";
import { Badge } from "./badge";

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

function lastChecked(date: ToolView["lastVerifiedAt"]) {
  return date ? (
    <>
      checked <time dateTime={date.toISOString()}>{dateFormat.format(date)}</time>
    </>
  ) : (
    "not checked"
  );
}

export function ToolsList({ tools, emptyMessage }: { tools: readonly ToolView[]; emptyMessage: string }) {
  return (
    <section aria-labelledby="tools-heading" className="panel overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-white/6 px-5 py-4">
        <h2 id="tools-heading" className="text-base font-semibold text-ink-50">
          Tools
        </h2>
        {tools.length > 0 && (
          <span className="font-mono text-xs text-ink-400 tabular-nums">
            {tools.length} {tools.length === 1 ? "tool" : "tools"}
          </span>
        )}
      </div>
      {tools.length ? (
        // biome-ignore lint/a11y/noRedundantRoles: Preserve list semantics in Safari when list markers are hidden.
        <ul role="list" className="max-h-[28rem] divide-y divide-white/6 overflow-y-auto overscroll-contain">
          {tools.map((tool) => {
            const write = tool.kind === "write";
            const Icon = write ? PencilSquareIcon : EyeIcon;
            return (
              <li key={tool.id} className="flex animate-fade items-start gap-3 px-5 py-3.5">
                <span
                  aria-hidden="true"
                  className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg ${write ? "bg-amber-400/10 text-amber-200" : "bg-cyan-400/10 text-cyan-200"}`}
                >
                  <Icon className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 pt-1 font-mono text-xs/5 font-semibold wrap-anywhere text-ink-50">
                      {tool.name}
                    </p>
                    <Badge {...verifyStatusBadge(tool.verifyStatus)} />
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm/5 text-ink-400" title={tool.description}>
                    {tool.description}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-ink-500">
                    <span className={write ? "text-amber-200/80" : "text-cyan-200/80"}>
                      {write ? "Write" : "Read"}
                    </span>
                    {" · "}
                    {lastChecked(tool.lastVerifiedAt)}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex items-start gap-3 px-5 py-5">
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/5 text-ink-400"
          >
            <CubeTransparentIcon className="size-3.5" />
          </span>
          <p className="pt-1 text-sm/5 text-ink-300">{emptyMessage}</p>
        </div>
      )}
    </section>
  );
}
