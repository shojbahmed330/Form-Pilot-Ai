import { useEffect, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { SendIcon, ShieldLockIcon } from "./chat-icons";
import type { ChatStarter } from "./chat-utils";

type ChatComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onSend: () => void;
  onClear: () => void;
  onChoosePrompt: (value: string) => void;
  busy: boolean;
  placeholder: string;
  starters: readonly ChatStarter[];
  inputRef: RefObject<HTMLTextAreaElement | null>;
};

const MAX_TEXTAREA_HEIGHT = 144;

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  onSend,
  onClear,
  onChoosePrompt,
  busy,
  placeholder,
  starters,
  inputRef,
}: ChatComposerProps) {
  useEffect(() => {
    const node = inputRef.current;
    if (node === null) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(Math.max(node.scrollHeight, 24), MAX_TEXTAREA_HEIGHT)}px`;
  }, [value, inputRef]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onSend();
    }
    if (event.key === "Escape") {
      onClear();
    }
  };

  return (
    <form
      className="shrink-0 border-t border-slate-200/70 bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:px-6"
      onSubmit={onSubmit}
    >
      <div className="mx-auto w-full max-w-3xl">
        <div
          className="chat-no-scrollbar -mx-1 mb-2.5 flex gap-2 overflow-x-auto px-1 pb-0.5"
          role="group"
          aria-label="Quick prompts"
        >
          {starters.map((starter) => (
            <button
              key={starter.key}
              type="button"
              disabled={busy}
              onClick={() => onChoosePrompt(starter.value)}
              className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-blue-200 hover:bg-white hover:text-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {starter.label}
            </button>
          ))}
        </div>

        <div className="relative rounded-[24px] border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),0_14px_34px_-24px_rgba(15,23,42,0.45)] transition focus-within:border-blue-300 focus-within:ring-4 focus-within:ring-blue-100/70">
          <label htmlFor="staff-chat-input" className="sr-only">
            Message
          </label>
          <textarea
            id="staff-chat-input"
            ref={inputRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            maxLength={2000}
            disabled={busy}
            aria-keyshortcuts="Control+K"
            placeholder={placeholder}
            className="chat-scroll block max-h-36 w-full resize-none bg-transparent py-3.5 pl-4 pr-14 text-sm leading-6 text-slate-900 outline-none placeholder:text-slate-400 disabled:opacity-60 sm:pl-5"
          />
          <button
            type="submit"
            aria-label="Send"
            disabled={busy || value.trim().length === 0}
            className="absolute bottom-2 right-2 inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-slate-900 via-blue-900 to-blue-800 text-white shadow-md shadow-blue-900/20 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-35 disabled:shadow-none"
          >
            <SendIcon className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 text-[11px] text-slate-400">
          <span>Enter to send · Shift+Enter for a new line · Ctrl/⌘+K to focus · Esc clears</span>
          <span className="inline-flex items-center gap-1">
            <ShieldLockIcon className="h-3 w-3" />
            OTP codes are never stored or logged
          </span>
        </p>
      </div>
    </form>
  );
}
