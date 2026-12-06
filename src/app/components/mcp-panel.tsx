import { CheckIcon, ClipboardDocumentIcon } from "@heroicons/react/20/solid";

interface McpPanelProps {
  url: string;
  onCopy: () => void;
  copyStatus: "idle" | "copied" | "failed";
}

export function McpPanel({ url, onCopy, copyStatus }: McpPanelProps) {
  const copied = copyStatus === "copied";
  return (
    <section aria-labelledby="mcp-heading" className="panel px-5 py-5">
      <h2 id="mcp-heading" className="text-base font-semibold text-ink-50">
        MCP server
      </h2>
      <p id="mcp-hint" className="mt-1 text-sm/6 text-ink-400">
        Add this URL to your MCP client to use these tools from your own agent.
      </p>
      <label htmlFor="mcp-url" className="sr-only">
        MCP URL
      </label>
      <div className="mt-3 flex items-stretch overflow-hidden rounded-xl bg-ink-950 ring-1 ring-white/10 focus-within:ring-phosphor-300/60">
        <textarea
          id="mcp-url"
          rows={1}
          value={url}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
          aria-describedby="mcp-hint"
          className="field-sizing-content block min-w-0 flex-1 resize-none bg-transparent px-3.5 py-2.5 font-mono text-base break-all text-phosphor-100 outline-none sm:text-xs/5"
        />
        <button
          type="button"
          onClick={onCopy}
          aria-label="Copy MCP URL"
          className={`m-1 inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg px-3 py-1.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor-300 ${copied ? "bg-phosphor-300 text-ink-950" : "bg-white/6 text-ink-100 hover:bg-white/10"}`}
        >
          {copied ? (
            <CheckIcon aria-hidden="true" className="size-4" />
          ) : (
            <ClipboardDocumentIcon aria-hidden="true" className="size-4" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p role="status" className={copyStatus === "idle" ? "sr-only" : "mt-2 text-xs/5 text-ink-300"}>
        {copied && "MCP URL copied."}
        {copyStatus === "failed" && "Select the URL to copy it manually."}
      </p>
    </section>
  );
}
