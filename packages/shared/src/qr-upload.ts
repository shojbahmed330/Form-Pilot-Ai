import {
  asApplicationId,
  asCustomerId,
  asQrUploadSessionId,
  asRequirementId,
  asShopId,
  asTenantId,
  type ApplicationId,
  type CustomerId,
  type QrUploadSessionId,
  type RequirementId,
  type ShopId,
  type TenantId,
} from "./domain-ids.js";
import {
  requireEnum,
  requireHex64,
  requireIsoDate,
  requireRecord,
  requireString,
} from "./domain-validation.js";
import { VAULT_DOCUMENT_CATEGORIES, type VaultDocumentCategory } from "./document-vault.js";

export const QR_UPLOAD_SESSION_STATUSES = ["pending", "consumed", "expired", "cancelled"] as const;
export type QrUploadSessionStatus = (typeof QR_UPLOAD_SESSION_STATUSES)[number];

/** Security default; callers may shorten the TTL but not exceed it. */
export const QR_UPLOAD_MAX_TTL_SECONDS = 1800;

export type QrUploadSession = {
  sessionId: QrUploadSessionId;
  tokenHash: string;
  customerId: CustomerId;
  shopId: ShopId;
  tenantId: TenantId;
  applicationId: ApplicationId;
  requirementId: RequirementId;
  documentCategory: VaultDocumentCategory;
  status: QrUploadSessionStatus;
  createdAt: string;
  expiresAt: string;
  consumedAt?: string;
};

export type QrUploadUseResult =
  | { ok: true; session: QrUploadSession }
  | { ok: false; reason: "consumed" | "cancelled" | "expired" };

export function validateQrUploadSession(input: unknown): QrUploadSession {
  const record = requireRecord(input, "QR upload session");
  const createdAt = requireIsoDate(record.createdAt, "QR upload session createdAt");
  const expiresAt = requireIsoDate(record.expiresAt, "QR upload session expiresAt");
  const ttlSeconds = (Date.parse(expiresAt) - Date.parse(createdAt)) / 1000;

  if (ttlSeconds <= 0 || ttlSeconds > QR_UPLOAD_MAX_TTL_SECONDS) {
    throw new Error(
      `QR upload session TTL must be greater than 0 and at most ${QR_UPLOAD_MAX_TTL_SECONDS} seconds.`,
    );
  }

  const status = requireEnum(record.status, QR_UPLOAD_SESSION_STATUSES, "QR upload session status");
  const session: QrUploadSession = {
    sessionId: asQrUploadSessionId(requireString(record.sessionId, "QR upload session ID")),
    tokenHash: requireHex64(record.tokenHash, "QR upload token hash"),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    shopId: asShopId(requireString(record.shopId, "Shop ID")),
    tenantId: asTenantId(requireString(record.tenantId, "Tenant ID")),
    applicationId: asApplicationId(requireString(record.applicationId, "Application ID")),
    requirementId: asRequirementId(requireString(record.requirementId, "Requirement ID")),
    documentCategory: requireEnum(
      record.documentCategory,
      VAULT_DOCUMENT_CATEGORIES,
      "QR upload document category",
    ),
    status,
    createdAt,
    expiresAt,
  };

  if (record.consumedAt !== undefined) {
    session.consumedAt = requireIsoDate(record.consumedAt, "QR upload session consumedAt");
  }

  if (status === "consumed" && session.consumedAt === undefined) {
    throw new Error("Consumed QR upload sessions require consumedAt.");
  }

  if (status !== "consumed" && session.consumedAt !== undefined) {
    throw new Error("Only consumed QR upload sessions may set consumedAt.");
  }

  return session;
}

export function useQrUploadSession(
  session: QrUploadSession,
  now: Date = new Date(),
): QrUploadUseResult {
  if (session.status !== "pending") {
    return { ok: false, reason: session.status };
  }

  if (Date.parse(session.expiresAt) <= now.getTime()) {
    return { ok: false, reason: "expired" };
  }

  return {
    ok: true,
    session: {
      ...session,
      status: "consumed",
      consumedAt: now.toISOString(),
    },
  };
}
