import { describe, expect, it } from "vitest";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import {
  authorizeDocumentAccess,
  issueSignedDocumentUrl,
  type DocumentAccessRecord,
  type DocumentAccessRepository,
  type SignedUrlIssuer,
  type StaffDocumentAccessContext,
} from "./access.js";

const customerId = "11111111-1111-4111-8111-111111111111";
const otherCustomerId = "22222222-2222-4222-8222-222222222222";
const tenantId = "33333333-3333-4333-8333-333333333333";
const otherTenantId = "44444444-4444-4444-8444-444444444444";
const documentId = "66666666-6666-4666-8666-666666666666";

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
  status: "active",
  scanStatus: "clean",
  bucket: "customer-document-vault",
  objectPath: `${customerId}/clean/passport.pdf`,
};

function repository(
  overrides: {
    document?: DocumentAccessRecord | undefined;
    pending?: boolean;
    deleted?: boolean;
    staffAllowed?: boolean | ((input: StaffDocumentAccessContext) => boolean);
  } = {},
): DocumentAccessRepository {
  return {
    findDocument: async () => ("document" in overrides ? overrides.document : document),
    isDeletionPending: async () => overrides.pending ?? false,
    isCustomerDeleted: async () => overrides.deleted ?? false,
    canStaffReadDocument: async (input) => {
      if (typeof overrides.staffAllowed === "function") {
        return overrides.staffAllowed(input);
      }

      return overrides.staffAllowed ?? false;
    },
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
      { repository: repository(), issuer: signer },
    );

    expect(result.documentId).toBe(documentId);
    expect(result.url).toContain("signed-url");
    expect(signer.calls).toBe(1);
  });

  it("allows a customer to read their own global vault document from any shop context", async () => {
    const signer = issuer();
    const result = await issueSignedDocumentUrl(
      { ...customer, tenantId: otherTenantId },
      { documentId },
      { repository: repository(), issuer: signer },
    );

    expect(result.documentId).toBe(documentId);
    expect(signer.calls).toBe(1);
  });

  it("allows staff only when the trusted database check permits access", async () => {
    const signer = issuer();
    const calls: StaffDocumentAccessContext[] = [];
    const result = await issueSignedDocumentUrl(
      staff,
      { documentId },
      {
        repository: repository({
          staffAllowed: (input) => {
            calls.push(input);
            return true;
          },
        }),
        issuer: signer,
      },
    );

    expect(result.documentId).toBe(documentId);
    expect(signer.calls).toBe(1);
    expect(calls).toEqual([
      {
        customerId,
        tenantId,
        authUserId: staff.userId,
        role: "operator",
      },
    ]);
  });

  it("rejects staff when the trusted database check denies access", async () => {
    const signer = issuer();

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          staff,
          { documentId },
          {
            repository: repository({ staffAllowed: false }),
            issuer: signer,
          },
        ),
      "forbidden",
    );
    expect(signer.calls).toBe(0);
  });

  it("passes the staff tenant to the trusted check and denies a different tenant", async () => {
    const signer = issuer();
    const result = await issueSignedDocumentUrl(
      { ...staff, tenantId: otherTenantId },
      { documentId },
      {
        repository: repository({
          staffAllowed: (input) => input.tenantId === tenantId,
        }),
        issuer: signer,
      },
    ).then(
      () => "allowed",
      (error: unknown) => (error instanceof ApiError ? error.code : "unknown"),
    );

    expect(result).toBe("forbidden");
    expect(signer.calls).toBe(0);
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
          },
        ),
      "forbidden",
    );
    expect(signer.calls).toBe(0);
  });

  it("rejects a customer account that is not active", async () => {
    const signer = issuer();

    await expectApiError(
      () =>
        issueSignedDocumentUrl(
          customer,
          { documentId },
          {
            repository: repository({ deleted: true }),
            issuer: signer,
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
          },
        ),
      "forbidden",
    );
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
          },
        ),
      "not_found",
    );
    expect(signer.calls).toBe(0);
  });

  it("does not expose the storage path in a denial", async () => {
    await expect(
      authorizeDocumentAccess(customer, { documentId }, repository({ pending: true })),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "Document access is blocked because the customer is being deleted.",
    });
  });
});
