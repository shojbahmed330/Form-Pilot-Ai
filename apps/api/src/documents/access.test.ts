import { describe, expect, it } from "vitest";
import { asAccessGrantId, asCustomerId, asShopId, asTenantId } from "@formpilot/shared/domain-ids";
import type { ShopAccessGrant } from "@formpilot/shared/shop-authorization";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import {
  authorizeDocumentAccess,
  issueSignedDocumentUrl,
  type DocumentAccessRecord,
  type DocumentAccessRepository,
  type SignedUrlIssuer,
} from "./access.js";

const customerId = "11111111-1111-4111-8111-111111111111";
const otherCustomerId = "22222222-2222-4222-8222-222222222222";
const tenantId = "33333333-3333-4333-8333-333333333333";
const otherTenantId = "44444444-4444-4444-8444-444444444444";
const shopId = "55555555-5555-4555-8555-555555555555";
const documentId = "66666666-6666-4666-8666-666666666666";
const now = new Date("2026-12-13T10:00:00.000Z");

const customer: Principal = {
  type: "customer",
  userId: "77777777-7777-4777-8777-777777777777",
  tenantId,
  customerId,
};

const staff: Principal = {
  type: "staff",
  userId: "88888888-8888-4888-8888-888888888888",
  tenantId,
  role: "operator",
};

const document: DocumentAccessRecord = {
  documentId,
  customerId,
  tenantId,
  shopId,
  status: "active",
  bucket: "customer-documents",
  objectPath: `customers/${customerId}/passport.pdf`,
};

function grant(overrides: Partial<ShopAccessGrant> = {}): ShopAccessGrant {
  return {
    grantId: asAccessGrantId("99999999-9999-4999-8999-999999999999"),
    customerId: asCustomerId(customerId),
    shopId: asShopId(shopId),
    tenantId: asTenantId(tenantId),
    purposes: ["documents.read"],
    status: "active",
    grantedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

function repository(
  overrides: {
    document?: DocumentAccessRecord | undefined;
    pending?: boolean;
    deleted?: boolean;
    grants?: ShopAccessGrant[];
  } = {},
): DocumentAccessRepository {
  return {
    findDocument: async () => ("document" in overrides ? overrides.document : document),
    isDeletionPending: async () => overrides.pending ?? false,
    isCustomerDeleted: async () => overrides.deleted ?? false,
    listGrants: async () => overrides.grants ?? [],
  };
}

function issuer(): SignedUrlIssuer & { calls: number } {
  const state = {
    calls: 0,
    async createSignedUrl() {
      state.calls += 1;
      return {
        url: "https://local.invalid/signed-url",
        expiresAt: "2026-12-13T10:05:00.000Z",
      };
    },
  };
  return state;
}

async function expectApiError(fn: () => Promise<unknown>, code: string): Promise<void> {
  await fn().then(
    () => {
      throw new Error(`Expected API error ${code}.`);
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe(code);
    },
  );
}

describe("deletion-aware document signed URL authorization", () => {
  it("issues a signed URL for the owning customer", async () => {
    const signer = issuer();
    const result = await issueSignedDocumentUrl(
      customer,
      { documentId },
      { repository: repository(), issuer: signer, now },
    );

    expect(result.documentId).toBe(documentId);
    expect(result.url).toContain("signed-url");
    expect(signer.calls).toBe(1);
  });

  it("allows staff with an active documents.read grant", async () => {
    const signer = issuer();
    const result = await issueSignedDocumentUrl(
      staff,
      { documentId },
      { repository: repository({ grants: [grant()] }), issuer: signer, now },
    );

    expect(result.documentId).toBe(documentId);
    expect(signer.calls).toBe(1);
  });

  it("rejects cross-customer access", async () => {
    const signer = issuer();
    const other = { ...customer, customerId: otherCustomerId } as Principal;

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          other,
          { documentId },
          {
            repository: repository(),
            issuer: signer,
            now,
          },
        ),
      "forbidden",
    );
    expect(signer.calls).toBe(0);
  });

  it("rejects a tenant mismatch for customers and staff", async () => {
    const signer = issuer();
    const otherCustomer = { ...customer, tenantId: otherTenantId } as Principal;
    const otherStaff = { ...staff, tenantId: otherTenantId } as Principal;

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          otherCustomer,
          { documentId },
          {
            repository: repository(),
            issuer: signer,
            now,
          },
        ),
      "forbidden",
    );
    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          otherStaff,
          { documentId },
          {
            repository: repository({ grants: [grant()] }),
            issuer: signer,
            now,
          },
        ),
      "forbidden",
    );
    expect(signer.calls).toBe(0);
  });

  it("rejects a pending deletion even for the owner", async () => {
    const signer = issuer();

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          customer,
          { documentId },
          {
            repository: repository({ pending: true }),
            issuer: signer,
            now,
          },
        ),
      "forbidden",
    );
    expect(signer.calls).toBe(0);
  });

  it("rejects a deleted customer", async () => {
    const signer = issuer();

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          customer,
          { documentId },
          {
            repository: repository({ deleted: true }),
            issuer: signer,
            now,
          },
        ),
      "forbidden",
    );
    expect(signer.calls).toBe(0);
  });

  it("rejects a document that is revoked, purged, or otherwise inactive", async () => {
    const signer = issuer();
    const inactive = { ...document, status: "revoked" as const };

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          customer,
          { documentId },
          {
            repository: repository({ document: inactive }),
            issuer: signer,
            now,
          },
        ),
      "forbidden",
    );
    expect(signer.calls).toBe(0);
  });

  it("rejects missing, revoked, or expired staff grants", async () => {
    const signer = issuer();
    const revoked = grant({
      status: "revoked",
      revokedAt: "2026-12-10T10:00:00.000Z",
    });
    const expired = grant({
      status: "expired",
      expiresAt: "2026-12-10T10:00:00.000Z",
    });

    for (const grants of [[], [revoked], [expired]]) {
      await expectApiError(
        () =>
          issueSignedDocumentUrl(
            staff,
            { documentId },
            {
              repository: repository({ grants }),
              issuer: signer,
              now,
            },
          ),
        "forbidden",
      );
    }

    expect(signer.calls).toBe(0);
  });

  it("requires authentication and rejects a service-role principal", async () => {
    const signer = issuer();
    const serviceRole = { type: "service_role", userId: "internal" } as unknown as Principal;

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          null,
          { documentId },
          {
            repository: repository(),
            issuer: signer,
            now,
          },
        ),
      "unauthenticated",
    );
    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          serviceRole,
          { documentId },
          {
            repository: repository(),
            issuer: signer,
            now,
          },
        ),
      "forbidden",
    );
    expect(signer.calls).toBe(0);
  });

  it("rejects invalid lifetimes and missing documents", async () => {
    const signer = issuer();

    for (const expiresInSeconds of [0, 29, 3_601, 1.5]) {
      await expectApiError(
        () =>
          issueSignedDocumentUrl(
            customer,
            { documentId, expiresInSeconds },
            {
              repository: repository(),
              issuer: signer,
              now,
            },
          ),
        "validation_error",
      );
    }

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          customer,
          { documentId },
          {
            repository: repository({ document: undefined }),
            issuer: signer,
            now,
          },
        ),
      "not_found",
    );
    expect(signer.calls).toBe(0);
  });

  it("does not expose the storage path in a denial", async () => {
    await expect(
      authorizeDocumentAccess(customer, { documentId }, repository({ pending: true }), now),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "Document access is blocked because the customer is being deleted.",
    });
  });
});
