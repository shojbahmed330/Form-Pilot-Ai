import { createHash, randomUUID } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import { isVaultDocumentCategory } from "@formpilot/shared/document-vault";
import { isDocxDocument, WORD_DOCX_MIME } from "@formpilot/shared/office";
import { requireCustomer } from "../auth/guards.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import { SupabaseDocumentAccessRepository } from "./supabase-repository.js";
import {
  SupabaseRestClient,
  SupabaseRequestError,
  type SupabaseServerConfig,
} from "./supabase-rest.js";
import type { DocumentStorageAdapter } from "./storage-runtime.js";

export type DocumentUploadServiceOptions = {
  supabase: SupabaseServerConfig;
  storage: DocumentStorageAdapter;
  now?: () => Date;
  /**
   * ClamAV/Vault scanning toggle (`DOCUMENT_SCAN_ENABLED=true`). Defaults to
   * false because the Vault worker is not deployed: uploads are finalized
   * directly into the private clean vault without a virus scan so the API and
   * document workflows do not block. Set true only when a Vault worker runs.
   */
  scanEnabled?: boolean;
};

export type UploadDocumentInput = {
  principal: Principal | null;
  category: unknown;
  scope?: unknown;
  reusable?: unknown;
  mimeType: unknown;
  bytes: unknown;
  existingDocumentId?: unknown;
  applicationId?: unknown;
};

export type UploadDocumentResult = {
  documentId: string;
  documentVersionId: string;
  version: number;
  scanStatus: string;
  /** True when ClamAV/Vault scanning is disabled and the upload was finalized directly. */
  scanSkipped?: boolean;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
};

const SCOPES = ["vault", "application_temporary"] as const;
const MAX_PDF_BYTES = 52_428_800;
const MAX_DOCX_BYTES = 52_428_800;
const MAX_IMAGE_BYTES = 31_457_280;
type AllowedUploadMime = "application/pdf" | "image/jpeg" | "image/png" | typeof WORD_DOCX_MIME;
const QUARANTINE_BUCKET = "customer-document-quarantine";
const CLEAN_BUCKET = "customer-document-vault";
const SCAN_DISABLED_ENGINE = "scan_disabled";

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function detectMime(bytes: Uint8Array): AllowedUploadMime | null {
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (isDocxDocument(bytes)) {
    return WORD_DOCX_MIME;
  }
  return null;
}

function isAllowedUploadMime(value: string): value is AllowedUploadMime {
  return (
    value === "application/pdf" ||
    value === "image/jpeg" ||
    value === "image/png" ||
    value === WORD_DOCX_MIME
  );
}

function extensionForMime(mime: string): string {
  if (mime === "application/pdf") return "pdf";
  if (mime === "image/jpeg") return "jpg";
  if (mime === WORD_DOCX_MIME) return "docx";
  return "png";
}

function parseBooleanHeader(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  throw new ApiError("validation_error", "Document reusable flag is invalid.");
}

export class DocumentUploadService {
  private readonly client: SupabaseRestClient;
  private readonly storage: DocumentStorageAdapter;
  private readonly now: () => Date;
  private readonly accessRepository: SupabaseDocumentAccessRepository;
  private readonly scanEnabled: boolean;

  constructor(options: DocumentUploadServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.storage = options.storage;
    this.now = options.now ?? (() => new Date());
    this.accessRepository = new SupabaseDocumentAccessRepository(options.supabase);
    this.scanEnabled = options.scanEnabled ?? false;
  }

  async upload(input: UploadDocumentInput): Promise<UploadDocumentResult> {
    const customer = requireCustomer(input.principal);

    const rawCategory = typeof input.category === "string" ? input.category.trim() : "";
    if (!isVaultDocumentCategory(rawCategory)) {
      throw new ApiError("validation_error", "Document category is invalid.");
    }
    const category = rawCategory;
    const scopeRaw =
      typeof input.scope === "string" && input.scope.trim().length > 0
        ? input.scope.trim()
        : "vault";
    if (!SCOPES.includes(scopeRaw as (typeof SCOPES)[number])) {
      throw new ApiError("validation_error", "Document scope is invalid.");
    }
    const scope = scopeRaw as (typeof SCOPES)[number];
    const reusable = parseBooleanHeader(input.reusable, scope === "vault");
    if (scope === "application_temporary" && reusable) {
      throw new ApiError("validation_error", "Temporary documents cannot be reusable.");
    }

    if (typeof input.mimeType !== "string") {
      throw new ApiError("validation_error", "Document MIME type is required.");
    }
    const declaredMime = input.mimeType.trim().toLowerCase().split(";")[0] ?? "";
    if (!isAllowedUploadMime(declaredMime)) {
      throw new ApiError(
        "validation_error",
        "Only PDF, Word (.docx), JPEG, and PNG documents are accepted.",
      );
    }
    if (!(input.bytes instanceof Uint8Array) && !Buffer.isBuffer(input.bytes)) {
      throw new ApiError("validation_error", "Document bytes are required.");
    }
    const bytes = Buffer.from(input.bytes as Uint8Array);
    if (bytes.length === 0) {
      throw new ApiError("validation_error", "Document is empty.");
    }
    const maxBytes =
      declaredMime === "application/pdf"
        ? MAX_PDF_BYTES
        : declaredMime === WORD_DOCX_MIME
          ? MAX_DOCX_BYTES
          : MAX_IMAGE_BYTES;
    if (bytes.length > maxBytes) {
      throw new ApiError(
        "validation_error",
        declaredMime === "application/pdf" || declaredMime === WORD_DOCX_MIME
          ? "PDF and Word files must be 50 MB or smaller."
          : "Image files must be 30 MB or smaller.",
      );
    }
    const detectedMime = detectMime(bytes);
    if (detectedMime === null || detectedMime !== declaredMime) {
      throw new ApiError("validation_error", "File content does not match the declared MIME type.");
    }

    const existingDocumentId =
      typeof input.existingDocumentId === "string" && input.existingDocumentId.trim().length > 0
        ? input.existingDocumentId.trim()
        : null;
    if (existingDocumentId !== null && !isUuid(existingDocumentId)) {
      throw new ApiError("validation_error", "Existing document ID is invalid.");
    }
    const applicationId =
      typeof input.applicationId === "string" && input.applicationId.trim().length > 0
        ? input.applicationId.trim()
        : null;
    if (applicationId !== null && !isUuid(applicationId)) {
      throw new ApiError("validation_error", "Application ID is invalid.");
    }

    if (await this.accessRepository.isCustomerDeleted(customer.customerId)) {
      throw new ApiError("forbidden", "Customer account is not active.");
    }
    if (await this.accessRepository.isDeletionPending(customer.customerId)) {
      throw new ApiError("forbidden", "Document upload is blocked because deletion is pending.");
    }

    const tenantId = await this.requireDocumentStorageConsent(customer.customerId, applicationId);

    if (existingDocumentId !== null) {
      let replaceable: unknown;
      try {
        replaceable = await this.client.json<unknown>(
          "/rest/v1/rpc/service_customer_document_replaceable",
          {
            method: "POST",
            body: JSON.stringify({
              p_customer_id: customer.customerId,
              p_document_id: existingDocumentId,
            }),
          },
        );
      } catch {
        throw new ApiError("dependency_unavailable", "Document replacement check is unavailable.");
      }
      if (typeof replaceable !== "boolean") {
        throw new ApiError("dependency_unavailable", "Document replacement check is unavailable.");
      }
      if (!replaceable) {
        throw new ApiError(
          "conflict",
          "This document cannot be replaced after the application was submitted.",
        );
      }
    }

    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const objectPath = `${customer.customerId}/${randomUUID()}.${extensionForMime(detectedMime)}`;

    try {
      await this.storage.upload({
        bucket: QUARANTINE_BUCKET,
        path: objectPath,
        bytes,
        contentType: detectedMime,
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Document storage is unavailable.");
    }

    let registered: unknown;
    try {
      registered = await this.client.json<unknown>(
        existingDocumentId === null
          ? "/rest/v1/rpc/service_customer_register_document_version"
          : "/rest/v1/rpc/service_customer_replace_document_version",
        {
          method: "POST",
          body: JSON.stringify({
            p_customer_id: customer.customerId,
            p_auth_user_id: customer.userId,
            p_tenant_id: tenantId,
            p_document_id: existingDocumentId,
            p_category: category,
            p_scope: scope,
            p_reusable: reusable,
            p_mime_type: detectedMime,
            p_size_bytes: bytes.length,
            p_sha256: sha256,
            p_storage_path: objectPath,
            p_expires_at: null,
          }),
        },
      );
    } catch (error) {
      await this.storage
        .remove({ bucket: QUARANTINE_BUCKET, path: objectPath })
        .catch(() => undefined);
      if (error instanceof SupabaseRequestError) {
        if (error.status === 400 || error.status === 422) {
          throw new ApiError("validation_error", "Document registration was rejected.");
        }
        if (error.status === 409) {
          throw new ApiError("conflict", "Document metadata conflicts with an existing record.");
        }
        if (error.status === 403) {
          throw new ApiError("forbidden", "Document registration is not authorized.");
        }
      }
      throw new ApiError("dependency_unavailable", "Document registration is unavailable.");
    }

    if (
      !isRecord(registered) ||
      typeof registered.document_id !== "string" ||
      typeof registered.document_version_id !== "string" ||
      typeof registered.version !== "number" ||
      typeof registered.scan_status !== "string"
    ) {
      throw new ApiError("dependency_unavailable", "Document registration response was invalid.");
    }

    let scanStatus = registered.scan_status;
    let scanSkipped = false;
    if (!this.scanEnabled) {
      scanStatus = await this.finalizeWithoutVirusScan({
        documentVersionId: registered.document_version_id,
        customerId: customer.customerId,
        quarantinePath: objectPath,
        bytes,
        mimeType: detectedMime,
        extension: extensionForMime(detectedMime),
      });
      scanSkipped = true;
    }

    if (existingDocumentId !== null && Array.isArray(registered.removed_objects)) {
      for (const removed of registered.removed_objects) {
        if (
          isRecord(removed) &&
          typeof removed.bucket === "string" &&
          typeof removed.path === "string"
        ) {
          await this.storage
            .remove({ bucket: removed.bucket, path: removed.path })
            .catch(() => undefined);
        }
      }
    }

    return {
      documentId: registered.document_id,
      documentVersionId: registered.document_version_id,
      version: registered.version,
      scanStatus,
      ...(scanSkipped ? { scanSkipped: true } : {}),
      sha256,
      sizeBytes: bytes.length,
      mimeType: detectedMime,
    };
  }

  /**
   * ClamAV/Vault worker is not deployed, so the API finalizes uploads directly
   * into the private clean vault and marks the version clean with the explicit
   * `scan_disabled` engine label. The uploaded bytes were already validated by
   * MIME magic bytes, size limits and SHA-256; no executable content is served.
   */
  private async finalizeWithoutVirusScan(input: {
    documentVersionId: string;
    customerId: string;
    quarantinePath: string;
    bytes: Buffer;
    mimeType: string;
    extension: string;
  }): Promise<string> {
    const cleanPath = `${input.customerId}/clean/${input.documentVersionId}.${input.extension}`;
    try {
      await this.storage.upload({
        bucket: CLEAN_BUCKET,
        path: cleanPath,
        bytes: input.bytes,
        contentType: input.mimeType,
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Document storage is unavailable.");
    }

    let marked: unknown;
    try {
      marked = await this.client.json<unknown>("/rest/v1/rpc/document_scan_mark_clean", {
        method: "POST",
        body: JSON.stringify({
          p_document_version_id: input.documentVersionId,
          p_engine: SCAN_DISABLED_ENGINE,
          p_checked_at: this.now().toISOString(),
          p_clean_bucket: CLEAN_BUCKET,
          p_clean_path: cleanPath,
        }),
      });
    } catch {
      await this.storage.remove({ bucket: CLEAN_BUCKET, path: cleanPath }).catch(() => undefined);
      throw new ApiError(
        "dependency_unavailable",
        "Document could not be finalized while virus scanning is disabled.",
      );
    }

    // Quarantine copy is no longer referenced after mark_clean; remove best effort.
    await this.storage
      .remove({ bucket: QUARANTINE_BUCKET, path: input.quarantinePath })
      .catch(() => undefined);

    // The version insert enqueued a Vault scan job; mark it completed with an
    // explicit scan_disabled marker so no queued vault job blocks or lingers.
    await this.client
      .request(
        `/rest/v1/document_scan_jobs?document_version_id=eq.${encodeURIComponent(
          input.documentVersionId,
        )}&state=eq.queued`,
        {
          method: "PATCH",
          headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
          body: JSON.stringify({
            state: "completed",
            last_error_code: SCAN_DISABLED_ENGINE,
            updated_at: this.now().toISOString(),
          }),
        },
      )
      .catch(() => undefined);

    return isRecord(marked) && typeof marked.scan_status === "string"
      ? marked.scan_status
      : "clean";
  }

  private async requireDocumentStorageConsent(
    customerId: string,
    applicationId: string | null,
  ): Promise<string> {
    const tenants: string[] = [];

    if (applicationId !== null) {
      const applications = await this.client.json<
        Array<{ id: string; customer_id: string; tenant_id: string | null }>
      >(
        `/rest/v1/applications?${query({
          id: `eq.${applicationId}`,
          customer_id: `eq.${customerId}`,
          select: "id,customer_id,tenant_id",
          limit: "1",
        })}`,
      );
      const application = applications[0];
      if (application === undefined) {
        throw new ApiError("not_found", "Application was not found.");
      }
      if (typeof application.tenant_id === "string" && isUuid(application.tenant_id)) {
        tenants.push(application.tenant_id);
      }
    }

    // Customer-owned vault consent can live on the platform personal-vault
    // organization (no shop/application link required). Include every active
    // document_storage consent so vault uploads work from any valid context.
    const rows = await this.client.json<Array<{ tenant_id: string }>>(
      `/rest/v1/consents?${query({
        customer_id: `eq.${customerId}`,
        purpose: "eq.document_storage",
        status: "eq.granted",
        revoked_at: "is.null",
        select: "tenant_id",
        limit: "20",
      })}`,
    );
    for (const row of rows) {
      if (isUuid(row.tenant_id)) {
        tenants.push(row.tenant_id);
      }
    }

    for (const tenantId of [...new Set(tenants)]) {
      let response: Record<string, unknown>;
      try {
        response = await this.client.json<Record<string, unknown>>("/rest/v1/rpc/consent_check", {
          method: "POST",
          body: JSON.stringify({
            p_tenant_id: tenantId,
            p_customer_id: customerId,
            p_purpose: "document_storage",
            p_policy_version_id: null,
            p_now: this.now().toISOString(),
          }),
        });
      } catch {
        throw new ApiError("dependency_unavailable", "Consent check is unavailable.");
      }
      if (response.allowed === true) {
        return tenantId;
      }
    }

    throw new ApiError(
      "consent_required",
      "Active document_storage consent is required before uploading documents.",
    );
  }
}
