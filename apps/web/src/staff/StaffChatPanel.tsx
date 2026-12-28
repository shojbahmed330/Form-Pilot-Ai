import { useRef, useState, type FormEvent } from "react";
import { navigate } from "../lib/navigate";
import { Alert } from "../portal/components/Alert";
import { Button } from "../portal/components/Button";
import { PortalCard } from "../portal/components/PortalCard";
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

export function StaffChatPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: "chat-welcome", role: "assistant", text: WELCOME_MESSAGE, kind: "info" },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingChallengeId, setPendingChallengeId] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<NonNullable<StaffChatReply["session"]> | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const counterRef = useRef(1);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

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

  return (
    <div className="space-y-4">
      <PortalCard
        title="Operator chat"
        description="Connect a customer with OTP and start an application in plain language."
      >
        {activeSession === null ? null : (
          <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold">Connected: {activeSession.displayName}</p>
                <p className="mt-1 text-xs text-emerald-800">
                  {[activeSession.email, activeSession.phone].filter(Boolean).join(" · ") ||
                    activeSession.customerId}
                </p>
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
          <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            OTP pending — ask the customer for the 6-digit code and send it here.
          </div>
        )}

        <div
          className="max-h-[28rem] space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-3"
          aria-label="Chat messages"
          aria-live="polite"
        >
          {messages.map((message) => (
            <div
              key={message.id}
              className={
                message.role === "user"
                  ? "ml-8 rounded-2xl rounded-br-md bg-navy-900 px-4 py-2.5 text-sm leading-6 text-white"
                  : message.kind === "error"
                    ? "mr-8 rounded-2xl rounded-bl-md border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm leading-6 text-rose-900"
                    : "mr-8 rounded-2xl rounded-bl-md border border-slate-200 bg-white px-4 py-2.5 text-sm leading-6 text-slate-800 shadow-sm"
              }
            >
              <p className="whitespace-pre-wrap break-words">{message.text}</p>

              {message.challenge === undefined ? null : (
                <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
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
                <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                  Customer connected for {Math.round(message.session.expiresInSeconds / 60)}{" "}
                  minutes. You can now ask me to apply for them.
                </div>
              )}

              {message.job === undefined ? null : (
                <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
                  <p className="font-semibold text-slate-900">{message.job.title}</p>
                  <p>
                    Status: <span className="font-medium">{message.job.status}</span>
                  </p>
                  <p className="break-words text-slate-600">{message.job.instruction}</p>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => navigate("/app/autopilot")}
                  >
                    Open Autopilot
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>

        {error === null ? null : (
          <Alert variant="error" title="Chat">
            {error}
          </Alert>
        )}

        <form className="mt-4 space-y-3" onSubmit={handleSubmit}>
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
            placeholder={
              pendingChallengeId === null
                ? activeSession === null
                  ? "Type: connect customer email or phone..."
                  : "Type: apply for Computer Operator at https://..."
                : "Enter the 6-digit OTP from the customer..."
            }
            className="w-full resize-y rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-100 disabled:opacity-60"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                onClick={() => setInput("connect customer ")}
                disabled={busy}
              >
                Connect customer
              </button>
              <button
                type="button"
                className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                onClick={() => setInput("apply for ")}
                disabled={busy}
              >
                Apply for a role
              </button>
            </div>
            <Button type="submit" variant="portal" loading={busy} disabled={busy}>
              Send
            </Button>
          </div>
        </form>
      </PortalCard>
    </div>
  );
}
