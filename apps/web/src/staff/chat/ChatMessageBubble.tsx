import { ChatMarkdown } from "./ChatMarkdown";
import { JobCard, OtpCard, SessionCard } from "./ChatCards";
import { CheckIcon, CopyIcon, SparkleIcon } from "./chat-icons";
import type { ChatMessage } from "./chat-utils";

type ChatMessageBubbleProps = {
  message: ChatMessage;
  copied: boolean;
  busy: boolean;
  onCopy: (id: string, text: string) => void;
  onSend: (text: string) => void;
};

export function ChatMessageBubble({
  message,
  copied,
  busy,
  onCopy,
  onSend,
}: ChatMessageBubbleProps) {
  if (message.role === "user") {
    return (
      <div className="chat-message-in flex justify-end">
        <div className="flex max-w-[88%] flex-col items-end gap-1 sm:max-w-[78%]">
          <div className="rounded-[18px] rounded-br-md bg-gradient-to-br from-slate-900 to-blue-900 px-4 py-2.5 text-sm leading-6 text-white shadow-[0_10px_24px_-16px_rgba(15,23,42,0.7)]">
            <p className="whitespace-pre-wrap break-words">{message.text}</p>
          </div>
          <div className="flex items-center gap-2 pr-1 text-[10px] text-slate-400">
            <span className="tabular-nums">{message.at}</span>
            <button
              type="button"
              aria-label={`Copy message ${message.id}`}
              onClick={() => onCopy(message.id, message.text)}
              className="rounded-md px-1 py-0.5 font-medium text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200"
            >
              {copied ? "Copied ✓" : "Copy"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isError = message.kind === "error";
  const waiting = message.streaming === true && message.text.length === 0;

  return (
    <div className="chat-message-in flex items-start gap-2.5 sm:gap-3">
      <div
        aria-hidden="true"
        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-sm ${
          isError
            ? "bg-gradient-to-br from-rose-500 to-rose-600"
            : "bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600"
        }`}
      >
        <SparkleIcon className="h-4 w-4" />
      </div>
      <div
        className={`group min-w-0 max-w-[calc(100%-2.6rem)] rounded-[18px] rounded-tl-md border px-4 py-3 text-sm leading-7 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-24px_rgba(15,23,42,0.5)] sm:max-w-[82%] ${
          isError
            ? "border-rose-200/80 bg-rose-50 text-rose-900"
            : "border-slate-200/80 bg-white text-slate-700"
        }`}
      >
        {waiting ? (
          <span className="inline-flex items-center gap-1.5 py-0.5" aria-hidden="true">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400 [animation-delay:300ms]" />
          </span>
        ) : (
          <ChatMarkdown text={message.text} />
        )}
        {message.streaming === true && message.text.length > 0 ? (
          <span
            aria-hidden="true"
            className="chat-stream-cursor ml-0.5 inline-block h-4 w-[3px] translate-y-0.5 rounded-full bg-blue-500 align-middle"
          />
        ) : null}

        {message.challenge === undefined ? null : <OtpCard challenge={message.challenge} />}
        {message.session === undefined ? null : <SessionCard session={message.session} />}
        {message.job === undefined ? null : (
          <JobCard job={message.job} busy={busy} onSend={onSend} />
        )}

        <div className="mt-2 flex items-center justify-between gap-3 text-[10px] text-slate-400">
          <span className="tabular-nums">{message.at}</span>
          <button
            type="button"
            aria-label={`Copy message ${message.id}`}
            onClick={() => onCopy(message.id, message.text)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-slate-400 opacity-0 transition hover:bg-slate-100 hover:text-slate-600 focus:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200 group-hover:opacity-100"
          >
            {copied ? (
              <>
                <CheckIcon className="h-3 w-3" /> Copied
              </>
            ) : (
              <>
                <CopyIcon className="h-3 w-3" /> Copy
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
