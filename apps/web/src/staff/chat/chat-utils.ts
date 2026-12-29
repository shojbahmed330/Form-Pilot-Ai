import { useCallback, useEffect, useState } from "react";
import type {
  StaffChatConversationSummary,
  StaffChatReply,
  StaffChatStoredMessage,
} from "../chat-api";
import type { StarterIconName } from "./chat-icons";

export type ChatMessage = {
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

export type StaffChatJob = NonNullable<StaffChatReply["job"]>;
export type StaffChatSession = NonNullable<StaffChatReply["session"]>;
export type StaffChatChallenge = NonNullable<StaffChatReply["challenge"]>;

export type ChatWorkspaceOption = {
  organizationId: string;
  organizationName: string;
  role: string;
};

export type ChatToolLink = {
  label: string;
  href: string;
  active?: boolean;
};

export type ChatStarterKey = "email" | "phone" | "apply" | "status" | "settings" | "site";

export type ChatStarter = {
  key: ChatStarterKey;
  label: string;
  value: string;
};

export const STARTERS: readonly ChatStarter[] = [
  { key: "email", label: "Connect by email", value: "connect customer " },
  { key: "phone", label: "Connect by phone", value: "connect customer 01" },
  { key: "apply", label: "Apply for a role", value: "apply for " },
  { key: "status", label: "Check status", value: "status" },
  { key: "settings", label: "Settings", value: "settings" },
  { key: "site", label: "Verify site", value: "site check " },
];

export function starterIconName(key: ChatStarterKey): StarterIconName {
  switch (key) {
    case "email":
      return "link";
    case "phone":
      return "phone";
    case "apply":
      return "edit";
    case "status":
      return "status";
    case "settings":
      return "settings";
    case "site":
      return "shield";
    default:
      return "link";
  }
}

export type WelcomeCard = {
  key: string;
  title: string;
  hint: string;
  value: string;
  icon: StarterIconName;
};

export const WELCOME_CARDS: readonly WelcomeCard[] = [
  {
    key: "connect",
    title: "Connect a customer",
    hint: "Email or phone + OTP verification",
    value: "connect customer ",
    icon: "link",
  },
  {
    key: "apply",
    title: "Apply for a role",
    hint: "Paste the application URL to start",
    value: "apply for ",
    icon: "edit",
  },
  {
    key: "status",
    title: "Check job status",
    hint: "Timeline, missing documents & QR",
    value: "status",
    icon: "status",
  },
  {
    key: "settings",
    title: "Open settings",
    hint: "Organization, staff and shops",
    value: "settings",
    icon: "settings",
  },
];

export const WELCOME_COPY =
  "Connect a customer by email or phone, verify their OTP, then start an application for them.";

export function welcomeMessage(): ChatMessage {
  return {
    id: "chat-welcome",
    role: "assistant",
    text: WELCOME_COPY,
    at: nowLabel(),
    kind: "info",
  };
}

export function nowLabel(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "—";
  return new Date(parsed).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return "?";
  const first = words[0] !== undefined ? (Array.from(words[0])[0] ?? "") : "";
  const second = words.length > 1 && words[1] !== undefined ? (Array.from(words[1])[0] ?? "") : "";
  return `${first}${second}`.toUpperCase() || "?";
}

export function greetingFor(userName: string): string {
  const hour = new Date().getHours();
  const salutation = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = (userName.trim().split(/\s+/)[0] ?? "").trim();
  const generic = first.length === 0 || ["you", "staff"].includes(first.toLowerCase());
  return generic ? `${salutation}!` : `${salutation}, ${first}`;
}

export function storedMessagesToChat(messages: StaffChatStoredMessage[]): ChatMessage[] {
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

export type ConversationGroup = {
  label: string;
  items: StaffChatConversationSummary[];
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function groupConversationsByDate(
  conversations: StaffChatConversationSummary[],
  now: Date = new Date(),
): ConversationGroup[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const buckets: Record<string, StaffChatConversationSummary[]> = {
    Today: [],
    Yesterday: [],
    "Previous 7 days": [],
    Older: [],
  };
  for (const conversation of conversations) {
    const timestamp = Date.parse(conversation.updatedAt || conversation.createdAt);
    let bucket: string;
    if (!Number.isFinite(timestamp)) bucket = "Older";
    else if (timestamp >= startOfToday) bucket = "Today";
    else if (timestamp >= startOfToday - DAY_MS) bucket = "Yesterday";
    else if (timestamp >= startOfToday - 7 * DAY_MS) bucket = "Previous 7 days";
    else bucket = "Older";
    buckets[bucket]?.push(conversation);
  }
  return Object.entries(buckets)
    .filter(([, items]) => items.length > 0)
    .map(([label, items]) => ({ label, items }));
}

export const JOB_STEPS = ["Discovery", "Requirements", "Filling", "Approval", "Submitted"] as const;

export function jobStepIndex(status: string): number {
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

export type StatusTone = "emerald" | "blue" | "amber" | "slate" | "rose";

export function statusMeta(status: string): { label: string; tone: StatusTone } {
  switch (status) {
    case "submitted":
      return { label: "Submitted", tone: "emerald" };
    case "submitting":
      return { label: "Submitting", tone: "blue" };
    case "awaiting_approval":
    case "awaiting_customer_approval":
      return { label: "Awaiting approval", tone: "blue" };
    case "filling":
    case "ai_processing":
      return { label: "AI processing", tone: "blue" };
    case "ready_for_submission":
      return { label: "Ready to submit", tone: "emerald" };
    case "requirements_discovered":
    case "gap_analysis":
      return { label: "Checking requirements", tone: "blue" };
    case "awaiting_documents":
    case "documents_uploading":
    case "documents_validating":
    case "documents_scan_pending":
      return { label: "Waiting for documents", tone: "amber" };
    case "documents_ready":
      return { label: "Documents ready", tone: "emerald" };
    case "awaiting_clarification":
      return { label: "Needs clarification", tone: "amber" };
    case "failed":
    case "cancelled":
    case "rejected":
      return { label: status.replace(/_/g, " "), tone: "rose" };
    default:
      return { label: status.replace(/_/g, " "), tone: "slate" };
  }
}

export function useCountdown(expiresAt: string | undefined): {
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
