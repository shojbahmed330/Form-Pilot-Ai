import { useEffect, useRef, useState } from "react";
import { ChatMessageBubble } from "./ChatMessageBubble";
import { ChatWelcome } from "./ChatWelcome";
import { ArrowDownIcon, SparkleIcon } from "./chat-icons";
import type { ChatMessage } from "./chat-utils";

type ChatMessagesProps = {
  messages: ChatMessage[];
  busy: boolean;
  userName: string;
  copiedId: string | null;
  onCopy: (id: string, text: string) => void;
  onSend: (text: string) => void;
  onChoosePrompt: (value: string) => void;
  resetKey: string;
  scrollSignal: number;
};

const SCROLL_BOTTOM_THRESHOLD = 80;

function TypingIndicator() {
  return (
    <div className="chat-message-in flex items-start gap-2.5 sm:gap-3">
      <div
        aria-hidden="true"
        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-sm"
      >
        <SparkleIcon className="h-4 w-4" />
      </div>
      <div className="flex items-center gap-1.5 rounded-[18px] rounded-tl-md border border-slate-200/80 bg-white px-4 py-4 shadow-sm">
        <span className="sr-only">FormPilot is thinking</span>
        <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.2s]" />
        <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.1s]" />
        <span className="h-2 w-2 animate-bounce rounded-full bg-slate-300" />
      </div>
    </div>
  );
}

export function ChatMessages({
  messages,
  busy,
  userName,
  copiedId,
  onCopy,
  onSend,
  onChoosePrompt,
  resetKey,
  scrollSignal,
}: ChatMessagesProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const lastSignalRef = useRef(scrollSignal);
  const [showJump, setShowJump] = useState(false);

  const showWelcome = messages.length === 1 && messages[0]?.id === "chat-welcome";
  const visibleMessages = showWelcome
    ? []
    : messages.filter((message) => message.id !== "chat-welcome");
  const streaming = messages.some((message) => message.streaming === true);

  useEffect(() => {
    atBottomRef.current = true;
    setShowJump(false);
    const node = scrollRef.current;
    if (node !== null) node.scrollTop = node.scrollHeight;
  }, [resetKey]);

  useEffect(() => {
    if (scrollSignal !== lastSignalRef.current) {
      lastSignalRef.current = scrollSignal;
      atBottomRef.current = true;
      setShowJump(false);
    }
    if (!atBottomRef.current) return;
    const node = scrollRef.current;
    if (node !== null) node.scrollTop = node.scrollHeight;
  }, [messages, busy, scrollSignal]);

  const handleScroll = () => {
    const node = scrollRef.current;
    if (node === null) return;
    const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
    const nearBottom = distance < SCROLL_BOTTOM_THRESHOLD;
    atBottomRef.current = nearBottom;
    setShowJump(!nearBottom && !showWelcome);
  };

  const jumpToLatest = () => {
    atBottomRef.current = true;
    setShowJump(false);
    const node = scrollRef.current;
    if (node === null) return;
    if (typeof node.scrollTo === "function") {
      node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
    } else {
      node.scrollTop = node.scrollHeight;
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="chat-scroll min-h-0 flex-1 overflow-y-auto bg-[#f8fafc]"
        role="log"
        aria-label="Chat messages"
        aria-live="polite"
        aria-busy={busy}
      >
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 py-6 sm:px-6">
          {showWelcome ? (
            <ChatWelcome userName={userName} onChoosePrompt={onChoosePrompt} />
          ) : (
            <div className="flex flex-col gap-5">
              {visibleMessages.map((message) => (
                <ChatMessageBubble
                  key={message.id}
                  message={message}
                  copied={copiedId === message.id}
                  busy={busy}
                  onCopy={onCopy}
                  onSend={onSend}
                />
              ))}
              {busy && !streaming ? <TypingIndicator /> : null}
            </div>
          )}
        </div>
      </div>

      {showJump ? (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-4 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-[11px] font-semibold text-slate-600 shadow-lg shadow-slate-900/10 transition hover:border-blue-200 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
        >
          <ArrowDownIcon className="h-3.5 w-3.5" />
          Latest reply
        </button>
      ) : null}
    </div>
  );
}
