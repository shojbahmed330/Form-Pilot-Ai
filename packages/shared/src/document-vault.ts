import {
  asCustomerId,
  asDocumentId,
  asDocumentVersionId,
  type CustomerId,
  type DocumentId,
  type DocumentVersionId,
} from "./domain-ids.js";
import {
  requireBoolean,
  requireEnum,
  requireHex64,
  requireIsoDate,
  requireOpaqueStorageKey,
  requirePositiveInteger,
  requireRecord,
  requireString,
} from "./domain-validation.js";

// Built-in category choices offered by the upload UI. Custom document types
// (for example trade_license, tin_certificate) are allowed as lowercase keys
// so applications can request any missing document through the vault/QR flow.
export const VAULT_DOCUMENT_CATEGORIES = [
  "passport",
  "id_card",
  "proof_of_address",
  "cv",
  "other",
] as const;
export const VAULT_DOCUMENT_CATEGORY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
export type VaultDocumentCategory = string;

export function isVaultDocumentCategory(value: unknown): value is VaultDocumentCategory {
  return typeof value === "string" && VAULT_DOCUMENT_CATEGORY_PATTERN.test(value);
}

export function requireVaultDocumentCategory(value: unknown, label: string): VaultDocumentCategory {
  if (!isVaultDocumentCategory(value)) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}

export const VAULT_DOCUMENT_SCOPES = ["vault", "application_temporary"] as const;
export type VaultDocumentScope = (typeof VAULT_DOCUMENT_SCOPES)[number];

export const VAULT_DOCUMENT_STATUSES = [
  "active",
  "expired",
  "superseded",
  "revoked",
  "purged",
] as const;
export type VaultDocumentStatus = (typeof VAULT_DOCUMENT_STATUSES)[number];

export const DOCUMENT_SCAN_STATUSES = [
  "pending",
  "clean",
  "suspicious",
  "malicious",
  "error",
] as const;
export type DocumentScanStatus = (typeof DOCUMENT_SCAN_STATUSES)[number];

export const VAULT_DOCUMENT_SOURCES = [
  "customer_upload",
  "staff_upload",
  "qr_upload",
  "import",
] as const;
export type VaultDocumentSource = (typeof VAULT_DOCUMENT_SOURCES)[number];

/**
 * Reusable customer document metadata. The file content lives in private
 * storage; this contract stores only metadata and an opaque storage key.
 */
export type VaultDocument = {
  documentId: DocumentId;
  customerId: CustomerId;
  category: VaultDocumentCategory;
  scope: VaultDocumentScope;
  reusable: boolean;
  status: VaultDocumentStatus;
  currentVersionId: DocumentVersionId;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type VaultDocumentVersion = {
  documentVersionId: DocumentVersionId;
  documentId: DocumentId;
  customerId: CustomerId;
  version: number;
  sha256: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  scanStatus: DocumentScanStatus;
  source: VaultDocumentSource;
  uploadedAt: string;
  expiresAt?: string;
};

export function validateVaultDocument(input: unknown): VaultDocument {
  const record = requireRecord(input, "Vault document");
  const scope = requireEnum(record.scope, VAULT_DOCUMENT_SCOPES, "Vault document scope");
  const reusable = requireBoolean(record.reusable, "Vault document reusable");

  if (scope === "application_temporary" && reusable) {
    throw new Error("Application-temporary files cannot be marked reusable.");
  }

  const document: VaultDocument = {
    documentId: asDocumentId(requireString(record.documentId, "Document ID")),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    category: requireVaultDocumentCategory(record.category, "Vault document category"),
    scope,
    reusable,
    status: requireEnum(record.status, VAULT_DOCUMENT_STATUSES, "Vault document status"),
    currentVersionId: asDocumentVersionId(
      requireString(record.currentVersionId, "Current document version ID"),
    ),
    createdAt: requireIsoDate(record.createdAt, "Vault document createdAt"),
    updatedAt: requireIsoDate(record.updatedAt, "Vault document updatedAt"),
  };

  if (record.expiresAt !== undefined) {
    document.expiresAt = requireIsoDate(record.expiresAt, "Vault document expiresAt");
  }

  return document;
}

export function validateVaultDocumentVersion(input: unknown): VaultDocumentVersion {
  const record = requireRecord(input, "Vault document version");
  const version: VaultDocumentVersion = {
    documentVersionId: asDocumentVersionId(
      requireString(record.documentVersionId, "Document version ID"),
    ),
    documentId: asDocumentId(requireString(record.documentId, "Document ID")),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    version: requirePositiveInteger(record.version, "Document version"),
    sha256: requireHex64(record.sha256, "Document version sha256"),
    mimeType: requireString(record.mimeType, "Document MIME type"),
    sizeBytes: requirePositiveInteger(record.sizeBytes, "Document size"),
    storageKey: requireOpaqueStorageKey(record.storageKey, "Document storage key"),
    scanStatus: requireEnum(record.scanStatus, DOCUMENT_SCAN_STATUSES, "Document scan status"),
    source: requireEnum(record.source, VAULT_DOCUMENT_SOURCES, "Document source"),
    uploadedAt: requireIsoDate(record.uploadedAt, "Document uploadedAt"),
  };

  if (record.expiresAt !== undefined) {
    version.expiresAt = requireIsoDate(record.expiresAt, "Document version expiresAt");
  }

  return version;
}
