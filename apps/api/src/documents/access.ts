import { asCustomerId, asShopId, asTenantId } from "@formpilot/shared/domain-ids";
import { evaluateShopAccess, type ShopAccessGrant } from "@formpilot/shared/shop-authorization";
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
  tenantId: string;
  shopId: string;
  status: DocumentStatus;
  scanStatus?: DocumentScanStatus;
  bucket: string;
  objectPath: string;
};

export type DocumentAccessRepository = {
  findDocument(documentId: string): Promise<DocumentAccessRecord | undefined>;
  isDeletionPending(customerId: string): Promise<boolean>;
  isCustomerDeleted(customerId: string): Promise<boolean>;
  listGrants(input: {
    customerId: string;
    tenantId: string;
    shopId: string;
  }): Promise<ShopAccessGrant[]>;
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
 */
export async function authorizeDocumentAccess(
  principal: Principal | null,
  request: SignedDocumentUrlRequest,
  repository: DocumentAccessRepository,
  now: Date = new Date(),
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
    throw new ApiError("forbidden", "Document access is blocked because the customer is deleted.");
  }

  if (principal === null) {
    throw new ApiError("unauthenticated", "Authentication is required.");
  }

  if (principal.type === "customer") {
    const customer = requireCustomer(principal);

    if (document.customerId !== customer.customerId) {
      throw new ApiError("forbidden", "A customer may access only their own documents.");
    }

    if (document.tenantId !== customer.tenantId) {
      throw new ApiError(
        "forbidden",
        "The document tenant does not match the authenticated context.",
      );
    }
  } else {
    const staff = requireStaff(principal);

    if (document.tenantId !== staff.tenantId) {
      throw new ApiError(
        "forbidden",
        "The document tenant does not match the authenticated context.",
      );
    }

    const grants = await repository.listGrants({
      customerId: document.customerId,
      tenantId: document.tenantId,
      shopId: document.shopId,
    });
    const decision = evaluateShopAccess(
      grants,
      {
        customerId: asCustomerId(document.customerId),
        shopId: asShopId(document.shopId),
        tenantId: asTenantId(document.tenantId),
        purpose: "documents.read",
      },
      now,
    );

    if (!decision.allowed) {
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
    now?: Date;
  },
): Promise<SignedDocumentUrlResult> {
  const access = await authorizeDocumentAccess(
    principal,
    request,
    deps.repository,
    deps.now ?? new Date(),
  );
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
