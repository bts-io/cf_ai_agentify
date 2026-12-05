import { useAgentChat } from "@cloudflare/ai-chat/react";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useAgent } from "agents/react";
import { type FormEvent, useRef, useState } from "react";
import type { SiteAgentState, SiteChatState } from "../../../worker/agents/state";
import type { SiteResponse } from "../../../worker/api/types";
import { AppHeader } from "../../components/app-header";
import { ChatPanel } from "../../components/chat-panel";
import { CrawlTimeline } from "../../components/crawl-timeline";
import { McpPanel } from "../../components/mcp-panel";
import { PageStatus } from "../../components/page-status";
import { SiteHeading } from "../../components/site-heading";
import { ToolsTable } from "../../components/tools-table";
import {
  chatMessagesFromUi,
  pendingApproval,
  progressFromAgent,
  SITE_CHAT_OPTIONS,
  siteStatusFromAgent,
  toolsFromAgent,
  toolsFromApi,
} from "../../lib/agent-view";
import { getSite } from "../../lib/api";
import type { ApprovalDecision, SiteStatus } from "../../types";

export const Route = createFileRoute("/sites/$siteId")({
  ssr: false,
  loader: async ({ params }) => {
    const data = await getSite(params.siteId);
    if (!data) throw notFound();
    return data;
  },
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData ? `${loaderData.site.name} | Agentify` : "Site | Agentify" }],
  }),
  component: SitePage,
  errorComponent: ({ error }) => <PageStatus error={error} />,
  pendingComponent: () => <PageStatus />,
  notFoundComponent: SiteNotFound,
});

function SitePage() {
  const data = Route.useLoaderData();
  return <SiteWorkspace key={data.site.id} data={data} />;
}

function SiteWorkspace({ data }: { data: SiteResponse }) {
  const { site, mcpUrl } = data;
  // Site run state and progress are shared by everyone viewing the site.
  const agent = useAgent<SiteAgentState>({ agent: "site-agent", name: site.id });
  // The chat is this browser's own: the Worker binds the instance to the visitor cookie.
  const chatAgent = useAgent<SiteChatState>({ agent: "site-chat-agent", name: site.id });
  const chat = useAgentChat({ agent: chatAgent, ...SITE_CHAT_OPTIONS });
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const composer = useRef<HTMLTextAreaElement>(null);

  const now = Date.now();
  const status = siteStatusFromAgent(agent.state?.site.status ?? "new", site.status as SiteStatus);
  const tools = agent.state ? toolsFromAgent(site.id, agent.state.tools) : toolsFromApi(data.tools, now);
  const progress = progressFromAgent(agent.state, status);
  const approval = pendingApproval(chat.messages, tools, now);
  const busy = chat.isStreaming || chat.status === "submitted";

  async function copyMcpUrl() {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const text = String(new FormData(form).get("message") ?? "").trim();
    if (busy || !text) return;

    void chat.sendMessage({ text });
    form.reset();
  }

  function resolveApproval(id: string, decision: ApprovalDecision) {
    if (busy || approval?.id !== id) return;
    void chat.addToolApprovalResponse({ id, approved: decision === "approve" });
    composer.current?.focus();
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <AppHeader />
      <main>
        <SiteHeading name={site.name} origin={site.origin} status={status} />
        {(agent.connectionError || chatAgent.connectionError) && (
          <p role="status" className="mx-auto max-w-6xl px-4 pt-3 text-sm text-slate-600 sm:px-6 lg:px-8">
            Live updates are reconnecting.
          </p>
        )}
        <div className="mx-auto flex max-w-6xl flex-col items-stretch gap-6 px-4 py-6 sm:px-6 sm:py-8 lg:flex-row lg:items-start lg:px-8">
          <div className="min-w-0 space-y-6 lg:w-86 lg:shrink-0">
            <CrawlTimeline progress={progress} />
            <McpPanel url={mcpUrl} copyStatus={copyStatus} onCopy={copyMcpUrl} />
          </div>
          <div className="min-w-0 flex-1 space-y-6">
            <ToolsTable tools={tools} emptyMessage={emptyToolsMessage(status)} />
            <ChatPanel
              messages={chatMessagesFromUi(chat.messages)}
              pendingApproval={approval}
              busy={busy}
              error={chat.error ? "The assistant could not answer. Try again." : null}
              messageInputRef={composer}
              onSubmit={sendMessage}
              onApproval={resolveApproval}
            />
          </div>
        </div>
      </main>
    </div>
  );
}

function emptyToolsMessage(status: SiteStatus) {
  if (status === "running") return "Tools will appear here after verification.";
  if (status === "blocked") return "This site's robots.txt does not allow Agentify to crawl it.";
  if (status === "failed") return "The crawl ended before any tools were available.";
  return "No tools are available for this site.";
}

function SiteNotFound() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-16 text-center sm:px-6 lg:px-8">
        <h1 className="text-3xl font-semibold tracking-tight">Site not found</h1>
        <Link
          to="/"
          className="mt-5 inline-flex rounded-md bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        >
          Back to all sites
        </Link>
      </main>
    </div>
  );
}
