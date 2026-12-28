import { useEffect, useRef, useState, type FormEvent } from "react";
import { encode as encodeQr } from "uqr";
import { navigate } from "../lib/navigate";
import { Alert } from "../portal/components/Alert";
import { StaffDataError } from "./api";
import { sendStaffChatMessage, type StaffChatReply } from "./chat-api";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  kind?: StaffChatReply["kind"] | "error";
  challenge?: StaffChatReply["challenge"];
  session?: StaffChatReply["session"];
  job?: StaffChatReply["job"];
};

const WELCOME_MESSAGE =
  "Hi! I can connect a customer by email or phone, verify their OTP and then start an application for them. Try:\n\n• connect customer rajshahi.jibon@gmail.com\n• connect customer 01700000000\n\nAfter the OTP is verified, tell me what to apply for, e.g. apply for Computer Operator at https://example.com/apply";

function nextMessageId(counter: number): string {
  return `chat-message-${counter}`;
}

function SparkleIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M12 2.5l1.9 5.4 5.6 2.1-5.6 2.1L12 17.5l-1.9-5.4L4.5 10l5.6-2.1L12 2.5z"
        fill="currentColor"
      />
      <path
        d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z"
        fill="currentColor"
        opacity="0.7"
      />
    </svg>
  );
}

function ChatUploadQr({ value }: { value: string }) {
  let qr: ReturnType<typeof encodeQr>;
  try {
    qr = encodeQr(value, { ecc: "M", border: 2 });
  } catch {
    return null;
  }
  const segments: string[] = [];
  for (let y = 0; y < qr.data.length; y += 1) {
    const row = qr.data[y]!;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x]) segments.push(`M${x} ${y}h1v1h-1z`);
    }
  }
  return (
    <svg
      role="img"
      aria-label="Document upload QR code"
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      className="h-32 w-32 shrink-0 rounded-xl border border-amber-200 bg-white p-1.5"
      shapeRendering="crispEdges"
    >
      <rect width={qr.size} height={qr.size} fill="#ffffff" />
      <path d={segments.join("")} fill="#0f172a" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-5 w-5">
      <path
        d="M4.5 12l15-7-4.2 15-3.1-5.8L4.5 12z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function StaffChatPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: "chat-welcome", role: "assistant", text: WELCOME_MESSAGE, kind: "info" },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingChallengeId, setPendingChallengeId] = useState<string | null>(null);
  const [lastJobId, setLastJobId] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<NonNullable<StaffChatReply["session"]> | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const counterRef = useRef(1);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = scrollRef.current;
    if (node !== null) {
      node.scrollTop = node.scrollHeight;
    }
  }, [messages, busy]);

  const pushMessage = (message: Omit<ChatMessage, "id">) => {
    const id = nextMessageId(counterRef.current++);
    setMessages((current) => [...current, { ...message, id }]);
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (text.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    pushMessage({ role: "user", text });
    setInput("");
    try {
      const reply = await sendStaffChatMessage(text, {
        ...(pendingChallengeId === null ? {} : { challengeId: pendingChallengeId }),
        ...(activeSession === null ? {} : { sessionId: activeSession.id }),
        ...(lastJobId === null ? {} : { jobId: lastJobId }),
      });
      pushMessage({
        role: "assistant",
        text: reply.reply,
        kind: reply.kind,
        ...(reply.challenge === undefined ? {} : { challenge: reply.challenge }),
        ...(reply.session === undefined ? {} : { session: reply.session }),
        ...(reply.job === undefined ? {} : { job: reply.job }),
      });
      if (reply.challenge !== undefined) {
        setPendingChallengeId(reply.challenge.id);
      }
      if (reply.session !== undefined) {
        setActiveSession(reply.session);
        setPendingChallengeId(null);
        setLastJobId(null);
      }
      if (reply.job !== undefined) {
        setLastJobId(reply.job.id);
      }
    } catch (sendError) {
      const message =
        sendError instanceof StaffDataError
          ? sendError.message
          : "Something went wrong. Please try again.";
      setError(message);
      pushMessage({ role: "assistant", text: message, kind: "error" });
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(input);
  };

  const placeholder =
    pendingChallengeId !== null
      ? "Enter the 6-digit OTP from the customer..."
      : activeSession !== null
        ? "Message FormPilot — e.g. apply for Computer Operator at https://..."
        : "Message FormPilot — connect customer by email or phone...";

  return (
    <div className="overflow-hidden rounded-[28px] border border-slate-200/80 bg-white shadow-[0_24px_70px_-34px_rgba(15,23,42,0.45)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-slate-50 via-white to-blue-50/70 px-5 py-4 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-lg shadow-blue-900/20">
            <SparkleIcon className="h-5 w-5" />
            <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500" />
          </div>
          <div>
            <p className="text-base font-semibold tracking-tight text-slate-950">FormPilot Chat</p>
            <p className="text-xs text-slate-500">
              Connect customers, verify OTP and run applications in plain language
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          AI assistant online
        </span>
      </div>

      <div className="px-4 pt-4 sm:px-6">
        {activeSession === null ? null : (
          <div className="mb-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 px-4 py-3 text-sm text-emerald-950">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600/10 text-sm font-bold text-emerald-700">
                  {activeSession.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <p className="font-semibold">Connected: {activeSession.displayName}</p>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    {[activeSession.email, activeSession.phone].filter(Boolean).join(" · ") ||
                      activeSession.customerId}
                  </p>
                </div>
              </div>
              <span className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-xs font-medium text-emerald-800">
                {Math.round(activeSession.expiresInSeconds / 60)} min access · expires{" "}
                {new Date(activeSession.expiresAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </div>
          </div>
        )}

        {pendingChallengeId === null ? null : (
          <div className="mb-3 flex items-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
              6
            </span>
            OTP pending — ask the customer for the 6-digit code and send it here.
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        className="max-h-[56vh] min-h-[440px] space-y-5 overflow-y-auto bg-[#f8fafc] px-4 py-6 sm:px-6"
        aria-label="Chat messages"
        aria-live="polite"
      >
        {messages.map((message) =>
          message.role === "user" ? (
            <div key={message.id} className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-br-md bg-gradient-to-br from-slate-900 to-slate-800 px-4 py-3 text-sm leading-6 text-white shadow-sm">
                <p className="whitespace-pre-wrap break-words">{message.text}</p>
              </div>
            </div>
          ) : (
            <div key={message.id} className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-sm ${
                  message.kind === "error"
                    ? "bg-gradient-to-br from-rose-500 to-rose-600"
                    : "bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600"
                }`}
              >
                <SparkleIcon className="h-4 w-4" />
              </div>
              <div
                className={`max-w-[85%] rounded-2xl rounded-tl-sm border px-4 py-3 text-sm leading-7 shadow-sm ${
                  message.kind === "error"
                    ? "border-rose-200 bg-rose-50 text-rose-900"
                    : "border-slate-200 bg-white text-slate-700"
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{message.text}</p>

                {message.challenge === undefined ? null : (
                  <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs leading-5 text-blue-900">
                    OTP sent via {message.challenge.channel} to{" "}
                    <strong>{message.challenge.maskedDestination}</strong>. Expires{" "}
                    {new Date(message.challenge.expiresAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    .
                  </div>
                )}

                {message.session === undefined ? null : (
                  <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs leading-5 text-emerald-900">
                    Customer connected for {Math.round(message.session.expiresInSeconds / 60)}{" "}
                    minutes. You can now ask me to apply for them.
                  </div>
                )}

                {message.job === undefined ? null : (
                  <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs leading-5 text-slate-700">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">{message.job.title}</p>
                      <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-blue-800">
                        {message.job.status}
                      </span>
                    </div>
                    <p className="break-words text-slate-600">{message.job.instruction}</p>
                    {message.job.documentRequest === undefined ? null : (
                      <div className="flex flex-wrap items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                        <ChatUploadQr value={message.job.documentRequest.url} />
                        <div className="min-w-[12rem] flex-1 space-y-1.5">
                          <p className="text-xs font-semibold text-amber-900">
                            Missing document — customer upload
                          </p>
                          <p className="text-[11px] leading-5 text-amber-800">
                            Ask the customer to scan this QR or open the link before it expires at{" "}
                            {new Date(message.job.documentRequest.expiresAt).toLocaleTimeString(
                              [],
                              {
                                hour: "2-digit",
                                minute: "2-digit",
                              },
                            )}
                            . Type <span className="font-semibold">status</span> after they upload.
                          </p>
                          <a
                            href={message.job.documentRequest.url}
                            target="_blank"
                            rel="noreferrer"
                            className="block break-all text-[11px] font-medium text-blue-700 underline"
                          >
                            {message.job.documentRequest.url}
                          </a>
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {message.job.canAdvance === true ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void sendMessage("advance")}
                          className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                        >
                          Advance job
                        </button>
                      ) : null}
                      {message.job.canApprove === true ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void sendMessage("approve")}
                          className="inline-flex min-h-9 items-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Approve &amp; Submit
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => navigate("/app/autopilot")}
                        className="inline-flex min-h-9 items-center rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
                      >
                        Open Autopilot
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ),
        )}

        {busy ? (
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-sm">
              <SparkleIcon className="h-4 w-4" />
            </div>
            <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-4 py-3.5 shadow-sm">
              <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.2s]" />
              <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.1s]" />
              <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400" />
            </div>
          </div>
        ) : null}
      </div>

      {error === null ? null : (
        <div className="px-4 pt-3 sm:px-6">
          <Alert variant="error" title="Chat">
            {error}
          </Alert>
        </div>
      )}

      <form
        className="border-t border-slate-100 bg-white px-4 py-4 sm:px-6"
        onSubmit={handleSubmit}
      >
        <div className="mb-3 flex flex-wrap gap-2">
          {[
            { label: "Connect by email", value: "connect customer " },
            { label: "Connect by phone", value: "connect customer 01" },
            { label: "Apply for a role", value: "apply for " },
            { label: "Check status", value: "status" },
            { label: "Verify site", value: "site check " },
            { label: "Settings", value: "settings" },
          ].map((suggestion) => (
            <button
              key={suggestion.label}
              type="button"
              className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:bg-white hover:text-slate-900 disabled:opacity-50"
              onClick={() => {
                setInput(suggestion.value);
                inputRef.current?.focus();
              }}
              disabled={busy}
            >
              {suggestion.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <label htmlFor="staff-chat-input" className="sr-only">
            Message
          </label>
          <textarea
            id="staff-chat-input"
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void sendMessage(input);
              }
            }}
            rows={3}
            maxLength={2000}
            disabled={busy}
            placeholder={placeholder}
            className="w-full resize-none rounded-2xl border border-slate-300 bg-white py-3 pl-4 pr-16 text-sm leading-6 text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:opacity-60"
          />
          <button
            type="submit"
            aria-label="Send"
            disabled={busy || input.trim().length === 0}
            className="absolute bottom-3 right-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 to-blue-900 text-white shadow-md transition hover:from-slate-800 hover:to-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SendIcon />
          </button>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">
          Enter to send · Shift+Enter for a new line · OTP codes are never stored or logged
        </p>
      </form>
    </div>
  );
}
