import { describe, expect, it } from "vitest";
import type { Principal } from "./auth/principal.js";
import type {
  DocumentAccessRecord,
  DocumentAccessRepository,
  SignedUrlIssuer,
} from "./documents/access.js";
import { buildApp } from "./app.js";

const customerId = "11111111-1111-4111-8111-111111111111";
const otherCustomerId = "22222222-2222-4222-8222-222222222222";
const tenantId = "33333333-3333-4333-8333-333333333333";
const shopId = "55555555-5555-4555-8555-555555555555";
const documentId = "66666666-6666-4666-8666-666666666666";

const customer: Principal = {
  type: "customer",
  userId: "77777777-7777-4777-8777-777777777777",
  tenantId,
  customerId,
};

function document(overrides: Partial<DocumentAccessRecord> = {}): DocumentAccessRecord {
  return {
    documentId,
    customerId,
    tenantId,
    shopId,
    status: "active",
    scanStatus: "clean",
    bucket: "customer-document-vault",
    objectPath: `${customerId}/clean/passport-v1.pdf`,
    ...overrides,
  };
}

function createRepository(record: DocumentAccessRecord = document()): DocumentAccessRepository {
  return {
    findDocument: async () => record,
    isDeletionPending: async () => false,
    isCustomerDeleted: async () => false,
    listGrants: async () => [],
  };
}

function createIssuer(): SignedUrlIssuer {
  return {
    createSignedUrl: async () => ({
      url: "https://local.invalid/signed-download",
      expiresAt: "2026-12-15T10:05:00.000Z",
    }),
  };
}

function appWith(
  principal: Principal | null = customer,
  repository: DocumentAccessRepository = createRepository(),
) {
  return buildApp({
    logger: false,
    sessionResolver: async () => principal,
    documentAccess: {
      repository,
      issuer: createIssuer(),
      now: () => new Date("2026-12-15T10:00:00.000Z"),
    },
  });
}

describe("document signed download route", () => {
  it("issues a signed download URL for the owning customer", async () => {
    const app = appWith();
    const response = await app.inject({
      method: "POST",
      url: `/v1/documents/${documentId}/signed-url`,
      payload: { expiresInSeconds: 300 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      documentId,
      url: "https://local.invalid/signed-download",
      expiresAt: "2026-12-15T10:05:00.000Z",
    });
    await app.close();
  });

  it("requires authentication", async () => {
    const app = appWith(null);
    const response = await app.inject({
      method: "POST",
      url: `/v1/documents/${documentId}/signed-url`,
      payload: {},
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("unauthenticated");
    await app.close();
  });

  it("rejects cross-customer access", async () => {
    const app = appWith({ ...customer, customerId: otherCustomerId });
    const response = await app.inject({
      method: "POST",
      url: `/v1/documents/${documentId}/signed-url`,
      payload: {},
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("forbidden");
    await app.close();
  });

  it("rejects documents that are not scan-clean", async () => {
    const app = appWith(customer, createRepository(document({ scanStatus: "pending" })));
    const response = await app.inject({
      method: "POST",
      url: `/v1/documents/${documentId}/signed-url`,
      payload: {},
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("forbidden");
    await app.close();
  });

  it("returns validation_error for invalid expiry", async () => {
    const app = appWith();
    const response = await app.inject({
      method: "POST",
      url: `/v1/documents/${documentId}/signed-url`,
      payload: { expiresInSeconds: 5 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("validation_error");
    await app.close();
  });

  it("returns dependency_unavailable when document access is not configured", async () => {
    const app = buildApp({ logger: false });
    const response = await app.inject({
      method: "POST",
      url: `/v1/documents/${documentId}/signed-url`,
      payload: {},
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("dependency_unavailable");
    await app.close();
  });
});
