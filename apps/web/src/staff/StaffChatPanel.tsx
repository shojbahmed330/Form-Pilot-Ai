import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { encode as encodeQr } from "uqr";
import { navigate } from "../lib/navigate";
import { Alert } from "../portal/components/Alert";
import { StaffDataError } from "./api";
import {
  deleteStaffChatConversation,
  getStaffChatConversation,
  listStaffChatConversations,
  renameStaffChatConversation,
  sendStaffChatMessageStream,
  type StaffChatConversationSummary,
  type StaffChatReply,
  type StaffChatStoredMessage,
} from "./chat-api";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  kind?: StaffChatReply["kind"] | "error";
  streaming?: boolean;
  challenge?: StaffChatReply["challenge"];
  session?: StaffChatReply["session"];
  job?: StaffChatReply["job"];
};

const WELCOME_MESSAGE =
  "Hi! I can connect a customer by email or phone, verify their OTP and then start an application for them. Try:\n\n• connect customer rajshahi.jibon@gmail.com\n• connect customer 01700000000\n\nAfter the OTP is verified, tell me what to apply for, e.g. apply for Computer Operator at https://example.com/apply";

function nextMessageId(counter: number): string {
  return `chat-message-${counter}`;
}

function storedMessagesToChat(messages: StaffChatStoredMessage[]): ChatMessage[] {
  return messages.flatMap((message): ChatMessage[] => {
    if (message.role !== "user" && message.role !== "assistant") return [];
    const metadata = message.metadata;
    const challenge =
      typeof metadata.challenge === "object" && metadata.challenge !== null
        ? (metadata.challenge as NonNullable<StaffChatReply["challenge"]>)
        : undefined;
    const session =
      typeof metadata.session === "object" && metadata.session !== null
        ? (metadata.session as NonNullable<StaffChatReply["session"]>)
        : undefined;
    const job =
      typeof metadata.job === "object" && metadata.job !== null
        ? (metadata.job as NonNullable<StaffChatReply["job"]>)
        : undefined;
    const mapped: ChatMessage = {
      id: message.id,
      role: message.role,
      text: message.content,
      at: message.createdAt
        ? new Date(message.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })
        : "",
      ...(message.kind === "error" ? { kind: "error" as const } : {}),
      ...(message.kind !== null && message.kind !== "error"
        ? { kind: message.kind as NonNullable<ChatMessage["kind"]> }
        : {}),
      ...(challenge === undefined ? {} : { challenge }),
      ...(session === undefined ? {} : { session }),
      ...(job === undefined ? {} : { job }),
    };
    return [mapped];
  });
}

function welcomeMessage(): ChatMessage {
  return {
    id: "chat-welcome",
    role: "assistant",
    text: WELCOME_MESSAGE,
    at: nowLabel(),
    kind: "info",
  };
}

function nowLabel(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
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

function useCountdown(expiresAt: string | undefined): {
  seconds: number;
  label: string;
  expired: boolean;
} {
  const compute = useCallback(() => {
    if (expiresAt === undefined) return 0;
    const target = Date.parse(expiresAt);
    if (!Number.isFinite(target)) return 0;
    return Math.max(0, Math.ceil((target - Date.now()) / 1000));
  }, [expiresAt]);
  const [seconds, setSeconds] = useState(compute);
  useEffect(() => {
    setSeconds(compute());
    if (expiresAt === undefined) return;
    const timer = window.setInterval(() => setSeconds(compute()), 1000);
    return () => window.clearInterval(timer);
  }, [compute, expiresAt]);
  const safe = Math.max(0, seconds);
  return {
    seconds: safe,
    label: `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`,
    expired: safe <= 0,
  };
}

function CountdownLabel({ expiresAt }: { expiresAt: string }) {
  const countdown = useCountdown(expiresAt);
  return (
    <span
      className={countdown.expired ? "font-semibold text-rose-700" : "font-semibold tabular-nums"}
    >
      {countdown.expired ? "expired" : `${countdown.label} left`}
    </span>
  );
}

const JOB_STEPS = ["Discovery", "Requirements", "Filling", "Approval", "Submitted"] as const;

function jobStepIndex(status: string): number {
  if (status === "submitted" || status === "submitting") return 4;
  if (status === "awaiting_approval" || status === "awaiting_customer_approval") return 3;
  if (["filling", "ai_processing", "ready_for_submission"].includes(status)) return 2;
  if (
    [
      "requirements_discovered",
      "gap_analysis",
      "awaiting_documents",
      "documents_uploading",
      "documents_validating",
      "documents_scan_pending",
      "documents_ready",
      "awaiting_clarification",
    ].includes(status)
  ) {
    return 1;
  }
  return 0;
}

function JobTimeline({ status }: { status: string }) {
  const active = jobStepIndex(status);
  return (
    <ol className="flex items-center gap-1" aria-label="Job progress">
      {JOB_STEPS.map((step, index) => (
        <li key={step} className="flex min-w-0 flex-1 items-center gap-1">
          <div className="flex min-w-0 flex-col items-center gap-1">
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full border text-[9px] font-bold ${
                index < active
                  ? "border-emerald-500 bg-emerald-500 text-white"
                  : index === active
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-300 bg-white text-slate-400"
              }`}
            >
              {index < active ? "✓" : index + 1}
            </span>
            <span
              className={`truncate text-[9px] font-medium ${
                index === active
                  ? "text-blue-900"
                  : index < active
                    ? "text-emerald-700"
                    : "text-slate-400"
              }`}
            >
              {step}
            </span>
          </div>
          {index < JOB_STEPS.length - 1 ? (
            <span
              className={`mb-4 h-px flex-1 ${index < active ? "bg-emerald-400" : "bg-slate-200"}`}
            />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function JobCard({
  job,
  busy,
  onSend,
}: {
  job: NonNullable<StaffChatReply["job"]>;
  busy: boolean;
  onSend: (text: string) => void;
}) {
  const [confirmApprove, setConfirmApprove] = useState(false);
  const docCountdown = useCountdown(job.documentRequest?.expiresAt);
  return (
    <div className="mt-3 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs leading-5 text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900">{job.title}</p>
        <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-blue-800">
          {job.status}
        </span>
      </div>
      <JobTimeline status={job.status} />
      <p className="break-words text-slate-600">{job.instruction}</p>
      {job.documentRequest === undefined ? null : (
        <div className="flex flex-wrap items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <ChatUploadQr value={job.documentRequest.url} />
          <div className="min-w-[12rem] flex-1 space-y-1.5">
            <p className="text-xs font-semibold text-amber-900">
              Missing document — customer upload
            </p>
            <p className="text-[11px] leading-5 text-amber-800">
              {docCountdown.expired ? (
                <span className="font-semibold text-rose-700">
                  This upload link expired. Type status to generate a new one.
                </span>
              ) : (
                <>
                  Ask the customer to scan this QR or open the link.{" "}
                  <CountdownLabel expiresAt={job.documentRequest.expiresAt} /> · expires{" "}
                  {new Date(job.documentRequest.expiresAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  . Type <span className="font-semibold">status</span> after they upload.
                </>
              )}
            </p>
            <a
              href={job.documentRequest.url}
              target="_blank"
              rel="noreferrer"
              className="block break-all text-[11px] font-medium text-blue-700 underline"
            >
              {job.documentRequest.url}
            </a>
          </div>
        </div>
      )}
      {confirmApprove ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-[11px] leading-5 text-emerald-950">
          <p className="font-semibold">Confirm submission?</p>
          <p className="mt-0.5">
            This records customer approval (operator-attested) and submits the application. This
            action cannot be undone from chat.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmApprove(false);
                onSend("approve");
              }}
              className="inline-flex min-h-9 items-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Confirm Approve &amp; Submit
            </button>
            <button
              type="button"
              onClick={() => setConfirmApprove(false)}
              className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {job.canAdvance === true ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSend("advance")}
              className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              Advance job
            </button>
          ) : null}
          {job.canApprove === true ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmApprove(true)}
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
      )}
    </div>
  );
}

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**")) {
      parts.push(
        <strong key={`${match.index}-b`} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>,
      );
    } else {
      parts.push(
        <code
          key={`${match.index}-c`}
          className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

function MessageMarkdown({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-1.5">
      {lines.map((line, index) => {
        if (line.trim().length === 0) {
          return <div key={`gap-${index}`} className="h-1" />;
        }
        const bullet = /^\s*(?:•|-|\*)\s+(.*)$/.exec(line);
        if (bullet !== null) {
          return (
            <div key={`line-${index}`} className="flex gap-2">
              <span className="mt-[0.35rem] h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400" />
              <span>{renderInline(bullet[1] ?? "")}</span>
            </div>
          );
        }
        return <p key={`line-${index}`}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

export type StaffChatPanelProps = {
  organizationName?: string;
  roleLabel?: string;
  userName?: string;
};

export function StaffChatPanel({
  organizationName = "Business workspace",
  roleLabel = "Staff",
  userName = "You",
}: StaffChatPanelProps = {}) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [welcomeMessage()]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingChallengeId, setPendingChallengeId] = useState<string | null>(null);
  const [pendingChallenge, setPendingChallenge] = useState<NonNullable<
    StaffChatReply["challenge"]
  > | null>(null);
  const [lastJobId, setLastJobId] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<StaffChatConversationSummary[]>([]);
  const [historySearch, setHistorySearch] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [activeSession, setActiveSession] = useState<NonNullable<StaffChatReply["session"]> | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const counterRef = useRef(1);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sessionCountdown = useCountdown(activeSession?.expiresAt);
  const otpCountdown = useCountdown(pendingChallenge?.expiresAt);

  useEffect(() => {
    const node = scrollRef.current;
    if (node !== null) {
      node.scrollTop = node.scrollHeight;
    }
  }, [messages, busy]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
      }
      if (event.key === "Escape" && sidebarOpen) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [sidebarOpen]);

  const refreshConversations = async () => {
    setHistoryLoading(true);
    try {
      setConversations(await listStaffChatConversations());
    } catch {
      // History is optional for the current chat session.
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    void refreshConversations();
  }, []);

  const openConversation = async (id: string) => {
    setHistoryLoading(true);
    setError(null);
    try {
      const detail = await getStaffChatConversation(id);
      setConversationId(detail.conversation.id);
      const restored = storedMessagesToChat(detail.messages);
      setMessages(restored.length === 0 ? [welcomeMessage()] : restored);
      setPendingChallengeId(detail.context.challengeId ?? null);
      const lastChallenge = [...detail.messages]
        .reverse()
        .map((message) =>
          typeof message.metadata.challenge === "object" && message.metadata.challenge !== null
            ? (message.metadata.challenge as NonNullable<StaffChatReply["challenge"]>)
            : undefined,
        )
        .find((challenge) => challenge !== undefined);
      setPendingChallenge(lastChallenge ?? null);
      setLastJobId(detail.context.jobId ?? null);
      const lastSession = [...detail.messages]
        .reverse()
        .map((message) =>
          typeof message.metadata.session === "object" && message.metadata.session !== null
            ? (message.metadata.session as NonNullable<StaffChatReply["session"]>)
            : undefined,
        )
        .find((session) => session !== undefined);
      setActiveSession(
        lastSession !== undefined && Date.parse(lastSession.expiresAt) > Date.now()
          ? lastSession
          : null,
      );
      setSidebarOpen(false);
    } catch (loadError) {
      setError(
        loadError instanceof StaffDataError
          ? loadError.message
          : "Conversation could not be loaded.",
      );
    } finally {
      setHistoryLoading(false);
    }
  };

  const removeConversation = async (id: string) => {
    try {
      await deleteStaffChatConversation(id);
      if (conversationId === id) {
        setConversationId(null);
        setMessages([welcomeMessage()]);
        setPendingChallengeId(null);
        setLastJobId(null);
      }
      await refreshConversations();
    } catch (deleteError) {
      setError(
        deleteError instanceof StaffDataError
          ? deleteError.message
          : "Conversation could not be deleted.",
      );
    }
  };

  const renameConversation = async (conversation: StaffChatConversationSummary) => {
    if (typeof window === "undefined" || typeof window.prompt !== "function") return;
    const next = window.prompt("Rename conversation", conversation.title);
    if (next === null || next.trim().length === 0) return;
    try {
      await renameStaffChatConversation(conversation.id, next.trim().slice(0, 200));
      await refreshConversations();
    } catch (renameError) {
      setError(
        renameError instanceof StaffDataError
          ? renameError.message
          : "Conversation could not be renamed.",
      );
    }
  };

  const pushMessage = (message: Omit<ChatMessage, "id">) => {
    const id = nextMessageId(counterRef.current++);
    setMessages((current) => [...current, { ...message, id }]);
  };

  const resetConversation = () => {
    setMessages([
      {
        ...welcomeMessage(),
        id: nextMessageId(counterRef.current++),
      },
    ]);
    setConversationId(null);
    setPendingChallengeId(null);
    setPendingChallenge(null);
    setLastJobId(null);
    setError(null);
    setInput("");
    setSidebarOpen(false);
    inputRef.current?.focus();
  };

  const copyMessage = async (id: string, text: string) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
        await navigator.clipboard.writeText(text);
        setCopiedId(id);
        window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1500);
      }
    } catch {
      // Clipboard access may be unavailable; ignore silently.
    }
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (text.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    setSidebarOpen(false);
    pushMessage({ role: "user", text, at: nowLabel() });
    setInput("");
    const assistantId = nextMessageId(counterRef.current++);
    setMessages((current) => [
      ...current,
      {
        id: assistantId,
        role: "assistant",
        text: "",
        at: nowLabel(),
        kind: "info",
        streaming: true,
      },
    ]);
    try {
      const reply = await sendStaffChatMessageStream(
        text,
        {
          ...(pendingChallengeId === null ? {} : { challengeId: pendingChallengeId }),
          ...(activeSession === null ? {} : { sessionId: activeSession.id }),
          ...(lastJobId === null ? {} : { jobId: lastJobId }),
          ...(conversationId === null ? {} : { conversationId }),
        },
        {
          onDelta: (chunk) =>
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId ? { ...message, text: message.text + chunk } : message,
              ),
            ),
        },
      );
      if (reply.conversationId !== undefined && reply.conversationId !== conversationId) {
        setConversationId(reply.conversationId);
        void refreshConversations();
      }
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId
            ? {
                ...message,
                text: reply.reply,
                at: nowLabel(),
                kind: reply.kind,
                streaming: false,
                ...(reply.challenge === undefined ? {} : { challenge: reply.challenge }),
                ...(reply.session === undefined ? {} : { session: reply.session }),
                ...(reply.job === undefined ? {} : { job: reply.job }),
              }
            : message,
        ),
      );
      if (reply.challenge !== undefined) {
        setPendingChallengeId(reply.challenge.id);
        setPendingChallenge(reply.challenge);
      }
      if (reply.challengeCancelled === true) {
        setPendingChallengeId(null);
        setPendingChallenge(null);
      }
      if (reply.session !== undefined) {
        setActiveSession(reply.session);
        setPendingChallengeId(null);
        setPendingChallenge(null);
        setLastJobId(null);
      }
      if (reply.sessionEnded === true) {
        setActiveSession(null);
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
      setMessages((current) =>
        current.map((entry) =>
          entry.id === assistantId
            ? { ...entry, text: message, at: nowLabel(), kind: "error", streaming: false }
            : entry,
        ),
      );
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(input);
  };

  const choosePrompt = (value: string) => {
    setInput(value);
    setSidebarOpen(false);
    inputRef.current?.focus();
  };

  const placeholder =
    pendingChallengeId !== null
      ? "Enter the 6-digit OTP from the customer..."
      : activeSession !== null
        ? "Message FormPilot — e.g. apply for Computer Operator at https://..."
        : "Message FormPilot — connect customer, change settings, or ask anything...";

  const starters = [
    { label: "Connect by email", value: "connect customer " },
    { label: "Connect by phone", value: "connect customer 01" },
    { label: "Apply for a role", value: "apply for " },
    { label: "Check status", value: "status" },
    { label: "Settings", value: "settings" },
    { label: "Verify site", value: "site check " },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 border-b border-slate-200/80 px-4 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-sm">
          <SparkleIcon className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-950">FormPilot AI</p>
          <p className="truncate text-[11px] text-slate-500">{organizationName}</p>
        </div>
      </div>
      <div className="px-3 pt-3">
        <button
          type="button"
          onClick={resetConversation}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 shadow-sm transition hover:border-blue-200 hover:bg-blue-50/60 hover:text-blue-900"
        >
          <span className="text-base leading-none">+</span> New chat
        </button>
      </div>
      <div className="mt-4 flex-1 overflow-y-auto px-3">
        <p className="px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
          Chat history
        </p>
        <input
          type="search"
          aria-label="Search conversations"
          value={historySearch}
          onChange={(event) => setHistorySearch(event.target.value)}
          placeholder="Search chats..."
          className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
        />
        <div className="mt-2 space-y-1">
          {historyLoading && conversations.length === 0 ? (
            <p className="px-1 py-2 text-[11px] text-slate-400">Loading...</p>
          ) : null}
          {conversations
            .filter((conversation) =>
              conversation.title.toLowerCase().includes(historySearch.trim().toLowerCase()),
            )
            .map((conversation) => (
              <div
                key={conversation.id}
                className={`group flex items-center gap-1 rounded-lg px-1.5 py-0.5 ${
                  conversation.id === conversationId
                    ? "border border-blue-100 bg-blue-50/70"
                    : "hover:bg-slate-100"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void openConversation(conversation.id)}
                  aria-current={conversation.id === conversationId ? "page" : undefined}
                  className="min-w-0 flex-1 truncate px-1.5 py-1.5 text-left text-xs font-medium text-slate-700"
                  title={conversation.title}
                >
                  {conversation.title}
                </button>
                <button
                  type="button"
                  aria-label={`Rename conversation ${conversation.title}`}
                  onClick={() => void renameConversation(conversation)}
                  className="rounded p-1 text-[10px] text-slate-400 opacity-0 hover:bg-slate-200 hover:text-slate-700 group-hover:opacity-100 focus:opacity-100"
                >
                  ✎
                </button>
                <button
                  type="button"
                  aria-label={`Delete conversation ${conversation.title}`}
                  onClick={() => void removeConversation(conversation.id)}
                  className="rounded p-1 text-[10px] text-slate-400 opacity-0 hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100 focus:opacity-100"
                >
                  ✕
                </button>
              </div>
            ))}
          {!historyLoading && conversations.length === 0 ? (
            <p className="px-1 py-2 text-[11px] leading-5 text-slate-400">
              Your conversations will appear here after you send a message.
            </p>
          ) : null}
        </div>
        <p className="mt-6 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
          Quick actions
        </p>
        <div className="mt-2 space-y-1">
          {starters.map((starter) => (
            <button
              key={starter.label}
              type="button"
              onClick={() => choosePrompt(starter.value)}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              {starter.label}
              <span className="text-slate-300">›</span>
            </button>
          ))}
        </div>
      </div>
      <div className="border-t border-slate-200/80 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-teal-600 text-xs font-bold text-white">
            {userName.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-900">{userName}</p>
            <p className="truncate text-[11px] text-slate-500">{roleLabel}</p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative flex min-h-[640px] overflow-hidden rounded-[28px] border border-slate-200/80 bg-white shadow-[0_24px_70px_-34px_rgba(15,23,42,0.45)]">
      <aside className="hidden w-64 shrink-0 border-r border-slate-200/80 bg-slate-50/80 md:block">
        {sidebarContent}
      </aside>

      {sidebarOpen ? (
        <>
          <button
            type="button"
            aria-label="Close sidebar"
            className="absolute inset-0 z-30 bg-slate-900/30 md:hidden"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 z-40 w-72 border-r border-slate-200 bg-slate-50 shadow-2xl md:hidden">
            {sidebarContent}
          </aside>
        </>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-slate-50 via-white to-blue-50/70 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open sidebar"
              onClick={() => setSidebarOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm md:hidden"
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-5 w-5">
                <path
                  d="M4 7h16M4 12h16M4 17h16"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-lg shadow-blue-900/20">
              <SparkleIcon className="h-5 w-5" />
              <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500" />
            </div>
            <div>
              <p className="text-base font-semibold tracking-tight text-slate-950">
                FormPilot Chat
              </p>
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
                      {[activeSession.email, activeSession.phone].filter(Boolean).join(" ? ") ||
                        activeSession.customerId}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-xs font-medium text-emerald-800">
                    {Math.round(activeSession.expiresInSeconds / 60)} min access · expires{" "}
                    {new Date(activeSession.expiresAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span
                    className={`rounded-full border px-3 py-1 text-xs font-semibold tabular-nums ${
                      sessionCountdown.expired
                        ? "border-rose-300 bg-rose-50 text-rose-700"
                        : "border-emerald-300 bg-white text-emerald-800"
                    }`}
                  >
                    {sessionCountdown.expired
                      ? "Session expired"
                      : `${sessionCountdown.label} left`}
                  </span>
                  {sessionCountdown.expired &&
                  (activeSession.email !== null || activeSession.phone !== null) ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void sendMessage(
                          `connect customer ${activeSession.email ?? activeSession.phone ?? ""}`,
                        )
                      }
                      className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                    >
                      Reconnect
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void sendMessage("disconnect")}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            </div>
          )}

          {pendingChallengeId === null ? null : (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                  6
                </span>
                <span>
                  OTP pending ? ask the customer for the 6-digit code and send it here.
                  {pendingChallenge === null ? null : (
                    <span className="ml-2 text-xs text-blue-800">
                      ({pendingChallenge.channel} {pendingChallenge.maskedDestination}){" "}
                      {otpCountdown.expired ? (
                        <span className="font-semibold text-rose-700">OTP expired</span>
                      ) : (
                        <span className="font-semibold tabular-nums">
                          {otpCountdown.label} left
                        </span>
                      )}
                    </span>
                  )}
                </span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void sendMessage("cancel otp")}
                className="rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
              >
                Cancel OTP
              </button>
            </div>
          )}
        </div>

        <div
          ref={scrollRef}
          className="max-h-[56vh] min-h-[400px] flex-1 space-y-5 overflow-y-auto bg-[#f8fafc] px-4 py-6 sm:px-6"
          role="log"
          aria-label="Chat messages"
          aria-live="polite"
          aria-busy={busy}
        >
          <div className="mx-auto w-full max-w-3xl space-y-5">
            {messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-gradient-to-br from-slate-900 to-slate-800 px-4 py-3 text-sm leading-6 text-white shadow-sm">
                    <p className="whitespace-pre-wrap break-words">{message.text}</p>
                    <p className="mt-1 text-right text-[10px] text-slate-400">{message.at}</p>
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
                    className={`group min-w-0 max-w-[85%] rounded-2xl rounded-tl-sm border px-4 py-3 text-sm leading-7 shadow-sm ${
                      message.kind === "error"
                        ? "border-rose-200 bg-rose-50 text-rose-900"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    {message.id === "chat-welcome" ? (
                      <p className="whitespace-pre-wrap break-words">{message.text}</p>
                    ) : (
                      <MessageMarkdown text={message.text} />
                    )}
                    {message.streaming === true ? (
                      <span
                        aria-hidden="true"
                        className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-blue-500 align-middle"
                      />
                    ) : null}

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
                      <JobCard
                        job={message.job}
                        busy={busy}
                        onSend={(text) => void sendMessage(text)}
                      />
                    )}

                    <div className="mt-2 flex items-center justify-between gap-3 text-[10px] text-slate-400">
                      <span>{message.at}</span>
                      <button
                        type="button"
                        aria-label={`Copy message ${message.id}`}
                        onClick={() => void copyMessage(message.id, message.text)}
                        className="rounded px-1.5 py-0.5 font-medium text-slate-400 opacity-0 transition hover:bg-slate-100 hover:text-slate-600 focus:opacity-100 group-hover:opacity-100"
                      >
                        {copiedId === message.id ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </div>
                </div>
              ),
            )}

            {busy && !messages.some((message) => message.streaming === true) ? (
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-sm">
                  <SparkleIcon className="h-4 w-4" />
                </div>
                <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-4 py-3.5 shadow-sm">
                  <span className="sr-only">FormPilot is thinking</span>
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.2s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.1s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400" />
                </div>
              </div>
            ) : null}
          </div>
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
          <div className="mx-auto w-full max-w-3xl">
            <div className="mb-3 flex flex-wrap gap-2">
              {starters.map((suggestion) => (
                <button
                  key={suggestion.label}
                  type="button"
                  className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:bg-white hover:text-slate-900 disabled:opacity-50"
                  onClick={() => choosePrompt(suggestion.value)}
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
                  if (event.key === "Escape") {
                    setInput("");
                  }
                }}
                rows={3}
                maxLength={2000}
                disabled={busy}
                aria-keyshortcuts="Control+K"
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
              Enter to send · Shift+Enter for a new line · Ctrl/⌘+K to focus · Esc clears input ·
              OTP codes are never stored or logged
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}
