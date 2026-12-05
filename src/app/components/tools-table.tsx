import { verifyStatusBadge } from "../lib/status";
import type { ToolView } from "../types";
import { Badge } from "./badge";

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

function VerificationBadge({ status }: { status: string }) {
  return <Badge {...verifyStatusBadge(status)} />;
}

function LastChecked({ date }: { date: ToolView["lastVerifiedAt"] }) {
  return date ? <time dateTime={date.toISOString()}>{dateFormat.format(date)}</time> : "Not checked";
}

export function ToolsTable({ tools, emptyMessage }: { tools: readonly ToolView[]; emptyMessage: string }) {
  return (
    <section aria-labelledby="tools-heading" className="rounded-xl bg-white shadow-xs ring-1 ring-slate-200">
      <h2 id="tools-heading" className="px-4 py-5 text-base font-semibold text-slate-950 sm:px-6">
        Tools
      </h2>
      {tools.length ? (
        <table
          aria-labelledby="tools-heading"
          className="w-full table-fixed border-t border-slate-200 text-left text-sm"
        >
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th scope="col" className="py-3 pr-2 pl-4 sm:pl-6">
                Name and description
              </th>
              <th scope="col" className="w-16 px-1 py-3 xl:w-20 xl:px-2">
                Kind
              </th>
              <th scope="col" className="hidden py-3 pr-2 xl:table-cell xl:w-28">
                Last checked
              </th>
              <th scope="col" className="w-20 py-3 pr-4 pl-1 sm:w-24 sm:pr-6 xl:w-26">
                Result
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {tools.map((tool) => (
              <tr key={tool.id}>
                <th scope="row" className="py-3.5 pr-2 pl-4 align-top font-normal sm:pl-6">
                  <p className="font-mono text-xs/5 font-semibold wrap-anywhere text-slate-950">
                    {tool.name}
                  </p>
                  <p className="mt-1 text-sm/5 wrap-anywhere text-slate-600">{tool.description}</p>
                  <dl className="mt-2 text-xs/5 text-slate-600 xl:hidden">
                    <dt className="inline font-medium">Last checked </dt>
                    <dd className="inline">
                      <LastChecked date={tool.lastVerifiedAt} />
                    </dd>
                  </dl>
                </th>
                <td className="px-1 py-3.5 align-top xl:px-2">
                  {tool.kind === "write" ? (
                    <Badge label="Write" tone="amber" />
                  ) : (
                    <Badge label="Read" tone="sky" />
                  )}
                </td>
                <td className="hidden py-4 pr-2 align-top text-xs text-slate-600 xl:table-cell">
                  <LastChecked date={tool.lastVerifiedAt} />
                </td>
                <td className="py-3.5 pr-4 pl-1 align-top sm:pr-6">
                  <VerificationBadge status={tool.verifyStatus} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="border-t border-slate-200 px-4 py-5 text-sm text-slate-600 sm:px-6">{emptyMessage}</p>
      )}
    </section>
  );
}
