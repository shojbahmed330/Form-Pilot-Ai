import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { PortalDataError, resolveVaultFileMime, validateVaultUploadFile } from "./api";
import type {
  DocumentRequestItemStatus,
  DocumentRequestRecord,
  DocumentRequestRedeemResult,
  DocumentRequestStatus,
  DocumentRequestUploadResult,
  VaultDocumentCategory,
} from "./types";

/**
 * The QR token is a 32-byte base64url opaque value. It is hashed in the browser
 * and only the SHA-256 hex digest is sent to the trusted redeem RPC, so the raw
 * token never reaches logs or the database.
 */
const RAW_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isValidDocumentRequestToken(token: string): boolean {
  return RAW_TOKEN_PATTERN.test(token);
}

function requireClient(): SupabaseClient {
  if (supabase === null) {
    throw new PortalDataError("Supabase is not configured for this environment.");
  }

  return supabase;
}

async function sha256HexOfToken(token: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest !== "function") {
    throw new PortalDataError("Secure hashing is not available in this browser.");
  }

  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function requireAuthUserId(client: SupabaseClient): Promise<string> {
  const { data, error } = await client.auth.getUser();

  if (error !== null || data.user === null) {
    throw new PortalDataError("Please sign in with your customer account to continue.");
  }

  return data.user.id;
}

const ITEM_STATUSES: readonly DocumentRequestItemStatus[] = [
  "missing",
  "uploaded",
  "validating",
  "scan_pending",
  "ready",
  "needs_replacement",
  "available",
  "unavailable",
  "ambiguous",
  "cancelled",
];

// Database item statuses are pending/uploaded/validating/scan_pending/ready/
// rejected/cancelled. Map the two values whose UI names differ instead of
// silently treating a pending item as uploaded (which would hide its uploader).
const ITEM_STATUS_ALIASES: Record<string, DocumentRequestItemStatus> = {
  pending: "missing",
  rejected: "needs_replacement",
};

function toItemStatus(value: unknown): DocumentRequestItemStatus {
  if (typeof value === "string" && value in ITEM_STATUS_ALIASES) {
    return ITEM_STATUS_ALIASES[value]!;
  }

  return ITEM_STATUSES.includes(value as DocumentRequestItemStatus)
    ? (value as DocumentRequestItemStatus)
    : "uploaded";
}

const REQUEST_STATUSES: readonly DocumentRequestStatus[] = [
  "open",
  "notified",
  "uploading",
  "validating",
  "scan_pending",
  "ready",
  "partially_ready",
  "expired",
  "cancelled",
];

function toRequestStatus(value: unknown): DocumentRequestStatus {
  return REQUEST_STATUSES.includes(value as DocumentRequestStatus)
    ? (value as DocumentRequestStatus)
    : "open";
}

function toCategory(value: unknown): VaultDocumentCategory | undefined {
  return value === "passport" ||
    value === "id_card" ||
    value === "proof_of_address" ||
    value === "cv" ||
    value === "other"
    ? value
    : undefined;
}

function toStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const values = value.filter((entry): entry is string => typeof entry === "string");
  return values.length === 0 ? undefined : values;
}

export const REASON_MESSAGES: Record<string, string> = {
  invalid: "This document request link is not valid.",
  not_authorized: "This document request belongs to another customer account.",
  deletion_pending: "Your account is being deleted, so document requests are blocked.",
  revoked: "This document request link has been revoked.",
  expired: "This document request link has expired.",
  exhausted: "This document request link has already been used the maximum number of times.",
  cancelled: "This document request was cancelled.",
  request_expired: "This document request has expired.",
  unauthenticated: "Please sign in with your customer account to continue.",
};

export async function redeemDocumentRequestToken(
  token: string,
): Promise<DocumentRequestRedeemResult> {
  if (!isValidDocumentRequestToken(token)) {
    return { ok: false, reason: "invalid" };
  }

  const client = requireClient();
  await requireAuthUserId(client);
  const tokenHash = await sha256HexOfToken(token);

  const { data, error } = await client.rpc("customer_document_request_redeem", {
    p_token_hash: tokenHash,
  });

  if (error !== null) {
    throw new PortalDataError(
      "We could not open this document request. Please try again in a moment.",
    );
  }

  const payload = (data ?? null) as Record<string, unknown> | null;

  if (payload === null || payload.ok !== true) {
    const reason = typeof payload?.reason === "string" ? payload.reason : "invalid";
    return { ok: false, reason };
  }

  return { ok: true, request: parseRequestPayload(payload) };
}

function parseRequestPayload(payload: Record<string, unknown>): DocumentRequestRecord {
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const items = rawItems.map((entry) => {
    const item = (entry ?? {}) as Record<string, unknown>;

    return {
      id: String(item.id ?? ""),
      requirementItemId: String(item.requirement_item_id ?? ""),
      kind: String(item.kind ?? "document"),
      key: String(item.key ?? ""),
      label: String(item.label ?? "Document"),
      status: toItemStatus(item.status),
      ...(toCategory(item.document_category) === undefined
        ? {}
        : { documentCategory: toCategory(item.document_category)! }),
      ...(toStringArray(item.accepted_mime_types) === undefined
        ? {}
        : { acceptedMimeTypes: toStringArray(item.accepted_mime_types)! }),
      ...(parseByteSize(item.max_size_bytes) === undefined
        ? {}
        : { maxSizeBytes: parseByteSize(item.max_size_bytes)! }),
      ...(typeof item.format_hint === "string" ? { formatHint: item.format_hint } : {}),
    };
  });

  return {
    requestId: String(payload.request_id ?? ""),
    status: toRequestStatus(payload.status),
    expiresAt: String(payload.expires_at ?? ""),
    items,
    ...(typeof payload.application_title === "string"
      ? { applicationTitle: payload.application_title }
      : {}),
    ...(typeof payload.application_destination === "string"
      ? { applicationDestination: payload.application_destination }
      : {}),
  };
}

function parseByteSize(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }

  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return parsed > 0 ? parsed : undefined;
  }

  return undefined;
}

/**
 * Refreshes an already-opened request by request ID. The QR token remains
 * single-consumption (OD-05); the trusted RPC resolves ownership from the
 * authenticated customer session and returns only safe fields.
 */
export async function refreshDocumentRequestStatus(
  requestId: string,
): Promise<DocumentRequestRedeemResult> {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
  ) {
    return { ok: false, reason: "invalid" };
  }

  const client = requireClient();
  await requireAuthUserId(client);
  const { data, error } = await client.rpc("customer_document_request_view", {
    p_request_id: requestId,
  });

  if (error !== null) {
    throw new PortalDataError(
      "We could not refresh this document request. Please try again in a moment.",
    );
  }

  const payload = (data ?? null) as Record<string, unknown> | null;

  if (payload === null || payload.ok !== true) {
    const reason = typeof payload?.reason === "string" ? payload.reason : "invalid";
    return { ok: false, reason };
  }

  return { ok: true, request: parseRequestPayload(payload) };
}

/**
 * Registers a document version against one request item. The raw token is never
 * stored: the trusted RPC re-validates the request, the owning customer, the
 * item, and the document category before marking the item `scan_pending`.
 */
export async function submitDocumentRequestUpload(input: {
  token: string;
  requestId: string;
  requirementItemId: string;
  documentVersionId: string;
}): Promise<DocumentRequestUploadResult> {
  if (!isValidDocumentRequestToken(input.token)) {
    throw new PortalDataError("This document request link is not valid.");
  }

  const client = requireClient();
  await requireAuthUserId(client);
  const tokenHash = await sha256HexOfToken(input.token);

  const { data, error } = await client.rpc("customer_document_request_register_upload", {
    p_token_hash: tokenHash,
    p_request_id: input.requestId,
    p_requirement_item_id: input.requirementItemId,
    p_document_version_id: input.documentVersionId,
  });

  if (error !== null) {
    const message = error.message?.toLowerCase() ?? "";

    if (message.includes("document_request_upload_mismatch")) {
      throw new PortalDataError(
        "That file does not match the document requested. Check the category and try again.",
      );
    }

    if (message.includes("document_request_item_closed")) {
      throw new PortalDataError("This document has already been accepted for the request.");
    }

    if (message.includes("document_request_closed")) {
      throw new PortalDataError("This document request is no longer accepting uploads.");
    }

    if (message.includes("document_upload_token_invalid")) {
      throw new PortalDataError(
        "This document request link is no longer valid. Ask for a new one.",
      );
    }

    throw new PortalDataError("We could not add the document to this request. Please try again.");
  }

  const payload = (data ?? {}) as Record<string, unknown>;

  return {
    requestId: String(payload.request_id ?? input.requestId),
    status: toItemStatus(payload.status ?? "scan_pending"),
  };
}

export function validateRequestUploadFile(
  file: File,
  item: { acceptedMimeTypes?: string[]; maxSizeBytes?: number },
): string | null {
  const baseError = validateVaultUploadFile(file);

  if (baseError !== null) return baseError;

  const mime = resolveVaultFileMime(file);
  if (
    item.acceptedMimeTypes !== undefined &&
    (mime === null || !item.acceptedMimeTypes.includes(mime))
  ) {
    return `This document accepts: ${item.acceptedMimeTypes.join(", ")}.`;
  }

  if (item.maxSizeBytes !== undefined && file.size > item.maxSizeBytes) {
    return `This document must be ${Math.floor(item.maxSizeBytes / (1024 * 1024))} MB or smaller.`;
  }

  return null;
}

export function isDocumentRequestOpen(status: string): boolean {
  return status !== "cancelled" && status !== "expired" && status !== "ready";
}
