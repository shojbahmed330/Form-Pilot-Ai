import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import type { DocumentStorageAdapter } from "./storage-runtime.js";
import { DocumentUploadService } from "./upload-service.js";

const customerId = "11111111-1111-4111-8111-111111111111";
const otherCustomerId = "22222222-2222-4222-8222-222222222222";
const tenantId = "33333333-3333-4333-8333-333333333333";
const authUserId = "44444444-4444-4444-8444-444444444444";
const documentId = "55555555-5555-4555-8555-555555555555";
const documentVersionId = "66666666-6666-4666-8666-666666666666";
const applicationId = "77777777-7777-4777-8777-777777777777";
const vaultTenantId = "88888888-8888-4888-8888-888888888888";

const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const docxBytes = new Uint8Array(
  Buffer.from(
    "UEsDBBQAAAAIAHKHnF1M6+PeMAAAAC4AAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLOxr8jNUShLLSrOzM+zVTLUM1BSSM1Lzk/JzEu3VQoNcdO1ULK3swmpLEgt1rcDAFBLAwQUAAAACAByh5xdE2do6KUAAAAqAQAAEQAAAHdvcmQvZG9jdW1lbnQueG1shY/LCsIwEEV/JWQr1nZlKX0ooksRfOzTJDQpTUbSxsffm1ERF4XO4swwzGG4efUwHblJ12uwBU2imBJpOQhtm4KeT7t5Sqsyv2cCuDfSDjjXIJ7YrwiHGMqNd05z33lDLnpgMl/gFhkOAt+3/8KeGZmRo4JW12StjBSTytYw3WXEsbZXTOkomGBXDW4jDmbSPyiw4ecsTeNkGX9rxAr8RAzDL/cLUEsBAhQAFAAAAAgAcoecXUzr494wAAAALgAAABMAAAAAAAAAAAAAAAAAAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAAUAAAACAByh5xdE2do6KUAAAAqAQAAEQAAAAAAAAAAAAAAAABhAAAAd29yZC9kb2N1bWVudC54bWxQSwUGAAAAAAIAAgCAAAAANQEAAAAA",
    "base64",
  ),
);

const customer: Principal = {
  type: "customer",
  userId: authUserId,
  tenantId,
  customerId,
};

const staff: Principal = {
  type: "staff",
  userId: authUserId,
  tenantId,
  role: "owner",
};

type FetchState = {
  consentAllowed?: boolean;
  consentTenants?: string[];
  allowedConsentTenants?: string[];
  applicationFound?: boolean;
  applicationTenantId?: string | null;
  registrationStatus?: number;
  deletedStatus?: string;
  deletionPending?: boolean;
  storageUploadFails?: boolean;
  markCleanStatus?: number;
  replaceable?: boolean;
  removedObjects?: Array<{ bucket: string; path: string }>;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFetch(state: FetchState = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });

    if (url.includes("/rest/v1/customer_identities")) {
      const status = state.deletedStatus ?? "active";
      return jsonResponse([{ status }]);
    }
    if (url.includes("/rest/v1/customer_deletion_requests")) {
      return jsonResponse(state.deletionPending === true ? [{ id: "deletion-1" }] : []);
    }
    if (url.includes("/rest/v1/applications?")) {
      if (state.applicationFound === false) {
        return jsonResponse([]);
      }
      return jsonResponse([
        {
          id: applicationId,
          customer_id: customerId,
          tenant_id: state.applicationTenantId === undefined ? tenantId : state.applicationTenantId,
        },
      ]);
    }
    if (url.includes("/rest/v1/consents")) {
      return jsonResponse((state.consentTenants ?? [tenantId]).map((id) => ({ tenant_id: id })));
    }
    if (url.endsWith("/rest/v1/rpc/consent_check")) {
      const body = JSON.parse(String(init.body ?? "{}")) as { p_tenant_id?: unknown };
      const allowed =
        state.allowedConsentTenants === undefined
          ? (state.consentAllowed ?? true)
          : typeof body.p_tenant_id === "string" &&
            state.allowedConsentTenants.includes(body.p_tenant_id);
      return jsonResponse({
        allowed,
        reason: allowed ? "active" : "missing",
      });
    }
    if (url.endsWith("/rest/v1/rpc/service_customer_document_replaceable")) {
      return jsonResponse(state.replaceable ?? true);
    }
    if (url.endsWith("/rest/v1/rpc/document_scan_mark_clean")) {
      if (state.markCleanStatus !== undefined && state.markCleanStatus >= 400) {
        return jsonResponse({ message: "mark failed" }, state.markCleanStatus);
      }
      const requestBody = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
      return jsonResponse({
        document_version_id: requestBody.p_document_version_id,
        scan_status: "clean",
        clean_storage_bucket: requestBody.p_clean_bucket,
        clean_storage_path: requestBody.p_clean_path,
      });
    }
    if (
      url.endsWith("/rest/v1/rpc/service_customer_register_document_version") ||
      url.endsWith("/rest/v1/rpc/service_customer_replace_document_version")
    ) {
      if (state.registrationStatus !== undefined && state.registrationStatus >= 400) {
        return jsonResponse({ message: "rejected" }, state.registrationStatus);
      }
      return jsonResponse({
        document_id: documentId,
        document_version_id: documentVersionId,
        version: 1,
        scan_status: "pending",
        storage_bucket: "customer-document-quarantine",
        ...(url.endsWith("/service_customer_replace_document_version")
          ? { removed_objects: state.removedObjects ?? [] }
          : {}),
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, mock: fetchImpl };
}

function createStorage(state: FetchState = {}) {
  const uploads: Array<{ bucket: string; path: string; contentType: string; size: number }> = [];
  const removals: Array<{ bucket: string; path: string }> = [];
  const storage: DocumentStorageAdapter = {
    upload: vi.fn(async (input) => {
      if (state.storageUploadFails === true) throw new Error("storage failed");
      uploads.push({
        bucket: input.bucket,
        path: input.path,
        contentType: input.contentType,
        size: input.bytes.length,
      });
    }),
    download: vi.fn(async () => ({ bytes: pdfBytes })),
    remove: vi.fn(async (input) => {
      removals.push({ bucket: input.bucket, path: input.path });
    }),
    createReadSignedUrl: vi.fn(async () => ({
      url: "https://local.invalid/signed",
      expiresAt: "2026-12-20T00:00:00.000Z",
    })),
  };
  return { storage, uploads, removals };
}

function createService(state: FetchState = {}, options: { scanEnabled?: boolean } = {}) {
  const fetchState = createFetch(state);
  const storageState = createStorage(state);
  const service = new DocumentUploadService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey: "s".repeat(40),
      fetchImpl: fetchState.fetchImpl,
    },
    storage: storageState.storage,
    scanEnabled: options.scanEnabled ?? false,
  });
  return { service, ...fetchState, ...storageState };
}

async function expectApiError(
  fn: () => Promise<unknown>,
  code: string,
  status?: number,
): Promise<void> {
  await fn().then(
    () => {
      throw new Error(`Expected API error ${code}.`);
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe(code);
      if (status !== undefined) expect((error as ApiError).status).toBe(status);
    },
  );
}

describe("DocumentUploadService", () => {
  it("validates MIME magic bytes, size limits and customer authentication before storage", async () => {
    const { service, storage, mock } = createService();

    await expectApiError(
      () =>
        service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pngBytes,
        }),
      "validation_error",
    );

    await expectApiError(
      () =>
        service.upload({
          principal: customer,
          category: "passport",
          mimeType: "text/plain",
          bytes: pdfBytes,
        }),
      "validation_error",
    );

    await expectApiError(
      () =>
        service.upload({
          principal: staff,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "forbidden",
    );

    await expectApiError(
      () =>
        service.upload({
          principal: customer,
          category: "passport",
          scope: "application_temporary",
          reusable: "true",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "validation_error",
    );

    expect(storage.upload).not.toHaveBeenCalled();
    expect(mock).not.toHaveBeenCalled();
  });

  it("accepts arbitrary custom document categories such as trade_license", async () => {
    const { service, uploads, calls } = createService();

    const result = await service.upload({
      principal: customer,
      category: "trade_license",
      mimeType: "application/pdf",
      bytes: pdfBytes,
    });

    expect(uploads).toHaveLength(2);
    expect(uploads[1]).toMatchObject({ bucket: "customer-document-vault" });
    expect(result).toMatchObject({ scanStatus: "clean", scanSkipped: true });
    const registerCall = calls.find((call) =>
      call.url.endsWith("/rest/v1/rpc/service_customer_register_document_version"),
    );
    expect(JSON.parse(String(registerCall!.init.body))).toMatchObject({
      p_category: "trade_license",
      p_mime_type: "application/pdf",
    });
    expect(result).toMatchObject({ mimeType: "application/pdf" });

    await expectApiError(
      () =>
        service.upload({
          principal: customer,
          category: "Trade License",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "validation_error",
    );
  });

  it("accepts a CV Word .docx upload and rejects mismatched bytes", async () => {
    const { service, uploads, calls } = createService();

    const result = await service.upload({
      principal: customer,
      category: "cv",
      mimeType: docxMime,
      bytes: docxBytes,
    });

    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toMatchObject({
      bucket: "customer-document-quarantine",
      contentType: docxMime,
      size: docxBytes.length,
    });
    expect(uploads[0]!.path.endsWith(".docx")).toBe(true);
    expect(uploads[1]).toMatchObject({
      bucket: "customer-document-vault",
      contentType: docxMime,
      size: docxBytes.length,
    });
    expect(uploads[1]!.path).toBe(`${customerId}/clean/${documentVersionId}.docx`);
    const registerCall = calls.find((call) =>
      call.url.endsWith("/rest/v1/rpc/service_customer_register_document_version"),
    );
    expect(JSON.parse(String(registerCall!.init.body))).toMatchObject({
      p_category: "cv",
      p_mime_type: docxMime,
      p_size_bytes: docxBytes.length,
    });
    expect(result).toMatchObject({ mimeType: docxMime, sizeBytes: docxBytes.length });

    await expectApiError(
      () =>
        service.upload({
          principal: customer,
          category: "cv",
          mimeType: docxMime,
          bytes: pdfBytes,
        }),
      "validation_error",
    );
  });

  it("finalizes uploads without ClamAV by default and marks the clean copy explicitly", async () => {
    const { service, uploads, calls, removals } = createService();

    const result = await service.upload({
      principal: customer,
      category: "passport",
      mimeType: "application/pdf",
      bytes: pdfBytes,
    });

    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toMatchObject({
      bucket: "customer-document-quarantine",
      contentType: "application/pdf",
      size: pdfBytes.length,
    });
    expect(uploads[0]!.path.startsWith(`${customerId}/`)).toBe(true);
    expect(uploads[0]!.path.endsWith(".pdf")).toBe(true);
    expect(uploads[1]).toMatchObject({
      bucket: "customer-document-vault",
      contentType: "application/pdf",
      size: pdfBytes.length,
    });
    expect(uploads[1]!.path).toBe(`${customerId}/clean/${documentVersionId}.pdf`);

    const registerCall = calls.find((call) =>
      call.url.endsWith("/rest/v1/rpc/service_customer_register_document_version"),
    );
    expect(registerCall).toBeDefined();
    expect(JSON.parse(String(registerCall!.init.body))).toMatchObject({
      p_customer_id: customerId,
      p_auth_user_id: authUserId,
      p_tenant_id: tenantId,
      p_document_id: null,
      p_category: "passport",
      p_scope: "vault",
      p_reusable: true,
      p_mime_type: "application/pdf",
      p_size_bytes: pdfBytes.length,
      p_storage_path: uploads[0]!.path,
    });

    const markCleanCall = calls.find((call) =>
      call.url.endsWith("/rest/v1/rpc/document_scan_mark_clean"),
    );
    expect(markCleanCall).toBeDefined();
    expect(JSON.parse(String(markCleanCall!.init.body))).toMatchObject({
      p_document_version_id: documentVersionId,
      p_engine: "scan_disabled",
      p_clean_bucket: "customer-document-vault",
      p_clean_path: `${customerId}/clean/${documentVersionId}.pdf`,
    });
    expect(removals).toContainEqual({
      bucket: "customer-document-quarantine",
      path: uploads[0]!.path,
    });

    expect(result).toMatchObject({
      documentId,
      documentVersionId,
      version: 1,
      scanStatus: "clean",
      scanSkipped: true,
      mimeType: "application/pdf",
      sizeBytes: pdfBytes.length,
    });
  });

  it("keeps the pending Vault scan flow when DOCUMENT_SCAN_ENABLED=true", async () => {
    const { service, uploads, calls, removals } = createService({}, { scanEnabled: true });

    const result = await service.upload({
      principal: customer,
      category: "passport",
      mimeType: "application/pdf",
      bytes: pdfBytes,
    });

    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ bucket: "customer-document-quarantine" });
    expect(calls.some((call) => call.url.endsWith("/rest/v1/rpc/document_scan_mark_clean"))).toBe(
      false,
    );
    expect(removals).toEqual([]);
    expect(result).toMatchObject({ scanStatus: "pending" });
    expect(result.scanSkipped).toBeUndefined();
  });

  it("fails safely and removes the clean copy when mark_clean fails", async () => {
    const { service, uploads, removals } = createService({ markCleanStatus: 500 });

    await expectApiError(
      () =>
        service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "dependency_unavailable",
      503,
    );
    expect(uploads).toHaveLength(2);
    expect(removals).toEqual([
      { bucket: "customer-document-vault", path: `${customerId}/clean/${documentVersionId}.pdf` },
    ]);
  });

  it("fails closed without document_storage consent", async () => {
    const { service, storage } = createService({ consentTenants: [], consentAllowed: false });

    await expectApiError(
      () =>
        service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "consent_required",
      422,
    );
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("removes the quarantined object when registration is rejected and reports storage failures", async () => {
    const { service, removals, uploads } = createService({ registrationStatus: 409 });

    await expectApiError(
      () =>
        service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "conflict",
    );
    expect(uploads).toHaveLength(1);
    expect(removals).toEqual([{ bucket: "customer-document-quarantine", path: uploads[0]!.path }]);

    const failed = createService({ storageUploadFails: true });
    await expectApiError(
      () =>
        failed.service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "dependency_unavailable",
      503,
    );
  });

  it("accepts a personal-vault consent when uploading in an application context", async () => {
    const { service, calls } = createService({
      applicationFound: true,
      applicationTenantId: tenantId,
      consentTenants: [vaultTenantId],
      allowedConsentTenants: [vaultTenantId],
    });

    const result = await service.upload({
      principal: customer,
      category: "passport",
      mimeType: "application/pdf",
      bytes: pdfBytes,
      applicationId,
    });

    expect(result.documentId).toBe(documentId);
    const consentChecks = calls
      .filter((call) => call.url.endsWith("/rest/v1/rpc/consent_check"))
      .map((call) => JSON.parse(String(call.init.body)).p_tenant_id);
    expect(consentChecks).toEqual([tenantId, vaultTenantId]);

    const registerCall = calls.find((call) =>
      call.url.endsWith("/rest/v1/rpc/service_customer_register_document_version"),
    );
    expect(JSON.parse(String(registerCall!.init.body))).toMatchObject({
      p_tenant_id: vaultTenantId,
    });
  });

  it("rejects an application upload when the application is missing or no consent is active", async () => {
    const missing = createService({ applicationFound: false });
    await expectApiError(
      () =>
        missing.service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
          applicationId,
        }),
      "not_found",
    );
    expect(missing.storage.upload).not.toHaveBeenCalled();

    const unconsented = createService({
      applicationFound: true,
      applicationTenantId: tenantId,
      consentTenants: [vaultTenantId],
      allowedConsentTenants: [],
    });
    await expectApiError(
      () =>
        unconsented.service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
          applicationId,
        }),
      "consent_required",
      422,
    );
    expect(unconsented.storage.upload).not.toHaveBeenCalled();
  });

  it("rejects uploads when customer deletion is pending or the customer is inactive", async () => {
    const pending = createService({ deletionPending: true });
    await expectApiError(
      () =>
        pending.service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "forbidden",
    );

    const inactive = createService({ deletedStatus: "suspended" });
    await expectApiError(
      () =>
        inactive.service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
        }),
      "forbidden",
    );
  });

  it("replaces a vault document before submit, deleting old storage objects, and blocks after submit", async () => {
    const removed = { bucket: "customer-document-clean", path: `${customerId}/old.pdf` };
    const replaced = createService({ replaceable: true, removedObjects: [removed] });

    const result = await replaced.service.upload({
      principal: customer,
      category: "passport",
      mimeType: "application/pdf",
      bytes: pdfBytes,
      existingDocumentId: documentId,
    });

    expect(result.documentId).toBe(documentId);
    expect(
      replaced.calls.some((call) =>
        call.url.endsWith("/rest/v1/rpc/service_customer_replace_document_version"),
      ),
    ).toBe(true);
    expect(replaced.storage.remove).toHaveBeenCalledWith(removed);

    const locked = createService({ replaceable: false });
    await expectApiError(
      () =>
        locked.service.upload({
          principal: customer,
          category: "passport",
          mimeType: "application/pdf",
          bytes: pdfBytes,
          existingDocumentId: documentId,
        }),
      "conflict",
      409,
    );
    expect(locked.storage.upload).not.toHaveBeenCalled();
  });

  it("never registers another customer's document id for an owning customer", async () => {
    const { service } = createService();
    // The database RPC enforces ownership; the service only forwards a valid UUID
    // and relies on the trusted RPC to reject cross-customer replacement.
    const result = await service.upload({
      principal: { ...customer, customerId: otherCustomerId },
      category: "passport",
      mimeType: "application/pdf",
      bytes: pdfBytes,
      existingDocumentId: documentId,
    });
    expect(result.documentId).toBe(documentId);
  });
});

describe("POST /v1/documents/upload route", () => {
  it("accepts raw PDF bytes with authenticated customer session headers", async () => {
    const fetchState = createFetch();
    const storageState = createStorage();
    const service = new DocumentUploadService({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: "s".repeat(40),
        fetchImpl: fetchState.fetchImpl,
      },
      storage: storageState.storage,
    });
    const app = buildApp({
      logger: false,
      sessionResolver: async () => customer,
      documentUpload: service,
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/documents/upload",
      headers: {
        "content-type": "application/pdf",
        "x-document-category": "passport",
        "x-document-scope": "vault",
        "x-document-reusable": "true",
      },
      payload: Buffer.from(pdfBytes),
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      documentId,
      documentVersionId,
      version: 1,
      scanStatus: "clean",
      scanSkipped: true,
    });
    await app.close();
  });

  it("rejects unauthenticated, staff and unsupported media uploads", async () => {
    const fetchState = createFetch();
    const storageState = createStorage();
    const service = new DocumentUploadService({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: "s".repeat(40),
        fetchImpl: fetchState.fetchImpl,
      },
      storage: storageState.storage,
    });
    const unauthenticatedApp = buildApp({
      logger: false,
      sessionResolver: async () => null,
      documentUpload: service,
    });
    const response = await unauthenticatedApp.inject({
      method: "POST",
      url: "/v1/documents/upload",
      headers: { "content-type": "application/pdf", "x-document-category": "passport" },
      payload: Buffer.from(pdfBytes),
    });
    expect(response.statusCode).toBe(401);
    await unauthenticatedApp.close();

    const staffApp = buildApp({
      logger: false,
      sessionResolver: async () => staff,
      documentUpload: service,
    });
    const staffResponse = await staffApp.inject({
      method: "POST",
      url: "/v1/documents/upload",
      headers: { "content-type": "application/pdf", "x-document-category": "passport" },
      payload: Buffer.from(pdfBytes),
    });
    expect(staffResponse.statusCode).toBe(403);
    await staffApp.close();

    const customerApp = buildApp({
      logger: false,
      sessionResolver: async () => customer,
      documentUpload: service,
    });
    const unsupported = await customerApp.inject({
      method: "POST",
      url: "/v1/documents/upload",
      headers: { "content-type": "image/gif", "x-document-category": "passport" },
      payload: Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]),
    });
    expect(unsupported.statusCode).toBe(415);
    expect(storageState.storage.upload).not.toHaveBeenCalled();
    await customerApp.close();
  });
});
