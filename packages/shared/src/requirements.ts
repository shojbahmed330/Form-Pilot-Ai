import {
  asApplicationId,
  asCustomerId,
  asGapReportId,
  asRequirementId,
  asRequirementSetId,
  asUploadTokenId,
  type ApplicationId,
  type CustomerId,
  type DocumentId,
  type DocumentVersionId,
  type GapReportId,
  type RequirementId,
  type RequirementSetId,
  type UploadTokenId,
} from "./domain-ids.js";
import {
  requireBoolean,
  requireEnum,
  requireHex64,
  requireIsoDate,
  requirePositiveInteger,
  requireRecord,
  requireString,
} from "./domain-validation.js";
import type { CustomerProfileField } from "./customer-profile.js";
import {
  DOCUMENT_SCAN_STATUSES,
  VAULT_DOCUMENT_CATEGORIES,
  type DocumentScanStatus,
  type VaultDocument,
  type VaultDocumentCategory,
} from "./document-vault.js";

export const REQUIREMENT_ITEM_KINDS = ["field", "document", "constraint", "blocker"] as const;
export type RequirementItemKind = (typeof REQUIREMENT_ITEM_KINDS)[number];

export const REQUIREMENT_ORIGINS = ["explicit", "inferred"] as const;
export type RequirementOrigin = (typeof REQUIREMENT_ORIGINS)[number];

export const REQUIREMENT_SET_STATUSES = [
  "draft",
  "validated",
  "needs_review",
  "superseded",
  "rejected",
] as const;
export type RequirementSetStatus = (typeof REQUIREMENT_SET_STATUSES)[number];

export const REQUIREMENT_KEY_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;

export type RequirementMetadata = Record<string, string | number | boolean>;

export type RequirementItem = {
  requirementId: RequirementId;
  kind: RequirementItemKind;
  key: string;
  label: string;
  mandatory: boolean;
  sourceUrl: string;
  sourceLocator: string;
  sourceHash: string;
  confidence: number;
  origin: RequirementOrigin;
  discoveredAt: string;
  documentCategory?: VaultDocumentCategory;
  acceptedMimeTypes?: string[];
  maxSizeBytes?: number;
  formatHint?: string;
  allowExpired?: boolean;
  condition?: string;
  metadata?: RequirementMetadata;
};

export type RequirementSet = {
  requirementSetId: RequirementSetId;
  applicationId: ApplicationId;
  customerId: CustomerId;
  version: number;
  status: RequirementSetStatus;
  integrationRevision?: string;
  items: RequirementItem[];
  createdAt: string;
  createdBy: string;
  supersedesRequirementSetId?: RequirementSetId;
};

export function validateRequirementItem(input: unknown): RequirementItem {
  const record = requireRecord(input, "Requirement item");
  const kind = requireEnum(record.kind, REQUIREMENT_ITEM_KINDS, "Requirement item kind");
  const origin = requireEnum(record.origin, REQUIREMENT_ORIGINS, "Requirement item origin");
  const key = requireString(record.key, "Requirement key");
  const sourceUrl = requireString(record.sourceUrl, "Requirement source URL");
  const sourceHash = requireHex64(record.sourceHash, "Requirement source hash");
  const confidence = record.confidence;

  if (!REQUIREMENT_KEY_PATTERN.test(key)) {
    throw new Error(
      "Requirement key must start with a letter and contain only lowercase letters, digits, ., _, or -.",
    );
  }

  if (!/^https?:\/\//i.test(sourceUrl)) {
    throw new Error("Requirement source URL must be an HTTP(S) URL.");
  }

  if (
    typeof confidence !== "number" ||
    !Number.isFinite(confidence) ||
    confidence < 0 ||
    confidence > 1
  ) {
    throw new Error("Requirement confidence must be a number between 0 and 1.");
  }

  const item: RequirementItem = {
    requirementId: asRequirementId(requireString(record.requirementId, "Requirement ID")),
    kind,
    key,
    label: requireString(record.label, "Requirement label"),
    mandatory: requireBoolean(record.mandatory, "Requirement mandatory"),
    sourceUrl,
    sourceLocator: requireString(record.sourceLocator, "Requirement source locator"),
    sourceHash,
    confidence,
    origin,
    discoveredAt: requireIsoDate(record.discoveredAt, "Requirement discoveredAt"),
  };

  if (kind === "document") {
    item.documentCategory = requireEnum(
      record.documentCategory,
      VAULT_DOCUMENT_CATEGORIES,
      "Requirement document category",
    );
  } else if (record.documentCategory !== undefined) {
    throw new Error("Only document requirements may set a document category.");
  }

  if (record.acceptedMimeTypes !== undefined) {
    if (!Array.isArray(record.acceptedMimeTypes) || record.acceptedMimeTypes.length === 0) {
      throw new Error("Requirement accepted MIME types must be a non-empty array.");
    }

    const accepted = record.acceptedMimeTypes.map((value) =>
      requireString(value, "Requirement accepted MIME type"),
    );

    if (accepted.some((value) => !/^[a-z]+\/[a-z0-9.+-]+$/i.test(value))) {
      throw new Error("Requirement accepted MIME types are invalid.");
    }

    item.acceptedMimeTypes = accepted;
  }

  if (record.maxSizeBytes !== undefined) {
    item.maxSizeBytes = requirePositiveInteger(record.maxSizeBytes, "Requirement maximum size");

    if (item.maxSizeBytes > 52_428_800) {
      throw new Error("Requirement maximum size must not exceed 50 MB.");
    }
  }

  if (record.formatHint !== undefined) {
    item.formatHint = requireString(record.formatHint, "Requirement format hint");
  }

  if (record.allowExpired !== undefined) {
    item.allowExpired = requireBoolean(record.allowExpired, "Requirement allowExpired");
  }

  if (record.condition !== undefined) {
    item.condition = requireString(record.condition, "Requirement condition");
  }

  if (record.metadata !== undefined) {
    const metadata = requireRecord(record.metadata, "Requirement metadata");
    const validated: RequirementMetadata = {};

    for (const [metadataKey, metadataValue] of Object.entries(metadata)) {
      if (
        typeof metadataValue !== "string" &&
        typeof metadataValue !== "number" &&
        typeof metadataValue !== "boolean"
      ) {
        throw new Error("Requirement metadata values must be strings, numbers, or booleans.");
      }

      if (metadataKey.length === 0 || metadataKey.length > 64) {
        throw new Error("Requirement metadata keys must be 1-64 characters.");
      }

      validated[metadataKey] = metadataValue;
    }

    item.metadata = validated;
  }

  return item;
}

export function validateRequirementSet(input: unknown): RequirementSet {
  const record = requireRecord(input, "Requirement set");
  const status = requireEnum(record.status, REQUIREMENT_SET_STATUSES, "Requirement set status");

  if (!Array.isArray(record.items) || record.items.length === 0) {
    throw new Error("Requirement set items are required.");
  }

  const items = record.items.map(validateRequirementItem);
  const ids = new Set(items.map((item) => item.requirementId));
  const keys = new Set(items.map((item) => item.key));

  if (ids.size !== items.length || keys.size !== items.length) {
    throw new Error("Duplicate requirement IDs or keys are not allowed.");
  }

  if (status === "validated" && items.some((item) => item.origin === "inferred")) {
    throw new Error("Inferred requirements cannot be marked validated without explicit review.");
  }

  const set: RequirementSet = {
    requirementSetId: asRequirementSetId(
      requireString(record.requirementSetId, "Requirement set ID"),
    ),
    applicationId: asApplicationId(requireString(record.applicationId, "Application ID")),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    version: requirePositiveInteger(record.version, "Requirement set version"),
    status,
    items,
    createdAt: requireIsoDate(record.createdAt, "Requirement set createdAt"),
    createdBy: requireString(record.createdBy, "Requirement set createdBy"),
  };

  if (record.integrationRevision !== undefined) {
    set.integrationRevision = requireString(
      record.integrationRevision,
      "Requirement integration revision",
    );
  }

  if (record.supersedesRequirementSetId !== undefined) {
    set.supersedesRequirementSetId = asRequirementSetId(
      requireString(record.supersedesRequirementSetId, "Superseded requirement set ID"),
    );
  }

  return set;
}

export const REQUIREMENT_GAP_STATUSES = [
  "ready",
  "missing_information",
  "missing_document",
  "expired",
  "scan_pending",
  "unavailable",
  "needs_replacement",
  "needs_confirmation",
  "needs_review",
] as const;
export type RequirementGapStatus = (typeof REQUIREMENT_GAP_STATUSES)[number];

export const DOCUMENT_REVIEW_STATUSES = ["approved", "changes_requested", "rejected"] as const;
export type DocumentReviewStatus = (typeof DOCUMENT_REVIEW_STATUSES)[number];

export type VaultDocumentCandidate = {
  document: VaultDocument;
  scanStatus: DocumentScanStatus;
  reviewStatus?: DocumentReviewStatus;
};

export type RequirementGapItem = {
  requirementItemId: RequirementId;
  kind: RequirementItemKind;
  key: string;
  label: string;
  mandatory: boolean;
  status: RequirementGapStatus;
  reason?: string;
  resolvedDocumentId?: DocumentId;
  resolvedDocumentVersionId?: DocumentVersionId;
  resolvedProfileField?: string;
};

export type GapSummary = {
  total: number;
  ready: number;
  actionRequired: number;
  blockers: number;
  needsReview: number;
};

export const GAP_REPORT_STATUSES = [
  "complete",
  "requires_customer_action",
  "requires_review",
] as const;
export type GapReportStatus = (typeof GAP_REPORT_STATUSES)[number];

export type GapReport = {
  gapReportId: GapReportId;
  requirementSetId: RequirementSetId;
  applicationId: ApplicationId;
  customerId: CustomerId;
  status: GapReportStatus;
  items: RequirementGapItem[];
  summary: GapSummary;
  createdAt: string;
};

export type GapAnalysisInput = {
  requirementSet: RequirementSet;
  profileFields: CustomerProfileField[];
  documents: VaultDocumentCandidate[];
  now?: Date;
};

const CUSTOMER_ACTIONABLE_STATUSES: ReadonlySet<RequirementGapStatus> = new Set([
  "missing_information",
  "missing_document",
  "expired",
  "needs_replacement",
]);

export function buildGapReport(
  input: GapAnalysisInput,
  options: { gapReportId?: GapReportId; now?: Date } = {},
): GapReport {
  const now = options.now ?? input.now ?? new Date();
  const { requirementSet } = input;
  const cvFallback = findUsableCvFallback(input.documents, requirementSet.customerId, now);
  const analyzedItems = requirementSet.items.map((item) =>
    analyzeRequirementItem(
      item,
      requirementSet.customerId,
      input.profileFields,
      input.documents,
      now,
    ),
  );
  // A clean vault CV is an allowed source for missing profile fields: let the
  // AI extraction step fill them from the CV instead of blocking on customer
  // input first. The AI result still passes through customer/operator approval.
  const items =
    cvFallback === undefined
      ? analyzedItems
      : analyzedItems.map((item) =>
          item.kind === "field" && item.status === "missing_information"
            ? { ...item, status: "needs_review" as const, reason: "available_from_cv" }
            : item,
        );
  const summary = summarizeGaps(requirementSet.items, items);
  const status: GapReportStatus =
    summary.blockers > 0 || summary.needsReview > 0
      ? "requires_review"
      : summary.actionRequired > 0
        ? "requires_customer_action"
        : "complete";

  return {
    gapReportId: options.gapReportId ?? asGapReportId(crypto.randomUUID()),
    requirementSetId: requirementSet.requirementSetId,
    applicationId: requirementSet.applicationId,
    customerId: requirementSet.customerId,
    status,
    items,
    summary,
    createdAt: now.toISOString(),
  };
}

export function selectRequestableGaps(report: GapReport): RequirementGapItem[] {
  return report.items.filter(
    (item) =>
      item.status !== "ready" &&
      item.status !== "needs_review" &&
      item.status !== "needs_confirmation" &&
      (item.kind === "document" || item.kind === "field"),
  );
}

function findUsableCvFallback(
  documents: VaultDocumentCandidate[],
  customerId: CustomerId,
  now: Date,
): VaultDocumentCandidate | undefined {
  return documents
    .filter((candidate) => {
      const document = candidate.document;
      return (
        document.customerId === customerId &&
        document.category === "cv" &&
        document.scope === "vault" &&
        document.reusable &&
        document.status === "active" &&
        !isExpired(document.expiresAt, now) &&
        candidate.scanStatus === "clean" &&
        candidate.reviewStatus !== "rejected" &&
        candidate.reviewStatus !== "changes_requested"
      );
    })
    .sort(
      (left, right) => Date.parse(right.document.updatedAt) - Date.parse(left.document.updatedAt),
    )[0];
}

function analyzeRequirementItem(
  item: RequirementItem,
  customerId: CustomerId,
  profileFields: CustomerProfileField[],
  documents: VaultDocumentCandidate[],
  now: Date,
): RequirementGapItem {
  const base: RequirementGapItem = {
    requirementItemId: item.requirementId,
    kind: item.kind,
    key: item.key,
    label: item.label,
    mandatory: item.mandatory,
    status: "needs_review",
  };

  if (item.kind === "blocker") {
    return { ...base, reason: "blocker_requires_human" };
  }

  if (item.kind === "constraint") {
    return { ...base, reason: "operator_review_required" };
  }

  if (item.origin === "inferred") {
    return { ...base, status: "needs_confirmation", reason: "inferred_requirement" };
  }

  if (item.kind === "field") {
    const field = profileFields.find(
      (candidate) =>
        candidate.field === item.key &&
        candidate.value.trim().length > 0 &&
        candidate.status !== "rejected" &&
        candidate.status !== "superseded",
    );

    return field === undefined
      ? { ...base, status: "missing_information" }
      : { ...base, status: "ready", resolvedProfileField: field.field };
  }

  return analyzeDocumentRequirement(item, customerId, documents, now, base);
}

function analyzeDocumentRequirement(
  item: RequirementItem,
  customerId: CustomerId,
  documents: VaultDocumentCandidate[],
  now: Date,
  base: RequirementGapItem,
): RequirementGapItem {
  const category = item.documentCategory;

  if (category === undefined) {
    return { ...base, status: "needs_review", reason: "document_category_missing" };
  }

  const candidates = documents.filter(
    (candidate) =>
      candidate.document.customerId === customerId &&
      candidate.document.category === category &&
      candidate.document.scope === "vault" &&
      candidate.document.reusable &&
      candidate.document.status !== "superseded" &&
      candidate.document.status !== "purged" &&
      candidate.document.status !== "revoked",
  );

  if (candidates.length === 0) {
    return { ...base, status: "missing_document" };
  }

  const usable = candidates.filter((candidate) => {
    const review = candidate.reviewStatus;
    return review !== "rejected" && review !== "changes_requested";
  });

  if (usable.length === 0) {
    return { ...base, status: "needs_replacement" };
  }

  if (usable.length > 1) {
    const cleanCurrent = usable.filter(
      (candidate) =>
        candidate.scanStatus === "clean" &&
        candidate.document.status === "active" &&
        !isExpired(candidate.document.expiresAt, now),
    );

    if (cleanCurrent.length !== 1) {
      return {
        ...base,
        status: "needs_confirmation",
        reason: "multiple_candidate_documents",
      };
    }

    return readyDocumentGap(base, cleanCurrent[0]!);
  }

  const candidate = usable[0]!;

  if (candidate.reviewStatus === "rejected") {
    return { ...base, status: "needs_replacement" };
  }

  if (candidate.scanStatus === "pending") {
    return { ...base, status: "scan_pending" };
  }

  if (
    candidate.scanStatus === "suspicious" ||
    candidate.scanStatus === "malicious" ||
    candidate.scanStatus === "error"
  ) {
    return { ...base, status: "unavailable" };
  }

  const expired =
    candidate.document.status === "expired" || isExpired(candidate.document.expiresAt, now);

  if (expired && item.allowExpired !== true) {
    return { ...base, status: "expired" };
  }

  return readyDocumentGap(base, candidate);
}

function readyDocumentGap(
  base: RequirementGapItem,
  candidate: VaultDocumentCandidate,
): RequirementGapItem {
  return {
    ...base,
    status: "ready",
    resolvedDocumentId: candidate.document.documentId,
    resolvedDocumentVersionId: candidate.document.currentVersionId,
  };
}

function isExpired(expiresAt: string | undefined, now: Date): boolean {
  return expiresAt !== undefined && Date.parse(expiresAt) <= now.getTime();
}

function summarizeGaps(requirements: RequirementItem[], items: RequirementGapItem[]): GapSummary {
  const blockers = requirements.filter((item) => item.kind === "blocker").length;
  const ready = items.filter((item) => item.status === "ready").length;
  const needsReview = items.filter(
    (item) => item.status === "needs_review" || item.status === "needs_confirmation",
  ).length;
  const actionRequired = items.filter((item) =>
    CUSTOMER_ACTIONABLE_STATUSES.has(item.status),
  ).length;

  return {
    total: items.length,
    ready,
    actionRequired,
    blockers,
    needsReview,
  };
}

export const DOCUMENT_REQUEST_STATUSES = [
  "open",
  "notified",
  "uploading",
  "validating",
  "scan_pending",
  "ready",
  "partially_ready",
  "expired",
  "cancelled",
] as const;
export type DocumentRequestStatus = (typeof DOCUMENT_REQUEST_STATUSES)[number];

export const DOCUMENT_REQUEST_ITEM_STATUSES = [
  "pending",
  "uploaded",
  "validating",
  "scan_pending",
  "ready",
  "rejected",
  "cancelled",
] as const;
export type DocumentRequestItemStatus = (typeof DOCUMENT_REQUEST_ITEM_STATUSES)[number];

export const UPLOAD_TOKEN_MAX_TTL_SECONDS = 1800;
// Owner decision 2026-12-27: the same QR/code stays usable for its 30-minute
// lifetime with unlimited uploads. Keep the PostgreSQL integer maximum as the
// stored cap so existing explicit small maxUses limits still work.
export const UPLOAD_TOKEN_MAX_USES = 2_147_483_647;

export type DocumentUploadToken = {
  tokenId: UploadTokenId;
  tokenHash: string;
  requestId: string;
  customerId: CustomerId;
  createdAt: string;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  revokedAt?: string;
};

export type UploadTokenUseResult =
  | { ok: true }
  | { ok: false; reason: "expired" | "revoked" | "exhausted" };

export function validateDocumentUploadToken(input: unknown): DocumentUploadToken {
  const record = requireRecord(input, "Document upload token");
  const createdAt = requireIsoDate(record.createdAt, "Document upload token createdAt");
  const expiresAt = requireIsoDate(record.expiresAt, "Document upload token expiresAt");
  const ttlSeconds = (Date.parse(expiresAt) - Date.parse(createdAt)) / 1000;
  const maxUses = requirePositiveInteger(record.maxUses, "Document upload token maxUses");
  const usedCount = record.usedCount;

  if (ttlSeconds <= 0 || ttlSeconds > UPLOAD_TOKEN_MAX_TTL_SECONDS) {
    throw new Error(
      `Document upload token TTL must be greater than 0 and at most ${UPLOAD_TOKEN_MAX_TTL_SECONDS} seconds.`,
    );
  }

  if (maxUses > UPLOAD_TOKEN_MAX_USES) {
    throw new Error(`Document upload token maxUses must not exceed ${UPLOAD_TOKEN_MAX_USES}.`);
  }

  if (
    typeof usedCount !== "number" ||
    !Number.isInteger(usedCount) ||
    usedCount < 0 ||
    usedCount > maxUses
  ) {
    throw new Error("Document upload token usedCount is invalid.");
  }

  const token: DocumentUploadToken = {
    tokenId: asUploadTokenId(requireString(record.tokenId, "Document upload token ID")),
    tokenHash: requireHex64(record.tokenHash, "Document upload token hash"),
    requestId: requireString(record.requestId, "Document request ID"),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    createdAt,
    expiresAt,
    maxUses,
    usedCount,
  };

  if (record.revokedAt !== undefined) {
    token.revokedAt = requireIsoDate(record.revokedAt, "Document upload token revokedAt");
  }

  return token;
}

export function canUseDocumentUploadToken(
  token: DocumentUploadToken,
  now: Date = new Date(),
): UploadTokenUseResult {
  if (token.revokedAt !== undefined) {
    return { ok: false, reason: "revoked" };
  }

  if (Date.parse(token.expiresAt) <= now.getTime()) {
    return { ok: false, reason: "expired" };
  }

  if (token.usedCount >= token.maxUses) {
    return { ok: false, reason: "exhausted" };
  }

  return { ok: true };
}

export type DocumentRequestItem = {
  requirementItemId: RequirementId;
  kind: RequirementItemKind;
  key: string;
  label: string;
  status: DocumentRequestItemStatus;
  documentCategory?: VaultDocumentCategory;
  acceptedMimeTypes?: string[];
  maxSizeBytes?: number;
  formatHint?: string;
  resolvedDocumentVersionId?: DocumentVersionId;
};

export type DocumentRequest = {
  requestId: string;
  tenantId: string;
  customerId: CustomerId;
  applicationId: ApplicationId;
  requirementSetId: RequirementSetId;
  gapReportId: GapReportId;
  status: DocumentRequestStatus;
  expiresAt: string;
  createdAt: string;
  items: DocumentRequestItem[];
};

export function evaluateRequestProgress(items: DocumentRequestItem[]): DocumentRequestStatus {
  const active = items.filter((item) => item.status !== "cancelled");

  if (active.length === 0) {
    return "cancelled";
  }

  if (active.every((item) => item.status === "ready")) {
    return "ready";
  }

  if (active.some((item) => item.status === "scan_pending")) {
    return "scan_pending";
  }

  if (active.some((item) => item.status === "validating" || item.status === "uploaded")) {
    return "validating";
  }

  if (active.some((item) => item.status === "ready")) {
    return "partially_ready";
  }

  return "uploading";
}

export function shouldResumeAutopilot(items: DocumentRequestItem[]): boolean {
  const required = items.filter((item) => item.status !== "cancelled");
  return required.length > 0 && required.every((item) => item.status === "ready");
}

/**
 * QR payloads carry only an opaque, high-entropy token. Request IDs, customer
 * details, document names, and storage paths must never appear in the URL.
 */
export function buildDocumentRequestQrUrl(baseUrl: string, rawToken: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
    throw new Error("Document request token must be 32 bytes encoded as base64url.");
  }

  let url: URL;

  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("Document request base URL must be a valid URL.");
  }

  const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";

  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
    throw new Error("Document request base URL must use HTTPS.");
  }

  return new URL(`/portal/document-requests/${rawToken}`, url.origin).toString();
}

export function isDocumentScanStatus(value: string): value is DocumentScanStatus {
  return (DOCUMENT_SCAN_STATUSES as readonly string[]).includes(value);
}
