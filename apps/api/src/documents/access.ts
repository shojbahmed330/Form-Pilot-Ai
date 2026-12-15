import type { StaffRole } from "@formpilot/shared/permissions";
import { requireCustomer, requireStaff } from "../auth/guards.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";

export const SIGNED_URL_DEFAULT_TTL_SECONDS = 300;
export const SIGNED_URL_MIN_TTL_SECONDS = 30;
export const SIGNED_URL_MAX_TTL_SECONDS = 3_600;

export type DocumentStatus = "active" | "expired" | "superseded" | "revoked" | "purged";
export type DocumentScanStatus = "pending" | "clean" | "suspicious" | "malicious" | "error";

export type DocumentAccessRecord = {
  documentId: string;
  customerId: string;
  status: DocumentStatus;
  scanStatus?: DocumentScanStatus;
  bucket: string;
  objectPath: string;
};

/**
 * Staff authorization is delegated to a trusted database check that mirrors the
 * customer_documents staff RLS policy. The API never derives staff access from
 * a client-supplied tenant, shop, role, or assignment claim.
 */
export type StaffDocumentAccessContext = {
  customerId: string;
  tenantId: string;
  authUserId: string;
  role: StaffRole;
};

export type DocumentAccessRepository = {
  findDocument(documentId: string): Promise<DocumentAccessRecord | undefined>;
  isDeletionPending(customerId: string): Promise<boolean>;
  isCustomerDeleted(customerId: string): Promise<boolean>;
  canStaffReadDocument(input: StaffDocumentAccessContext): Promise<boolean>;
};

export type SignedUrlIssuer = {
  createSignedUrl(input: {
    bucket: string;
    objectPath: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: string }>;
};

export type SignedDocumentUrlRequest = {
  documentId: string;
  expiresInSeconds?: number;
};

export type AuthorizedDocumentAccess = {
  document: DocumentAccessRecord;
  expiresInSeconds: number;
};

export type SignedDocumentUrlResult = {
  documentId: string;
  url: string;
  expiresAt: string;
};

/**
 * Centralized deletion-aware document authorization. This must run before any
 * signed URL is created or any document bytes are decrypted/streamed.
 *
 * Customer documents are customer-owned and shop-independent (A-27), so a
 * customer may read only their own document. Staff access is resolved by the
 * trusted database check, which requires an active tenant grant plus owner/
 * admin or an explicit customer assignment.
 */
export async function authorizeDocumentAccess(
  principal: Principal | null,
  request: SignedDocumentUrlRequest,
  repository: DocumentAccessRepository,
): Promise<AuthorizedDocumentAccess> {
  const documentId = requireDocumentId(request.documentId);
  const expiresInSeconds = resolveTtl(request.expiresInSeconds);
  const document = await repository.findDocument(documentId);

  if (document === undefined) {
    throw new ApiError("not_found", "Document not found.");
  }

  if (document.status !== "active") {
    throw new ApiError("forbidden", "Document is not available.");
  }

  if (document.scanStatus !== undefined && document.scanStatus !== "clean") {
    throw new ApiError("forbidden", "Document is not available until scanning is clean.");
  }

  if (await repository.isDeletionPending(document.customerId)) {
    throw new ApiError(
      "forbidden",
      "Document access is blocked because the customer is being deleted.",
    );
  }

  if (await repository.isCustomerDeleted(document.customerId)) {
    throw new ApiError(
      "forbidden",
      "Document access is blocked because the customer account is not active.",
    );
  }

  if (principal === null) {
    throw new ApiError("unauthenticated", "Authentication is required.");
  }

  if (principal.type === "customer") {
    const customer = requireCustomer(principal);

    if (document.customerId !== customer.customerId) {
      throw new ApiError("forbidden", "A customer may access only their own documents.");
    }
  } else {
    const staff = requireStaff(principal);
    const allowed = await repository.canStaffReadDocument({
      customerId: document.customerId,
      tenantId: staff.tenantId,
      authUserId: staff.userId,
      role: staff.role,
    });

    if (!allowed) {
      throw new ApiError("forbidden", "The required document grant is missing or revoked.");
    }
  }

  return { document, expiresInSeconds };
}

export async function issueSignedDocumentUrl(
  principal: Principal | null,
  request: SignedDocumentUrlRequest,
  deps: {
    repository: DocumentAccessRepository;
    issuer: SignedUrlIssuer;
  },
): Promise<SignedDocumentUrlResult> {
  const access = await authorizeDocumentAccess(principal, request, deps.repository);
  let signed: { url: string; expiresAt: string };

  try {
    signed = await deps.issuer.createSignedUrl({
      bucket: access.document.bucket,
      objectPath: access.document.objectPath,
      expiresInSeconds: access.expiresInSeconds,
    });
  } catch {
    throw new ApiError("dependency_unavailable", "Signed document URL could not be issued.");
  }

  return {
    documentId: access.document.documentId,
    url: signed.url,
    expiresAt: signed.expiresAt,
  };
}

function requireDocumentId(value: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ApiError("validation_error", "Document ID is required.");
  }

  return value;
}

function resolveTtl(value: number | undefined): number {
  const ttl = value ?? SIGNED_URL_DEFAULT_TTL_SECONDS;

  if (
    typeof ttl !== "number" ||
    !Number.isInteger(ttl) ||
    ttl < SIGNED_URL_MIN_TTL_SECONDS ||
    ttl > SIGNED_URL_MAX_TTL_SECONDS
  ) {
    throw new ApiError(
      "validation_error",
      `Signed URL lifetime must be between ${SIGNED_URL_MIN_TTL_SECONDS} and ${SIGNED_URL_MAX_TTL_SECONDS} seconds.`,
    );
  }

  return ttl;
}
