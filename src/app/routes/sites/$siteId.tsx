import { useAgentChat } from "@cloudflare/ai-chat/react";
import { ExclamationTriangleIcon } from "@heroicons/react/16/solid";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useAgent } from "agents/react";
import { type FormEvent, useRef, useState } from "react";
import type { Notice, SiteAgentState, SiteChatState } from "../../../worker/agents/state";
import type { SiteResponse } from "../../../worker/api/types";
import { AppHeader } from "../../components/app-header";
import { ChatPanel } from "../../components/chat-panel";
import { CrawlTimeline } from "../../components/crawl-timeline";
import { McpPanel } from "../../components/mcp-panel";
import { PageStatus } from "../../components/page-status";
import { SiteHeading } from "../../components/site-heading";
import { ToolsList } from "../../components/tools-list";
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
  pendingComponent: SitePageSkeleton,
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
  const stats = {
    total: tools.length,
    read: tools.filter((tool) => tool.kind === "read").length,
    write: tools.filter((tool) => tool.kind === "write").length,
    passed: tools.filter((tool) => tool.verifyStatus === "passed").length,
  };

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

  const showCrawl = status === "running" || status === "failed" || status === "blocked";
  const notices = (agent.state?.notices ?? [])
    .filter((notice) => notice.level !== "info")
    .slice(-3)
    .reverse();

  return (
    <div className="min-h-screen">
      <AppHeader />
      <main>
        <SiteHeading name={site.name} origin={site.origin} status={status} stats={stats} />
        <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          {(agent.connectionError || chatAgent.connectionError) && (
            <p role="status" className="flex items-center gap-2 font-mono text-xs text-amber-200">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-300" />
              Live updates are reconnecting.
            </p>
          )}
          {showCrawl && (
            <CrawlTimeline
              progress={progress}
              status={status}
              live={status === "running" ? agent.state?.progress : undefined}
            />
          )}
          {notices.length > 0 && <Notices notices={notices} />}
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <ChatPanel
              messages={chatMessagesFromUi(chat.messages)}
              pendingApproval={approval}
              busy={busy}
              error={chat.error ? "The assistant could not answer. Try again." : null}
              messageInputRef={composer}
              onSubmit={sendMessage}
              onApproval={resolveApproval}
            />
            <aside aria-label="Tools and connection" className="space-y-5">
              <ToolsList tools={tools} emptyMessage={emptyToolsMessage(status)} />
              <McpPanel url={mcpUrl} copyStatus={copyStatus} onCopy={copyMcpUrl} />
            </aside>
          </div>
        </div>
      </main>
    </div>
  );
}

/** Warnings the site agent raised, such as a tool that stopped working. */
function Notices({ notices }: { notices: readonly Notice[] }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Preserve list semantics in Safari when list markers are hidden.
    <ul role="list" aria-label="Notices" className="space-y-2">
      {notices.map((notice) => (
        <li
          key={notice.id}
          className={`flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm/6 ring-1 ${notice.level === "error" ? "bg-rose-400/8 text-rose-100 ring-rose-300/25" : "bg-amber-400/8 text-amber-100 ring-amber-300/25"}`}
        >
          <ExclamationTriangleIcon aria-hidden="true" className="mt-1 size-4 shrink-0" />
          {notice.text}
        </li>
      ))}
    </ul>
  );
}

/** The page's shape while the site loads: still, so it does not read as another spinner. */
function SitePageSkeleton() {
  const block = "block rounded-md bg-white/6";
  return (
    <div className="min-h-screen">
      <AppHeader />
      <main aria-busy="true">
        <p role="status" className="sr-only">
          Loading site
        </p>
        <div className="border-b border-white/6">
          <div className="mx-auto max-w-6xl px-4 pt-2 pb-7 sm:px-6 sm:pt-4 sm:pb-9 lg:px-8">
            <span className={`${block} h-4 w-20`} />
            <div className="mt-5 flex items-start gap-4">
              <span className={`${block} size-12 rounded-xl sm:size-14`} />
              <div className="space-y-2.5 pt-1">
                <span className={`${block} h-7 w-56`} />
                <span className={`${block} h-4 w-40 bg-white/4`} />
              </div>
            </div>
          </div>
        </div>
        <div className="mx-auto grid max-w-6xl items-start gap-5 px-4 py-6 sm:px-6 sm:py-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:px-8">
          <div className="panel h-[26rem] lg:h-[34rem]" />
          <div className="space-y-5">
            <div className="panel h-64" />
            <div className="panel h-36" />
          </div>
        </div>
      </main>
    </div>
  );
}

function emptyToolsMessage(status: SiteStatus) {
  if (status === "running") return "Tools show up here as they pass their tests.";
  if (status === "blocked") return "No tools, because this site does not allow crawling.";
  if (status === "failed") return "The crawl stopped before any tools passed their tests.";
  return "No tools are available for this site.";
}

function SiteNotFound() {
  return (
    <div className="min-h-screen">
      <AppHeader />
      <main className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center sm:px-6 lg:px-8">
        <p
          aria-hidden="true"
          className="font-display text-[6rem]/none font-bold text-ink-800 select-none sm:text-[9rem]/none"
        >
          404
        </p>
        <h1 className="-mt-4 font-display text-3xl font-medium tracking-tight text-ink-50 sm:-mt-6 sm:text-4xl">
          Site not found
        </h1>
        <Link
          to="/"
          className="mt-8 inline-flex rounded-xl bg-phosphor-300 px-5 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-phosphor-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor-300"
        >
          Back to all sites
        </Link>
      </main>
    </div>
  );
}
