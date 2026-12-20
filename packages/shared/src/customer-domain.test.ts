import { describe, expect, it } from "vitest";
import {
  asAccessGrantId,
  asApplicationId,
  asCustomerId,
  asCustomerLinkId,
  asDocumentId,
  asDocumentVersionId,
  asProfileVersionId,
  asQrUploadSessionId,
  asRequirementId,
  asShopId,
  asTenantId,
} from "./domain-ids";
import { validateCustomerIdentity, validateShopCustomerLink } from "./customer-identity";
import { createCustomerProfileVersion, validateCustomerProfileField } from "./customer-profile";
import { validateVaultDocument, validateVaultDocumentVersion } from "./document-vault";
import { evaluateShopAccess, validateShopAccessGrant } from "./shop-authorization";
import {
  QR_UPLOAD_MAX_TTL_SECONDS,
  useQrUploadSession,
  validateQrUploadSession,
} from "./qr-upload";
import { matchDocumentRequirements } from "./document-reuse";

const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");
const otherCustomerId = asCustomerId("22222222-2222-4222-8222-222222222222");
const shopA = asShopId("33333333-3333-4333-8333-333333333333");
const shopB = asShopId("44444444-4444-4444-8444-444444444444");
const tenantA = asTenantId("55555555-5555-4555-8555-555555555555");
const tenantB = asTenantId("66666666-6666-4666-8666-666666666666");
const applicationId = asApplicationId("77777777-7777-4777-8777-777777777777");
const requirementId = asRequirementId("88888888-8888-4888-8888-888888888888");
const documentId = asDocumentId("99999999-9999-4999-8999-999999999999");
const documentVersionId = asDocumentVersionId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
const profileVersionId = asProfileVersionId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
const grantId = asAccessGrantId("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
const qrSessionId = asQrUploadSessionId("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
const createdAt = "2026-12-13T10:00:00.000Z";
const expiresAt = "2026-12-13T10:15:00.000Z";

describe("permanent customer identity", () => {
  it("keeps customer identity independent of shop and tenant", () => {
    const identity = validateCustomerIdentity({
      customerId,
      status: "active",
      createdAt,
      updatedAt: createdAt,
    });

    expect(identity.customerId).toBe(customerId);
    expect("shopId" in identity).toBe(false);
    expect("tenantId" in identity).toBe(false);
  });

  it("links a permanent customer to a shop within a tenant", () => {
    const link = validateShopCustomerLink({
      linkId: asCustomerLinkId("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"),
      customerId,
      shopId: shopA,
      tenantId: tenantA,
      status: "active",
      createdAt,
      updatedAt: createdAt,
    });

    expect(link.customerId).toBe(customerId);
    expect(link.shopId).toBe(shopA);
    expect(link.tenantId).toBe(tenantA);
  });

  it("rejects invalid customer IDs and statuses", () => {
    expect(() =>
      validateCustomerIdentity({
        customerId: "not-a-uuid" as never,
        status: "active",
        createdAt,
        updatedAt: createdAt,
      }),
    ).toThrow(/Customer ID/);

    expect(() =>
      validateCustomerIdentity({
        customerId,
        status: "deleted" as never,
        createdAt,
        updatedAt: createdAt,
      }),
    ).toThrow(/status/i);
  });
});

describe("versioned customer profile", () => {
  it("creates a first profile version", () => {
    const version = createCustomerProfileVersion({
      profileVersionId,
      customerId,
      fields: [
        {
          field: "full_name",
          value: "Test Customer",
          source: "customer",
          status: "verified",
        },
      ],
      createdBy: "customer-portal",
      createdAt,
    });

    expect(version.version).toBe(1);
    expect(version.customerId).toBe(customerId);
    expect(version.status).toBe("draft");
  });

  it("increments versions and supersedes the previous version", () => {
    const first = createCustomerProfileVersion({
      profileVersionId,
      customerId,
      fields: [
        { field: "full_name", value: "Test Customer", source: "customer", status: "verified" },
      ],
      createdBy: "customer-portal",
      createdAt,
    });
    const second = createCustomerProfileVersion({
      profileVersionId: asProfileVersionId("ffffffff-ffff-4fff-8fff-ffffffffffff"),
      customerId,
      fields: [
        { field: "full_name", value: "Corrected Name", source: "customer", status: "verified" },
      ],
      createdBy: "customer-portal",
      createdAt,
      previous: first,
    });

    expect(second.version).toBe(2);
    expect(second.supersedesVersionId).toBe(first.profileVersionId);
  });

  it("rejects duplicate fields and cross-customer version chains", () => {
    expect(() =>
      createCustomerProfileVersion({
        profileVersionId,
        customerId,
        fields: [
          { field: "full_name", value: "A", source: "customer", status: "verified" },
          { field: "full_name", value: "B", source: "customer", status: "verified" },
        ],
        createdBy: "customer-portal",
        createdAt,
      }),
    ).toThrow(/duplicate/i);

    const previous = createCustomerProfileVersion({
      profileVersionId,
      customerId,
      fields: [{ field: "full_name", value: "A", source: "customer", status: "verified" }],
      createdBy: "customer-portal",
      createdAt,
    });

    expect(() =>
      createCustomerProfileVersion({
        profileVersionId: asProfileVersionId("ffffffff-ffff-4fff-8fff-ffffffffffff"),
        customerId: otherCustomerId,
        fields: [{ field: "full_name", value: "B", source: "customer", status: "verified" }],
        createdBy: "customer-portal",
        createdAt,
        previous,
      }),
    ).toThrow(/customer/i);
  });

  it("rejects invalid profile field source or status", () => {
    expect(() =>
      validateCustomerProfileField({
        field: "email",
        value: "a@example.test",
        source: "unknown" as never,
        status: "verified",
      }),
    ).toThrow(/source/i);

    expect(() =>
      validateCustomerProfileField({
        field: "email",
        value: "a@example.test",
        source: "customer",
        status: "guessed" as never,
      }),
    ).toThrow(/status/i);
  });
});

describe("reusable document vault", () => {
  it("accepts reusable vault document metadata", () => {
    const document = validateVaultDocument({
      documentId,
      customerId,
      category: "passport",
      scope: "vault",
      reusable: true,
      status: "active",
      currentVersionId: documentVersionId,
      createdAt,
      updatedAt: createdAt,
    });

    expect(document.customerId).toBe(customerId);
    expect(document.reusable).toBe(true);
  });

  it("rejects reusable application-temporary files", () => {
    expect(() =>
      validateVaultDocument({
        documentId,
        customerId,
        category: "passport",
        scope: "application_temporary",
        reusable: true,
        status: "active",
        currentVersionId: documentVersionId,
        createdAt,
        updatedAt: createdAt,
      }),
    ).toThrow(/temporary/i);
  });

  it("validates version hashes, sizes, and opaque storage keys", () => {
    const version = validateVaultDocumentVersion({
      documentVersionId,
      documentId,
      customerId,
      version: 1,
      sha256: "a".repeat(64),
      mimeType: "application/pdf",
      sizeBytes: 1024,
      storageKey: "vault/customer/document/version",
      scanStatus: "clean",
      source: "customer_upload",
      uploadedAt: createdAt,
    });

    expect(version.sha256).toBe("a".repeat(64));

    expect(() =>
      validateVaultDocumentVersion({
        documentVersionId,
        documentId,
        customerId,
        version: 1,
        sha256: "not-a-hash",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        storageKey: "vault/customer/document/version",
        scanStatus: "clean",
        source: "customer_upload",
        uploadedAt: createdAt,
      }),
    ).toThrow(/sha256/i);

    expect(() =>
      validateVaultDocumentVersion({
        documentVersionId,
        documentId,
        customerId,
        version: 1,
        sha256: "a".repeat(64),
        mimeType: "application/pdf",
        sizeBytes: 0,
        storageKey: "vault/customer/document/version",
        scanStatus: "clean",
        source: "customer_upload",
        uploadedAt: createdAt,
      }),
    ).toThrow(/size/i);

    expect(() =>
      validateVaultDocumentVersion({
        documentVersionId,
        documentId,
        customerId,
        version: 1,
        sha256: "a".repeat(64),
        mimeType: "application/pdf",
        sizeBytes: 1024,
        storageKey: "customer@example.com",
        scanStatus: "clean",
        source: "customer_upload",
        uploadedAt: createdAt,
      }),
    ).toThrow(/storage/i);
  });
});

describe("multi-shop authorization", () => {
  const grant = validateShopAccessGrant({
    grantId,
    customerId,
    shopId: shopA,
    tenantId: tenantA,
    purposes: ["profile.read", "documents.read"],
    status: "active",
    grantedAt: createdAt,
    expiresAt: "2027-12-20T10:00:00.000Z",
  });

  it("allows only the matching customer, shop, tenant, and purpose", () => {
    expect(
      evaluateShopAccess([grant], {
        customerId,
        shopId: shopA,
        tenantId: tenantA,
        purpose: "profile.read",
      }),
    ).toEqual({ allowed: true });
  });

  it("treats a customer ID alone as not authorized", () => {
    expect(
      evaluateShopAccess([], {
        customerId,
        shopId: shopA,
        tenantId: tenantA,
        purpose: "profile.read",
      }),
    ).toEqual({ allowed: false, reason: "no_matching_grant" });
  });

  it("does not allow shop A's grant to authorize shop B", () => {
    expect(
      evaluateShopAccess([grant], {
        customerId,
        shopId: shopB,
        tenantId: tenantA,
        purpose: "profile.read",
      }),
    ).toEqual({ allowed: false, reason: "no_matching_grant" });
  });

  it("does not allow a different tenant or customer", () => {
    expect(
      evaluateShopAccess([grant], {
        customerId,
        shopId: shopA,
        tenantId: tenantB,
        purpose: "profile.read",
      }),
    ).toEqual({ allowed: false, reason: "no_matching_grant" });

    expect(
      evaluateShopAccess([grant], {
        customerId: otherCustomerId,
        shopId: shopA,
        tenantId: tenantA,
        purpose: "profile.read",
      }),
    ).toEqual({ allowed: false, reason: "no_matching_grant" });
  });

  it("rejects ungranted purposes", () => {
    expect(
      evaluateShopAccess([grant], {
        customerId,
        shopId: shopA,
        tenantId: tenantA,
        purpose: "documents.write",
      }),
    ).toEqual({ allowed: false, reason: "purpose_not_granted" });
  });

  it("rejects revoked and expired grants", () => {
    expect(
      evaluateShopAccess(
        [
          validateShopAccessGrant({
            ...grant,
            status: "revoked",
            revokedAt: "2026-12-13T10:05:00.000Z",
          }),
        ],
        { customerId, shopId: shopA, tenantId: tenantA, purpose: "profile.read" },
      ),
    ).toEqual({ allowed: false, reason: "revoked" });

    expect(
      evaluateShopAccess(
        [grant],
        {
          customerId,
          shopId: shopA,
          tenantId: tenantA,
          purpose: "profile.read",
        },
        new Date("2027-12-21T10:00:00.000Z"),
      ),
    ).toEqual({ allowed: false, reason: "expired" });
  });

  it("supports independent grants for multiple shops", () => {
    const grantB = validateShopAccessGrant({
      grantId: asAccessGrantId("17171717-1717-4717-8717-171717171717"),
      customerId,
      shopId: shopB,
      tenantId: tenantB,
      purposes: ["documents.read"],
      status: "active",
      grantedAt: createdAt,
    });

    expect(
      evaluateShopAccess([grant, grantB], {
        customerId,
        shopId: shopA,
        tenantId: tenantA,
        purpose: "profile.read",
      }),
    ).toEqual({ allowed: true });
    expect(
      evaluateShopAccess([grant, grantB], {
        customerId,
        shopId: shopB,
        tenantId: tenantB,
        purpose: "documents.read",
      }),
    ).toEqual({ allowed: true });
    expect(
      evaluateShopAccess([grant, grantB], {
        customerId,
        shopId: shopB,
        tenantId: tenantB,
        purpose: "profile.read",
      }),
    ).toEqual({ allowed: false, reason: "purpose_not_granted" });
  });

  it("rejects malformed grants before they can authorize anything", () => {
    expect(() =>
      validateShopAccessGrant({
        ...grant,
        purposes: ["profile.read", "profile.read"],
      }),
    ).toThrow(/distinct/i);

    expect(() =>
      validateShopAccessGrant({
        ...grant,
        purposes: [],
      }),
    ).toThrow(/purposes/i);

    expect(() =>
      validateShopAccessGrant({
        ...grant,
        status: "revoked",
      }),
    ).toThrow(/revokedAt/i);
  });
});

describe("application-scoped QR upload sessions", () => {
  const session = validateQrUploadSession({
    sessionId: qrSessionId,
    tokenHash: "a".repeat(64),
    customerId,
    shopId: shopA,
    tenantId: tenantA,
    applicationId,
    requirementId,
    documentCategory: "passport",
    status: "pending",
    createdAt,
    expiresAt,
  });

  it("stores only a token hash, never a raw token", () => {
    expect(session.tokenHash).toBe("a".repeat(64));
    expect("token" in session).toBe(false);
  });

  it("consumes a pending unexpired session once", () => {
    const result = useQrUploadSession(session, new Date("2026-12-13T10:05:00.000Z"));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.session.status).toBe("consumed");
      expect(result.session.consumedAt).toBe("2026-12-13T10:05:00.000Z");
    }
  });

  it("rejects expired, consumed, and cancelled sessions", () => {
    expect(useQrUploadSession(session, new Date("2026-12-13T10:16:00.000Z"))).toEqual({
      ok: false,
      reason: "expired",
    });

    expect(
      useQrUploadSession(
        { ...session, status: "consumed", consumedAt: "2026-12-13T10:05:00.000Z" },
        new Date("2026-12-13T10:06:00.000Z"),
      ),
    ).toEqual({ ok: false, reason: "consumed" });

    expect(
      useQrUploadSession({ ...session, status: "cancelled" }, new Date("2026-12-13T10:06:00.000Z")),
    ).toEqual({ ok: false, reason: "cancelled" });
  });

  it("requires a hashed token and a bounded TTL", () => {
    expect(() => validateQrUploadSession({ ...session, tokenHash: "raw-secret-token" })).toThrow(
      /token hash/i,
    );

    expect(() =>
      validateQrUploadSession({
        ...session,
        expiresAt: new Date(
          Date.parse(createdAt) + (QR_UPLOAD_MAX_TTL_SECONDS + 1) * 1000,
        ).toISOString(),
      }),
    ).toThrow(/TTL/i);
  });

  it("requires application and requirement scope", () => {
    expect(() =>
      validateQrUploadSession({ ...session, applicationId: undefined as never }),
    ).toThrow(/Application ID/);

    expect(() =>
      validateQrUploadSession({ ...session, requirementId: undefined as never }),
    ).toThrow(/Requirement ID/);
  });
});

describe("document reuse and missing requirements", () => {
  const reusablePassport = validateVaultDocument({
    documentId,
    customerId,
    category: "passport",
    scope: "vault",
    reusable: true,
    status: "active",
    currentVersionId: documentVersionId,
    createdAt,
    updatedAt: createdAt,
  });
  const temporaryProof = validateVaultDocument({
    documentId: asDocumentId("12121212-1212-4212-8212-121212121212"),
    customerId,
    category: "proof_of_address",
    scope: "application_temporary",
    reusable: false,
    status: "active",
    currentVersionId: asDocumentVersionId("13131313-1313-4313-8313-131313131313"),
    createdAt,
    updatedAt: createdAt,
  });
  const expiredId = validateVaultDocument({
    documentId: asDocumentId("14141414-1414-4414-8414-141414141414"),
    customerId,
    category: "id_card",
    scope: "vault",
    reusable: true,
    status: "active",
    currentVersionId: asDocumentVersionId("15151515-1515-4515-8515-151515151515"),
    expiresAt: "2026-12-01T00:00:00.000Z",
    createdAt,
    updatedAt: createdAt,
  });

  it("reuses active vault documents and ignores temporary files", () => {
    const result = matchDocumentRequirements({
      customerId,
      requirements: [
        {
          requirementId,
          applicationId,
          category: "passport",
          required: true,
        },
        {
          requirementId: asRequirementId("16161616-1616-4616-8616-161616161616"),
          applicationId,
          category: "proof_of_address",
          required: true,
        },
      ],
      documents: [reusablePassport, temporaryProof],
      now: new Date("2026-12-13T10:00:00.000Z"),
    });

    expect(result.reusable.map((entry) => entry.document.documentId)).toEqual([documentId]);
    expect(result.missingRequired.map((requirement) => requirement.category)).toEqual([
      "proof_of_address",
    ]);
  });

  it("reports expired documents as outdated unless allowed", () => {
    const requirement = {
      requirementId,
      applicationId,
      category: "id_card" as const,
      required: false,
    };
    const result = matchDocumentRequirements({
      customerId,
      requirements: [requirement],
      documents: [expiredId],
      now: new Date("2026-12-13T10:00:00.000Z"),
    });

    expect(result.outdated.map((entry) => entry.document.documentId)).toEqual([
      expiredId.documentId,
    ]);
    expect(result.missingRequired).toHaveLength(0);

    const allowed = matchDocumentRequirements({
      customerId,
      requirements: [{ ...requirement, allowExpired: true }],
      documents: [expiredId],
      now: new Date("2026-12-13T10:00:00.000Z"),
    });
    expect(allowed.reusable.map((entry) => entry.document.documentId)).toEqual([
      expiredId.documentId,
    ]);
  });

  it("ignores documents belonging to another customer", () => {
    const result = matchDocumentRequirements({
      customerId: otherCustomerId,
      requirements: [{ requirementId, applicationId, category: "passport", required: true }],
      documents: [reusablePassport],
      now: new Date("2026-12-13T10:00:00.000Z"),
    });

    expect(result.missingRequired).toHaveLength(1);
  });
});
