import { supabase } from "../lib/supabase";
import { StaffDataError } from "./api";

export type StaffChatReply = {
  reply: string;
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

export async function sendStaffChatMessage(
  message: string,
  context: { challengeId?: string; sessionId?: string; jobId?: string } = {},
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
