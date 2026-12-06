import { ArrowUpIcon, LockClosedIcon } from "@heroicons/react/16/solid";
import {
  type FormEventHandler,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  useEffect,
  useRef,
} from "react";
import type { ApprovalDecision, ChatMessage, ToolApproval } from "../types";
import { Badge } from "./badge";
import { LogoMark } from "./logo";

interface ChatPanelProps {
  messages: readonly ChatMessage[];
  pendingApproval: ToolApproval | null;
  busy: boolean;
  error: string | null;
  onSubmit: FormEventHandler<HTMLFormElement>;
  messageInputRef: Ref<HTMLTextAreaElement>;
  onApproval: (id: string, decision: ApprovalDecision) => void;
}

const starters = ["What can you do on this site?", "Which tools do you have?", "Search the site for me"];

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
    <div className="mt-5 animate-pop overflow-hidden rounded-2xl bg-amber-400/6 ring-1 ring-amber-300/30 shadow-[0_0_48px_-12px_oklch(0.83_0.16_80/0.35)]">
      <div aria-hidden="true" className="h-1.5 animate-hazard hazard-stripes opacity-80" />
      <div className="flex items-start gap-3 p-4 sm:p-5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-300 text-ink-950">
          <LockClosedIcon aria-hidden="true" className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-amber-100">Approval required</h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <code className="font-mono text-xs font-semibold wrap-anywhere text-amber-50">
              {approval.toolName}
            </code>
            <Badge label="Write" tone="amber" />
          </div>
          <p className="mt-2 text-sm/6 text-amber-100/80">{approval.description}</p>
          <code className="mt-3 block rounded-lg bg-ink-950/80 p-3 font-mono text-xs/5 wrap-anywhere whitespace-pre-wrap text-amber-100 ring-1 ring-white/6">
            {approval.inputText}
          </code>
          {approval.staleNote && <p className="mt-2 text-sm text-amber-200">{approval.staleNote}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onApproval(approval.id, "approve")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-300 px-4 py-2 text-sm font-semibold text-ink-950 shadow-[inset_0_1px_0_oklch(1_0_0/0.4)] transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-[0.98] disabled:opacity-60"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onApproval(approval.id, "deny")}
              className="rounded-lg bg-white/5 px-4 py-2 text-sm font-semibold text-amber-100 ring-1 ring-white/12 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-[0.98] disabled:opacity-60"
            >
              Deny
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TypingBubble() {
  return (
    <li aria-hidden="true" className="flex animate-fade items-end gap-2.5">
      <LogoMark className="size-7 shrink-0 text-ink-950" />
      <span className="flex gap-1 rounded-2xl rounded-bl-md bg-ink-800 px-4 py-3.5 ring-1 ring-white/8">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-1.5 animate-typing rounded-full bg-phosphor-300"
            style={{ animationDelay: `${i * 150}ms` }}
          />
        ))}
      </span>
    </li>
  );
}

/** Enter sends; Shift+Enter adds a line. */
function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}

/** Put a starter prompt in the composer, ready to edit or send. */
function fillStarter(event: MouseEvent<HTMLButtonElement>) {
  const field = event.currentTarget.form?.elements.namedItem("message");
  if (!(field instanceof HTMLTextAreaElement)) return;
  field.value = event.currentTarget.value;
  field.focus();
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
  const log = useRef<HTMLDivElement>(null);
  const last = messages.at(-1);
  const thinking = busy && (!last || last.role === "user");

  // Keep the newest message in view as the conversation grows or streams.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Scroll whenever the visible conversation changes.
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, last?.text, thinking, pendingApproval?.id]);

  return (
    <section aria-labelledby="chat-heading" className="panel flex flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-white/6 px-5 py-4 sm:px-6">
        <h2 id="chat-heading" className="text-base font-semibold text-ink-50">
          Chat with this site
        </h2>
      </div>
      <div ref={log} className="h-[26rem] overflow-y-auto overscroll-contain px-5 py-5 sm:px-6 lg:h-[34rem]">
        <div
          role="log"
          aria-label="Chat messages"
          className={messages.length || thinking ? undefined : "flex min-h-full items-center justify-center"}
        >
          {messages.length || thinking ? (
            // biome-ignore lint/a11y/noRedundantRoles: Preserve list semantics in Safari when list markers are hidden.
            <ol role="list" className="space-y-4">
              {messages.map((message) => {
                const isUser = message.role === "user";
                return (
                  <li
                    key={message.id}
                    className={`flex animate-rise items-end gap-2.5 ${isUser ? "flex-row-reverse" : ""}`}
                  >
                    {isUser ? (
                      <span
                        aria-hidden="true"
                        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white/8 font-mono text-[10px] font-semibold text-ink-200 ring-1 ring-white/10"
                      >
                        YOU
                      </span>
                    ) : (
                      <LogoMark className="size-7 shrink-0 text-ink-950" />
                    )}
                    <div
                      className={`max-w-[85%] min-w-0 rounded-2xl px-4 py-2.5 ${isUser ? "rounded-br-md bg-phosphor-300/12 ring-1 ring-phosphor-300/20" : "rounded-bl-md bg-ink-800 ring-1 ring-white/8"}`}
                    >
                      <p className="sr-only">{isUser ? "You" : "Agentify"}</p>
                      <p
                        className={`text-sm/6 wrap-anywhere whitespace-pre-wrap ${isUser ? "text-ink-50" : "text-ink-200"}`}
                      >
                        {message.text}
                      </p>
                    </div>
                  </li>
                );
              })}
              {thinking && <TypingBubble />}
            </ol>
          ) : (
            <div className="flex max-w-sm flex-col items-center px-4 text-center">
              <LogoMark className="size-11 text-ink-950" />
              <p className="mt-4 text-sm font-medium text-ink-100">
                Send a message to start the conversation.
              </p>
              <p className="mt-1 text-sm/6 text-ink-400">
                Ask what this site offers, or have Agentify use its tools for you. Anything that changes the
                site waits for your approval.
              </p>
            </div>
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
          <p
            role="alert"
            className="mt-4 rounded-lg bg-rose-400/10 px-3 py-2 text-sm text-rose-200 ring-1 ring-rose-300/25"
          >
            {error}
          </p>
        )}
      </div>
      <form onSubmit={onSubmit} className="border-t border-white/6 bg-ink-950/40 px-5 py-4 sm:px-6">
        {messages.length === 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {starters.map((starter) => (
              <button
                key={starter}
                type="button"
                value={starter}
                onClick={fillStarter}
                className="rounded-full bg-white/4 px-3 py-1 text-xs text-ink-300 ring-1 ring-white/10 transition hover:bg-phosphor-300/10 hover:text-phosphor-200 hover:ring-phosphor-300/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor-300"
              >
                {starter}
              </button>
            ))}
          </div>
        )}
        <label htmlFor="chat-message" className="sr-only">
          Message
        </label>
        <div className="relative rounded-2xl bg-ink-900 ring-1 ring-white/10 transition-shadow focus-within:shadow-[0_0_0_1px_var(--color-phosphor-300),0_0_32px_-8px_oklch(0.89_0.18_134/0.4)]">
          <textarea
            id="chat-message"
            ref={messageInputRef}
            name="message"
            rows={2}
            required
            placeholder="Ask about this site or its tools"
            onKeyDown={submitOnEnter}
            className="block max-h-48 w-full field-sizing-content resize-none bg-transparent px-4 pt-3 pb-14 text-base text-ink-50 outline-none placeholder:text-ink-500 sm:text-sm/6"
          />
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-end gap-3 px-2.5 py-2 sm:justify-between">
            <span className="hidden pl-1.5 font-mono text-[10px] text-ink-500 sm:inline">
              <kbd className="font-mono">Enter</kbd> to send, <kbd className="font-mono">Shift+Enter</kbd> for
              a line
            </span>
            <button
              type="submit"
              disabled={busy}
              className="group inline-flex items-center gap-1.5 rounded-xl bg-phosphor-300 py-2 pr-2.5 pl-3.5 text-sm font-semibold text-ink-950 shadow-[inset_0_1px_0_oklch(1_0_0/0.5)] transition hover:bg-phosphor-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-phosphor-300 active:scale-[0.97] disabled:opacity-60"
            >
              Send
              {busy ? (
                <span
                  aria-hidden="true"
                  className="size-4 animate-spin-slow rounded-full border-2 border-ink-950/25 border-t-ink-950"
                />
              ) : (
                <ArrowUpIcon
                  aria-hidden="true"
                  className="size-4 transition-transform group-hover:-translate-y-0.5"
                />
              )}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
