import { supabase } from "../lib/supabase";
import { StaffDataError } from "./api";

export type StaffChatConversationSummary = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type StaffChatStoredMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  kind: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type StaffChatConversationDetail = {
  conversation: StaffChatConversationSummary;
  messages: StaffChatStoredMessage[];
  context: { challengeId?: string; sessionId?: string; jobId?: string };
};

export type StaffChatReply = {
  reply: string;
  conversationId?: string;
  challengeCancelled?: boolean;
  sessionEnded?: boolean;
  kind: "info" | "otp_required" | "connected" | "job_created";
  challenge?: {
    id: string;
    channel: "email" | "sms";
    maskedDestination: string;
    expiresAt: string;
    expiresInSeconds: number;
  };
  session?: {
    id: string;
    customerId: string;
    displayName: string;
    email: string | null;
    phone: string | null;
    expiresAt: string;
    expiresInSeconds: number;
  };
  job?: {
    id: string;
    applicationId: string;
    title: string;
    status: string;
    instruction: string;
    canAdvance?: boolean;
    canApprove?: boolean;
    documentRequest?: {
      requestId: string;
      url: string;
      expiresAt: string;
    };
  };
};

function readApiBaseUrl(): string {
  const raw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (raw.length === 0) {
    throw new StaffDataError("Backend API is not configured for this environment.");
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new StaffDataError("Backend API is not configured for this environment.");
  }
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))
  ) {
    throw new StaffDataError("Backend API is not configured for this environment.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function staffChatRequest(
  path: string,
  init: { method?: string; body?: Record<string, unknown> } = {},
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const apiBase = readApiBaseUrl();
  if (supabase === null) {
    throw new StaffDataError("Supabase is not configured for this environment.");
  }
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError !== null || sessionData.session === null) {
    throw new StaffDataError("Your session has expired. Please sign in again.");
  }
  let response: Response;
  try {
    const requestInit: RequestInit = {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
        Accept: "application/json",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    };
    response = await fetch(`${apiBase}${path}`, requestInit);
  } catch {
    throw new StaffDataError("We could not reach the chat service. Please try again.");
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const record =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  if (!response.ok) {
    const errorRecord =
      record !== null &&
      typeof record.error === "object" &&
      record.error !== null &&
      !Array.isArray(record.error)
        ? (record.error as Record<string, unknown>)
        : null;
    const messageText =
      typeof errorRecord?.message === "string" && errorRecord.message.trim().length > 0
        ? errorRecord.message
        : response.status === 429
          ? "Too many requests. Please wait and try again."
          : "The chat request could not be completed.";
    throw new StaffDataError(messageText);
  }
  return { status: response.status, body: record };
}

export async function listStaffChatConversations(): Promise<StaffChatConversationSummary[]> {
  const result = await staffChatRequest("/v1/staff/chat/conversations");
  const list = result.body?.conversations;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const record = item as Record<string, unknown>;
    if (typeof record.id !== "string" || typeof record.title !== "string") return [];
    return [
      {
        id: record.id,
        title: record.title,
        createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
        updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : "",
      },
    ];
  });
}

export async function getStaffChatConversation(
  conversationId: string,
): Promise<StaffChatConversationDetail> {
  const result = await staffChatRequest(
    `/v1/staff/chat/conversations/${encodeURIComponent(conversationId)}`,
  );
  const record = result.body;
  const conversation = record?.conversation;
  if (
    record === null ||
    typeof conversation !== "object" ||
    conversation === null ||
    Array.isArray(conversation)
  ) {
    throw new StaffDataError("The conversation response was invalid.");
  }
  const summary = conversation as Record<string, unknown>;
  if (typeof summary.id !== "string" || typeof summary.title !== "string") {
    throw new StaffDataError("The conversation response was invalid.");
  }
  const messages = Array.isArray(record.messages)
    ? record.messages.flatMap((entry): StaffChatStoredMessage[] => {
        if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return [];
        const item = entry as Record<string, unknown>;
        if (
          typeof item.id !== "string" ||
          (item.role !== "user" && item.role !== "assistant") ||
          typeof item.content !== "string"
        ) {
          return [];
        }
        return [
          {
            id: item.id,
            role: item.role,
            content: item.content,
            kind: typeof item.kind === "string" ? item.kind : null,
            metadata:
              typeof item.metadata === "object" &&
              item.metadata !== null &&
              !Array.isArray(item.metadata)
                ? (item.metadata as Record<string, unknown>)
                : {},
            createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
          },
        ];
      })
    : [];
  const contextRecord =
    typeof record.context === "object" && record.context !== null && !Array.isArray(record.context)
      ? (record.context as Record<string, unknown>)
      : {};
  return {
    conversation: {
      id: summary.id,
      title: summary.title,
      createdAt: typeof summary.createdAt === "string" ? summary.createdAt : "",
      updatedAt: typeof summary.updatedAt === "string" ? summary.updatedAt : "",
    },
    messages,
    context: {
      ...(typeof contextRecord.challengeId === "string"
        ? { challengeId: contextRecord.challengeId }
        : {}),
      ...(typeof contextRecord.sessionId === "string"
        ? { sessionId: contextRecord.sessionId }
        : {}),
      ...(typeof contextRecord.jobId === "string" ? { jobId: contextRecord.jobId } : {}),
    },
  };
}

export async function renameStaffChatConversation(
  conversationId: string,
  title: string,
): Promise<StaffChatConversationSummary> {
  const result = await staffChatRequest(
    `/v1/staff/chat/conversations/${encodeURIComponent(conversationId)}`,
    { method: "PATCH", body: { title } },
  );
  const conversation = result.body?.conversation;
  if (typeof conversation !== "object" || conversation === null || Array.isArray(conversation)) {
    throw new StaffDataError("The conversation response was invalid.");
  }
  const summary = conversation as Record<string, unknown>;
  return {
    id: typeof summary.id === "string" ? summary.id : conversationId,
    title: typeof summary.title === "string" ? summary.title : title,
    createdAt: typeof summary.createdAt === "string" ? summary.createdAt : "",
    updatedAt: typeof summary.updatedAt === "string" ? summary.updatedAt : "",
  };
}

export async function deleteStaffChatConversation(conversationId: string): Promise<void> {
  await staffChatRequest(`/v1/staff/chat/conversations/${encodeURIComponent(conversationId)}`, {
    method: "DELETE",
  });
}

export async function sendStaffChatMessageStream(
  message: string,
  context: {
    challengeId?: string;
    sessionId?: string;
    jobId?: string;
    conversationId?: string;
  } = {},
  handlers: { onDelta?: (text: string) => void } = {},
): Promise<StaffChatReply> {
  const apiBase = readApiBaseUrl();
  if (supabase === null) {
    throw new StaffDataError("Supabase is not configured for this environment.");
  }
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError !== null || sessionData.session === null) {
    throw new StaffDataError("Your session has expired. Please sign in again.");
  }
  let response: Response;
  try {
    response = await fetch(`${apiBase}/v1/staff/chat/stream`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        message,
        ...(context.challengeId === undefined ? {} : { challengeId: context.challengeId }),
        ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
        ...(context.jobId === undefined ? {} : { jobId: context.jobId }),
        ...(context.conversationId === undefined ? {} : { conversationId: context.conversationId }),
      }),
    });
  } catch {
    throw new StaffDataError("We could not reach the chat service. Please try again.");
  }
  if (!response.ok) {
    let messageText = "The chat request could not be completed.";
    try {
      const parsed = (await response.json()) as Record<string, unknown>;
      const errorRecord =
        typeof parsed.error === "object" && parsed.error !== null && !Array.isArray(parsed.error)
          ? (parsed.error as Record<string, unknown>)
          : null;
      if (typeof errorRecord?.message === "string" && errorRecord.message.trim().length > 0) {
        messageText = errorRecord.message;
      }
    } catch {
      // Keep generic message.
    }
    throw new StaffDataError(messageText);
  }
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new StaffDataError("Live chat streaming is unavailable in this browser.");
  }
  const decoder = new TextDecoder();
  let buffer = "";
  let finalReply: StaffChatReply | null = null;
  let streamError: StaffDataError | null = null;

  const handleEventBlock = (block: string) => {
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) return;
    let payload: unknown;
    try {
      payload = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }
    if (eventName === "delta" && typeof payload === "object" && payload !== null) {
      const text = (payload as Record<string, unknown>).text;
      if (typeof text === "string") handlers.onDelta?.(text);
    } else if (eventName === "done" && typeof payload === "object" && payload !== null) {
      finalReply = payload as StaffChatReply;
    } else if (eventName === "error" && typeof payload === "object" && payload !== null) {
      const text = (payload as Record<string, unknown>).message;
      streamError = new StaffDataError(
        typeof text === "string" ? text : "The chat stream failed. Please try again.",
      );
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let separator = buffer.indexOf("\n\n");
      while (separator >= 0) {
        const block = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        handleEventBlock(block);
        separator = buffer.indexOf("\n\n");
      }
    }
    if (buffer.trim().length > 0) handleEventBlock(buffer);
  } catch {
    throw new StaffDataError("The live chat connection was interrupted. Please try again.");
  }
  if (streamError !== null) throw streamError;
  if (finalReply === null) {
    throw new StaffDataError("The chat stream ended before the reply completed.");
  }
  return finalReply;
}

export async function sendStaffChatMessage(
  message: string,
  context: {
    challengeId?: string;
    sessionId?: string;
    jobId?: string;
    conversationId?: string;
  } = {},
): Promise<StaffChatReply> {
  const apiBase = readApiBaseUrl();
  if (supabase === null) {
    throw new StaffDataError("Supabase is not configured for this environment.");
  }
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError !== null || sessionData.session === null) {
    throw new StaffDataError("Your session has expired. Please sign in again.");
  }
  let response: Response;
  try {
    response = await fetch(`${apiBase}/v1/staff/chat/message`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        message,
        ...(context.challengeId === undefined ? {} : { challengeId: context.challengeId }),
        ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
        ...(context.jobId === undefined ? {} : { jobId: context.jobId }),
        ...(context.conversationId === undefined ? {} : { conversationId: context.conversationId }),
      }),
    });
  } catch {
    throw new StaffDataError("We could not reach the chat service. Please try again.");
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const record =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  if (!response.ok) {
    const errorRecord =
      record !== null &&
      typeof record.error === "object" &&
      record.error !== null &&
      !Array.isArray(record.error)
        ? (record.error as Record<string, unknown>)
        : null;
    const messageText =
      typeof errorRecord?.message === "string" && errorRecord.message.trim().length > 0
        ? errorRecord.message
        : response.status === 429
          ? "Too many requests. Please wait and try again."
          : "The chat request could not be completed.";
    throw new StaffDataError(messageText);
  }
  if (record === null || typeof record.reply !== "string") {
    throw new StaffDataError("The chat response was invalid.");
  }
  const kind = record.kind;
  if (
    kind !== "info" &&
    kind !== "otp_required" &&
    kind !== "connected" &&
    kind !== "job_created"
  ) {
    throw new StaffDataError("The chat response was invalid.");
  }
  return record as unknown as StaffChatReply;
}
