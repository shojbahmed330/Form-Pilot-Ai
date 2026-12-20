import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { PortalDataError } from "./api";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REMOTE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type CustomerRelayTicket = {
  handoffId: string;
  sessionId: string;
  ticket: string;
  wsUrl: string;
  expiresAt: string;
  sessionExpiresAt: string;
  mode: "assisted_kiosk" | "remote_handoff";
};

function readApiBaseUrl(): string {
  const raw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (raw.length === 0) {
    throw new PortalDataError("Browser relay API is not configured for this environment.");
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new PortalDataError("Browser relay API URL is invalid.");
  }
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))
  ) {
    throw new PortalDataError("Browser relay API must use HTTPS.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

export async function requestRelayTicket(handoffId: string): Promise<CustomerRelayTicket> {
  if (!isValidHandoffId(handoffId)) {
    throw new PortalDataError("This handoff link is not valid.");
  }
  const apiBaseUrl = readApiBaseUrl();
  const client = requireClient();
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError !== null || sessionData.session === null) {
    throw new PortalDataError("Please sign in with your customer account to continue.");
  }
  let response: Response;
  try {
    response = await fetch(
      `${apiBaseUrl}/v1/handoffs/${encodeURIComponent(handoffId)}/relay-ticket`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          Accept: "application/json",
        },
      },
    );
  } catch {
    throw new PortalDataError("We could not reach the browser relay service. Please try again.");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new PortalDataError("Your customer account is not authorized for this relay session.");
    }
    if (response.status === 409) {
      throw new PortalDataError("The browser relay session is not active or has expired.");
    }
    throw new PortalDataError("We could not start the browser relay session. Please try again.");
  }
  if (body === null || typeof body !== "object") {
    throw new PortalDataError("The browser relay response was invalid.");
  }
  const record = body as Record<string, unknown>;
  if (
    typeof record.handoffId !== "string" ||
    typeof record.sessionId !== "string" ||
    !UUID_PATTERN.test(record.sessionId) ||
    typeof record.ticket !== "string" ||
    !REMOTE_TOKEN_PATTERN.test(record.ticket) ||
    typeof record.wsUrl !== "string" ||
    typeof record.expiresAt !== "string" ||
    typeof record.sessionExpiresAt !== "string" ||
    (record.mode !== "assisted_kiosk" && record.mode !== "remote_handoff")
  ) {
    throw new PortalDataError("The browser relay response was invalid.");
  }
  return {
    handoffId: record.handoffId,
    sessionId: record.sessionId,
    ticket: record.ticket,
    wsUrl: record.wsUrl,
    expiresAt: record.expiresAt,
    sessionExpiresAt: record.sessionExpiresAt,
    mode: record.mode,
  };
}

export type CustomerHandoffView = {
  handoffId: string;
  handoffType: string;
  mode: string;
  status: string;
  reason: string;
  instructions: string | null;
  expiresAt: string;
  completedAt: string | null;
};

function requireClient(): SupabaseClient {
  if (supabase === null) {
    throw new PortalDataError("Supabase is not configured for this environment.");
  }

  return supabase;
}

export function isValidHandoffId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function isValidRemoteHandoffToken(value: unknown): value is string {
  return typeof value === "string" && REMOTE_TOKEN_PATTERN.test(value);
}

async function sha256Hex(value: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest !== "function") {
    throw new PortalDataError("Secure verification is not available in this browser.");
  }

  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function completeRemoteHandoff(
  handoffId: string,
  token: string,
  evidenceHash?: string,
): Promise<void> {
  if (!isValidHandoffId(handoffId)) {
    throw new PortalDataError("This handoff link is not valid.");
  }

  if (!isValidRemoteHandoffToken(token)) {
    throw new PortalDataError("This remote handoff link is not valid.");
  }

  const client = requireClient();
  const tokenHash = await sha256Hex(token);
  const { data, error } = await client.rpc("customer_human_handoff_complete_remote", {
    p_handoff_id: handoffId,
    p_token_hash: tokenHash,
    ...(evidenceHash === undefined ? {} : { p_evidence_hash: evidenceHash }),
  });

  if (error !== null) {
    const message = error.message?.toLowerCase() ?? "";

    if (message.includes("human_handoff_token_expired")) {
      throw new PortalDataError("This remote handoff link has expired.");
    }
    if (message.includes("human_handoff_token_invalid")) {
      throw new PortalDataError("This remote handoff link has already been used or is invalid.");
    }
    if (message.includes("human_handoff_not_active") || message.includes("human_handoff_expired")) {
      throw new PortalDataError("This handoff is no longer active.");
    }
    if (message.includes("customer_auth_required")) {
      throw new PortalDataError("Please sign in with your customer account to continue.");
    }
    if (message.includes("customer_deletion_pending")) {
      throw new PortalDataError("Your account is being deleted, so handoff requests are blocked.");
    }

    throw new PortalDataError("We could not complete this remote handoff. Please try again.");
  }

  const result = data as { ok?: boolean; status?: string } | null;

  if (result === null || result.ok !== true || result.status !== "completed") {
    throw new PortalDataError("We could not complete this remote handoff. Please try again.");
  }
}

export async function loadCustomerHandoff(handoffId: string): Promise<CustomerHandoffView> {
  if (!isValidHandoffId(handoffId)) {
    throw new PortalDataError("This handoff link is not valid.");
  }

  const client = requireClient();
  const { data, error } = await client.rpc("customer_human_handoff_view", {
    p_handoff_id: handoffId,
  });

  if (error !== null) {
    throw new PortalDataError("We could not load this handoff request. Please try again.");
  }

  const record = data as Record<string, unknown> | null;

  if (record === null || record.ok !== true) {
    const reason = typeof record?.reason === "string" ? record.reason : "invalid";

    if (reason === "unauthenticated") {
      throw new PortalDataError("Please sign in with your customer account to continue.");
    }
    if (reason === "deletion_pending") {
      throw new PortalDataError("Your account is being deleted, so handoff requests are blocked.");
    }

    throw new PortalDataError("This handoff request is not available for your account.");
  }

  return {
    handoffId: String(record.handoff_id),
    handoffType: String(record.handoff_type),
    mode: String(record.mode),
    status: String(record.status),
    reason: String(record.reason),
    instructions: typeof record.instructions === "string" ? record.instructions : null,
    expiresAt: String(record.expires_at),
    completedAt: record.completed_at === null ? null : String(record.completed_at),
  };
}
