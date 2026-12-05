import {
  ChatBubbleLeftRightIcon,
  LockClosedIcon,
  PaperAirplaneIcon,
  UserIcon,
} from "@heroicons/react/20/solid";
import type { FormEventHandler, Ref } from "react";
import type { ApprovalDecision, ChatMessage, ToolApproval } from "../types";
import { Badge } from "./badge";

interface ChatPanelProps {
  messages: readonly ChatMessage[];
  pendingApproval: ToolApproval | null;
  busy: boolean;
  error: string | null;
  onSubmit: FormEventHandler<HTMLFormElement>;
  messageInputRef: Ref<HTMLTextAreaElement>;
  onApproval: (id: string, decision: ApprovalDecision) => void;
}

function ApprovalCard({
  approval,
  busy,
  onApproval,
}: {
  approval: ToolApproval;
  busy: boolean;
  onApproval: ChatPanelProps["onApproval"];
}) {
  return (
    <div className="mt-4 rounded-lg bg-amber-50 p-3.5 ring-1 ring-amber-200 ring-inset sm:p-4">
      <div className="flex items-start gap-2.5">
        <LockClosedIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-amber-800" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-amber-950">Approval required</h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <code className="text-xs font-semibold wrap-anywhere text-amber-950">{approval.toolName}</code>
            <Badge label="Write" tone="amber" />
          </div>
          <p className="mt-1 text-sm/6 text-amber-950">{approval.description}</p>
          <code className="mt-2 block rounded bg-white p-2 text-xs wrap-anywhere whitespace-pre-wrap text-amber-950">
            {approval.inputText}
          </code>
          {approval.staleNote && <p className="mt-2 text-sm text-amber-950">{approval.staleNote}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onApproval(approval.id, "approve")}
              className="rounded-md bg-amber-900 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900 disabled:opacity-60"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onApproval(approval.id, "deny")}
              className="rounded-md bg-white px-3 py-2 text-sm font-semibold text-amber-950 inset-ring inset-ring-amber-900/25 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900 disabled:opacity-60"
            >
              Deny
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ChatPanel({
  messages,
  pendingApproval,
  busy,
  error,
  messageInputRef,
  onSubmit,
  onApproval,
}: ChatPanelProps) {
  return (
    <section aria-labelledby="chat-heading" className="rounded-xl bg-white shadow-xs ring-1 ring-slate-200">
      <div className="border-b border-slate-200 px-4 py-5 sm:px-6">
        <h2 id="chat-heading" className="flex items-center gap-2 text-base font-semibold text-slate-950">
          <ChatBubbleLeftRightIcon aria-hidden="true" className="size-5 text-teal-700" />
          Chat with this site
        </h2>
      </div>
      <div className="px-4 py-5 sm:px-6">
        <div role="log" aria-label="Chat messages">
          {messages.length ? (
            // biome-ignore lint/a11y/noRedundantRoles: Preserve list semantics in Safari when list markers are hidden.
            <ol role="list" className="space-y-3">
              {messages.map((message) => {
                const isUser = message.role === "user";
                const Icon = isUser ? UserIcon : ChatBubbleLeftRightIcon;
                return (
                  <li key={message.id} className="flex items-start gap-2.5">
                    <span
                      className={`mt-1 flex size-7 shrink-0 items-center justify-center rounded-full ${isUser ? "bg-slate-100 text-slate-700" : "bg-teal-50 text-teal-800"}`}
                    >
                      <Icon aria-hidden="true" className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1 rounded-lg p-3 ring-1 ring-slate-200 ring-inset">
                      <p className="text-xs font-semibold text-slate-900">{isUser ? "You" : "Agentify"}</p>
                      <p className="mt-1 text-sm/6 wrap-anywhere whitespace-pre-wrap text-slate-700">
                        {message.text}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-sm text-slate-600">Send a message to start the conversation.</p>
          )}
        </div>
        {pendingApproval && (
          <ApprovalCard
            key={pendingApproval.id}
            approval={pendingApproval}
            busy={busy}
            onApproval={onApproval}
          />
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-rose-700">
            {error}
          </p>
        )}
      </div>
      <form onSubmit={onSubmit} className="border-t border-slate-200 px-4 py-4 sm:px-6">
        <label htmlFor="chat-message" className="block text-sm font-medium text-slate-900">
          Message
        </label>
        <div className="relative mt-1.5 rounded-lg pb-12 outline-1 -outline-offset-1 outline-slate-300 focus-within:outline-2 focus-within:outline-teal-700">
          <textarea
            id="chat-message"
            ref={messageInputRef}
            name="message"
            rows={2}
            required
            placeholder="Ask about this site or its tools"
            className="block w-full resize-y rounded-lg bg-transparent px-3 py-2 text-base text-slate-950 outline-none placeholder:text-slate-500 sm:text-sm/6"
          />
          <div className="absolute inset-x-0 bottom-0 flex justify-end px-2 py-1.5">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60"
            >
              Send
              <PaperAirplaneIcon aria-hidden="true" className="size-4" />
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
