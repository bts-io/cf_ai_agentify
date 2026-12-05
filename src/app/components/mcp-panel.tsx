import { ClipboardDocumentIcon } from "@heroicons/react/20/solid";

interface McpPanelProps {
  url: string;
  onCopy: () => void;
  copyStatus: "idle" | "copied" | "failed";
}

export function McpPanel({ url, onCopy, copyStatus }: McpPanelProps) {
  return (
    <section
      aria-labelledby="mcp-heading"
      className="rounded-xl bg-white px-4 py-5 shadow-xs ring-1 ring-slate-200 sm:px-6"
    >
      <h2 id="mcp-heading" className="text-base font-semibold text-slate-950">
        MCP server
      </h2>
      <p id="mcp-hint" className="mt-1 text-sm/6 text-slate-600">
        Add this URL to your MCP client.
      </p>
      <label htmlFor="mcp-url" className="sr-only">
        MCP URL
      </label>
      <div className="mt-3 flex items-stretch">
        <textarea
          id="mcp-url"
          rows={3}
          value={url}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
          aria-describedby="mcp-hint"
          className="field-sizing-content min-h-16 min-w-0 flex-1 resize-none rounded-l-lg bg-slate-50 px-3 py-2 font-mono text-base text-slate-900 outline-1 -outline-offset-1 outline-slate-300 focus:relative focus:outline-2 focus:outline-teal-700 sm:text-xs/6"
        />
        <button
          type="button"
          onClick={onCopy}
          aria-label="Copy MCP URL"
          className="-ml-px inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-r-lg bg-white px-3 text-sm font-semibold text-slate-900 outline-1 -outline-offset-1 outline-slate-300 hover:bg-slate-50 focus-visible:relative focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <ClipboardDocumentIcon aria-hidden="true" className="size-4" />
          Copy
        </button>
      </div>
      <p role="status" className={copyStatus === "idle" ? "sr-only" : "mt-2 text-xs/5 text-slate-700"}>
        {copyStatus === "copied" && "MCP URL copied."}
        {copyStatus === "failed" && "Select the URL to copy it manually."}
      </p>
    </section>
  );
}
