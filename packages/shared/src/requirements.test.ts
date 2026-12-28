import { describe, expect, it } from "vitest";
import {
  buildGapReport,
  buildDocumentRequestQrUrl,
  canUseDocumentUploadToken,
  selectRequestableGaps,
  validateDocumentUploadToken,
  validateRequirementSet,
  type DocumentUploadToken,
  type RequirementItem,
  type RequirementSet,
  type VaultDocumentCandidate,
} from "./requirements.js";
import type { CustomerProfileField } from "./customer-profile.js";
import { asCustomerId, asUploadTokenId } from "./domain-ids.js";

const customerId = "11111111-1111-4111-8111-111111111111";
const applicationId = "22222222-2222-4222-8222-222222222222";
const requirementSetId = "33333333-3333-4333-8333-333333333333";
const requirementId = "44444444-4444-4444-8444-444444444444";
const documentId = "55555555-5555-4555-8555-555555555555";
const documentVersionId = "66666666-6666-4666-8666-666666666666";
const tokenId = "77777777-7777-4777-8777-777777777777";

function requirementItem(overrides: Record<string, unknown> = {}): RequirementItem {
  return {
    requirementId,
    kind: "document",
    key: "passport",
    label: "Passport",
    mandatory: true,
    sourceUrl: "https://example.edu/admissions/apply",
    sourceLocator: "#requirements li:nth-child(2)",
    sourceHash: "a".repeat(64),
    confidence: 0.95,
    origin: "explicit",
    discoveredAt: "2026-12-15T10:00:00.000Z",
    documentCategory: "passport",
    ...overrides,
  } as RequirementItem;
}

function requirementSet(items: unknown[] = [requirementItem()]): RequirementSet {
  return validateRequirementSet({
    requirementSetId,
    applicationId,
    customerId,
    version: 1,
    status: "validated",
    items,
    createdAt: "2026-12-15T10:00:00.000Z",
    createdBy: "worker:discovery",
  });
}

function profileField(overrides: Record<string, unknown> = {}): CustomerProfileField {
  return {
    field: "full_name",
    value: "Test Customer",
    source: "customer",
    status: "verified",
    ...overrides,
  };
}

function documentCandidate(overrides: Record<string, unknown> = {}): VaultDocumentCandidate {
  return {
    document: {
      documentId,
      customerId,
      category: "passport",
      scope: "vault",
      reusable: true,
      status: "active",
      currentVersionId: documentVersionId,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
    scanStatus: "clean",
    ...overrides,
  } as VaultDocumentCandidate;
}

describe("requirement set validation", () => {
  it("accepts an explicit validated requirement with provenance", () => {
    const set = requirementSet();

    expect(set.items).toHaveLength(1);
    expect(set.items[0]?.kind).toBe("document");
  });

  it("rejects duplicate requirement ids and keys", () => {
    expect(() => requirementSet([requirementItem(), requirementItem()])).toThrow(/duplicate/i);
    expect(() =>
      requirementSet([
        requirementItem(),
        requirementItem({
          requirementId: "88888888-8888-4888-8888-888888888888",
        }),
      ]),
    ).toThrow(/duplicate/i);
  });

  it("rejects missing provenance and invalid confidence", () => {
    expect(() => requirementSet([requirementItem({ sourceUrl: "" })])).toThrow(/source/i);
    expect(() => requirementSet([requirementItem({ sourceHash: "xyz" })])).toThrow(/source hash/i);
    expect(() => requirementSet([requirementItem({ confidence: 1.2 })])).toThrow(/confidence/i);
    expect(() => requirementSet([requirementItem({ sourceUrl: "javascript:alert(1)" })])).toThrow(
      /http/i,
    );
  });

  it("requires a category for document requirements and forbids one for fields", () => {
    expect(() => requirementSet([requirementItem({ documentCategory: undefined })])).toThrow(
      /category/i,
    );
    expect(() =>
      requirementSet([
        requirementItem({
          kind: "field",
          key: "full_name",
          label: "Full name",
          documentCategory: "passport",
        }),
      ]),
    ).toThrow(/category/i);
  });

  it("accepts custom lowercase document categories and rejects malformed keys", () => {
    const set = requirementSet([
      requirementItem({
        key: "trade_license",
        label: "Trade License",
        documentCategory: "trade_license",
      }),
    ]);
    expect(set.items[0]?.documentCategory).toBe("trade_license");

    expect(() => requirementSet([requirementItem({ documentCategory: "Trade License" })])).toThrow(
      /category/i,
    );
  });

  it("does not allow inferred items to be pre-validated", () => {
    expect(() => requirementSet([requirementItem({ origin: "inferred" })])).toThrow(/inferred/i);

    const draft = validateRequirementSet({
      ...requirementSet(),
      status: "needs_review",
      items: [
        requirementItem({
          origin: "inferred",
          confidence: 0.4,
        }),
      ],
    });

    expect(draft.status).toBe("needs_review");
  });
});

describe("gap analysis", () => {
  it("marks a clean unexpired vault document ready", () => {
    const report = buildGapReport({
      requirementSet: requirementSet(),
      profileFields: [],
      documents: [documentCandidate()],
      now: new Date("2026-12-15T12:00:00.000Z"),
    });

    expect(report.status).toBe("complete");
    expect(report.items[0]).toMatchObject({
      status: "ready",
      resolvedDocumentId: documentId,
      resolvedDocumentVersionId: documentVersionId,
    });
  });

  it("matches custom document categories such as trade_license", () => {
    const set = requirementSet([
      requirementItem({
        key: "trade_license",
        label: "Trade License",
        documentCategory: "trade_license",
      }),
    ]);
    const missing = buildGapReport({
      requirementSet: set,
      profileFields: [],
      documents: [],
      now: new Date("2026-12-15T12:00:00.000Z"),
    });
    expect(missing.items[0]?.status).toBe("missing_document");

    const candidate: VaultDocumentCandidate = {
      document: {
        ...documentCandidate().document,
        category: "trade_license",
      },
      scanStatus: "clean",
    };
    const ready = buildGapReport({
      requirementSet: set,
      profileFields: [],
      documents: [candidate],
      now: new Date("2026-12-15T12:00:00.000Z"),
    });
    expect(ready.items[0]).toMatchObject({
      status: "ready",
      resolvedDocumentId: documentId,
    });
  });

  it("reports missing documents and identifies customer-actionable gaps", () => {
    const report = buildGapReport({
      requirementSet: requirementSet(),
      profileFields: [],
      documents: [],
      now: new Date("2026-12-15T12:00:00.000Z"),
    });

    expect(report.status).toBe("requires_customer_action");
    expect(report.items[0]?.status).toBe("missing_document");
    expect(selectRequestableGaps(report)).toEqual([
      expect.objectContaining({ requirementItemId: requirementId }),
    ]);
  });

  it("lets a clean vault CV defer missing profile fields to AI extraction", () => {
    const fieldSet = requirementSet([
      requirementItem({
        kind: "field",
        key: "full_name",
        label: "Full name",
        documentCategory: undefined,
      }),
    ]);
    const cvCandidate: VaultDocumentCandidate = {
      document: {
        ...documentCandidate().document,
        documentId: "99999999-9999-4999-8999-999999999999" as never,
        category: "cv",
      },
      scanStatus: "clean",
    };

    const withoutCv = buildGapReport({
      requirementSet: fieldSet,
      profileFields: [],
      documents: [],
      now: new Date("2026-12-15T12:00:00.000Z"),
    });
    expect(withoutCv.items[0]?.status).toBe("missing_information");
    expect(selectRequestableGaps(withoutCv)).toHaveLength(1);

    const withCv = buildGapReport({
      requirementSet: fieldSet,
      profileFields: [],
      documents: [cvCandidate],
      now: new Date("2026-12-15T12:00:00.000Z"),
    });
    expect(withCv.items[0]).toMatchObject({
      status: "needs_review",
      reason: "available_from_cv",
    });
    expect(withCv.summary).toMatchObject({ actionRequired: 0, needsReview: 1 });
    expect(withCv.status).toBe("requires_review");
    expect(selectRequestableGaps(withCv)).toEqual([]);

    const pendingCv = buildGapReport({
      requirementSet: fieldSet,
      profileFields: [],
      documents: [{ ...cvCandidate, scanStatus: "pending" }],
      now: new Date("2026-12-15T12:00:00.000Z"),
    });
    expect(pendingCv.items[0]?.status).toBe("missing_information");
  });

  it("maps scan, expiry, review, and ambiguity states without leaking unsafe documents", () => {
    const pending = buildGapReport({
      requirementSet: requirementSet(),
      profileFields: [],
      documents: [documentCandidate({ scanStatus: "pending" })],
    });
    expect(pending.items[0]?.status).toBe("scan_pending");

    const malicious = buildGapReport({
      requirementSet: requirementSet(),
      profileFields: [],
      documents: [documentCandidate({ scanStatus: "malicious" })],
    });
    expect(malicious.items[0]?.status).toBe("unavailable");

    const expired = buildGapReport({
      requirementSet: requirementSet(),
      profileFields: [],
      documents: [
        documentCandidate({
          document: {
            ...documentCandidate().document,
            expiresAt: "2020-01-01T00:00:00.000Z",
          },
        }),
      ],
      now: new Date("2026-12-15T12:00:00.000Z"),
    });
    expect(expired.items[0]?.status).toBe("expired");

    const replacement = buildGapReport({
      requirementSet: requirementSet(),
      profileFields: [],
      documents: [documentCandidate({ reviewStatus: "changes_requested" })],
    });
    expect(replacement.items[0]?.status).toBe("needs_replacement");

    const ambiguous = buildGapReport({
      requirementSet: requirementSet(),
      profileFields: [],
      documents: [
        documentCandidate(),
        documentCandidate({
          document: {
            ...documentCandidate().document,
            documentId: "99999999-9999-4999-8999-999999999999",
          },
        }),
      ],
    });
    expect(ambiguous.items[0]?.status).toBe("needs_confirmation");
  });

  it("matches verified profile fields and never reuses another customer's document", () => {
    const fieldSet = requirementSet([
      requirementItem({
        kind: "field",
        key: "full_name",
        label: "Full name",
        documentCategory: undefined,
      }),
    ]);
    const ready = buildGapReport({
      requirementSet: fieldSet,
      profileFields: [profileField()],
      documents: [],
    });
    expect(ready.items[0]?.status).toBe("ready");

    const missing = buildGapReport({
      requirementSet: fieldSet,
      profileFields: [profileField({ status: "rejected" })],
      documents: [],
    });
    expect(missing.items[0]?.status).toBe("missing_information");

    const otherCustomer = buildGapReport({
      requirementSet: requirementSet(),
      profileFields: [],
      documents: [
        documentCandidate({
          document: {
            ...documentCandidate().document,
            customerId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          },
        }),
      ],
    });
    expect(otherCustomer.items[0]?.status).toBe("missing_document");
  });

  it("treats inferred requirements and blockers as human review, not ready", () => {
    const inferred = buildGapReport({
      requirementSet: {
        ...requirementSet(),
        items: [requirementItem({ origin: "inferred", confidence: 0.4 })],
      },
      profileFields: [],
      documents: [documentCandidate()],
    });
    expect(inferred.items[0]?.status).toBe("needs_confirmation");
    expect(inferred.status).toBe("requires_review");

    const blocker = requirementSet([
      requirementItem({
        kind: "blocker",
        key: "captcha",
        label: "CAPTCHA detected",
        documentCategory: undefined,
      }),
    ]);
    const report = buildGapReport({
      requirementSet: blocker,
      profileFields: [],
      documents: [],
    });
    expect(report.items[0]?.status).toBe("needs_review");
    expect(report.summary.blockers).toBe(1);
  });
});

describe("upload token safety", () => {
  const token: DocumentUploadToken = {
    tokenId: asUploadTokenId(tokenId),
    tokenHash: "b".repeat(64),
    requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    customerId: asCustomerId(customerId),
    createdAt: "2026-12-15T10:00:00.000Z",
    expiresAt: "2026-12-15T10:10:00.000Z",
    maxUses: 3,
    usedCount: 0,
  };

  it("accepts a bounded unused token and rejects replay/exhaustion/expiry", () => {
    expect(validateDocumentUploadToken(token)).toMatchObject({ maxUses: 3 });
    expect(canUseDocumentUploadToken(token, new Date("2026-12-15T10:05:00.000Z"))).toEqual({
      ok: true,
    });
    expect(canUseDocumentUploadToken(token, new Date("2026-12-15T10:10:00.000Z"))).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(
      canUseDocumentUploadToken({ ...token, usedCount: 3 }, new Date("2026-12-15T10:05:00Z")),
    ).toEqual({ ok: false, reason: "exhausted" });
    expect(
      canUseDocumentUploadToken(
        { ...token, revokedAt: "2026-12-15T10:06:00.000Z" },
        new Date("2026-12-15T10:07:00Z"),
      ),
    ).toEqual({ ok: false, reason: "revoked" });
  });

  it("accepts a full 30-minute TTL and an effectively unlimited use cap", () => {
    const unlimited = validateDocumentUploadToken({
      ...token,
      expiresAt: "2026-12-15T10:30:00.000Z",
      maxUses: 2_147_483_647,
      usedCount: 500,
    });

    expect(unlimited.maxUses).toBe(2_147_483_647);
    expect(canUseDocumentUploadToken(unlimited, new Date("2026-12-15T10:29:59.000Z"))).toEqual({
      ok: true,
    });
    expect(canUseDocumentUploadToken(unlimited, new Date("2026-12-15T10:30:00.000Z"))).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("rejects TTLs above the 1800 second baseline and invalid hashes", () => {
    expect(() =>
      validateDocumentUploadToken({
        ...token,
        expiresAt: "2026-12-15T10:31:00.000Z",
      }),
    ).toThrow(/TTL/i);
    expect(() => validateDocumentUploadToken({ ...token, tokenHash: "plaintext-token" })).toThrow(
      /hash/i,
    );
  });

  it("builds a PII-free QR URL under the portal route", () => {
    const rawToken = "A".repeat(43);

    expect(buildDocumentRequestQrUrl("https://app.formpilot.test", rawToken)).toBe(
      `https://app.formpilot.test/portal/document-requests/${rawToken}`,
    );
    expect(() => buildDocumentRequestQrUrl("https://app.formpilot.test", "short")).toThrow(
      /token/i,
    );
    expect(() => buildDocumentRequestQrUrl("https://app.formpilot.test", "a".repeat(44))).toThrow(
      /token/i,
    );
  });
});
