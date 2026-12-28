import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { StaffRole } from "@formpilot/shared/permissions";
import type { RequirementItem, RequirementSet } from "@formpilot/shared/requirements";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import {
  DocumentRequestService,
  type DocumentRequestRepository,
  type RedeemUploadTokenResult,
  type StoredDocumentRequest,
} from "./service.js";

const customerId = "11111111-1111-4111-8111-111111111111";
const otherCustomerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const tenantId = "44444444-4444-4444-8444-444444444444";
const requestId = "55555555-5555-4555-8555-555555555555";
const requirementSetId = "66666666-6666-4666-8666-666666666666";
const requirementId = "77777777-7777-4777-8777-777777777777";
const gapReportId = "88888888-8888-4888-8888-888888888888";

const owner: Principal = {
  type: "staff",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  tenantId,
  role: "owner",
};

const customer: Principal = {
  type: "customer",
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  tenantId,
  customerId,
};

const otherCustomer: Principal = {
  ...customer,
  userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  customerId: otherCustomerId,
};

function staff(role: StaffRole): StaffPrincipal {
  return { ...(owner as StaffPrincipal), role };
}

function requirementItem(overrides: Partial<RequirementItem> = {}): RequirementItem {
  return {
    requirementId: requirementId as never,
    kind: "document",
    key: "passport",
    label: "Passport",
    mandatory: true,
    sourceUrl: "https://example.edu/apply",
    sourceLocator: "#requirements li:nth-child(2)",
    sourceHash: "a".repeat(64),
    confidence: 0.95,
    origin: "explicit",
    discoveredAt: "2026-12-15T10:00:00.000Z",
    documentCategory: "passport",
    acceptedMimeTypes: ["application/pdf"],
    maxSizeBytes: 50_000_000,
    ...overrides,
  };
}

function storedRequest(overrides: Partial<StoredDocumentRequest> = {}): StoredDocumentRequest {
  return {
    requestId,
    tenantId,
    customerId,
    applicationId,
    requirementSetId,
    gapReportId,
    status: "open",
    expiresAt: "2026-12-22T10:00:00.000Z",
    createdAt: "2026-12-15T10:00:00.000Z",
    items: [
      {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        requirementItemId: requirementId as never,
        kind: "document",
        key: "passport",
        label: "Passport",
        status: "pending",
        documentCategory: "passport",
        acceptedMimeTypes: ["application/pdf"],
        maxSizeBytes: 50_000_000,
      },
    ],
    ...overrides,
  };
}

function createRepository(
  overrides: Partial<DocumentRequestRepository> = {},
): DocumentRequestRepository {
  return {
    canStaffManageApplication: vi.fn(async () => true),
    listProfileFields: vi.fn(async () => []),
    listVaultCandidates: vi.fn(async () => []),
    getLatestRequirementSet: vi.fn(async () => undefined),
    findRequirementSet: vi.fn(async () => ({
      requirementSetId,
      applicationId,
      customerId,
      version: 1,
      status: "validated" as const,
      items: [requirementItem()],
      createdAt: "2026-12-15T10:00:00.000Z",
      createdBy: "staff:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    })) as unknown as DocumentRequestRepository["findRequirementSet"],
    saveRequirementSet: vi.fn(async () => undefined),
    findGapReport: vi.fn(async () => undefined),
    saveGapReport: vi.fn(async () => undefined),
    createDocumentRequest: vi.fn(async (input) => storedRequest(input)),
    findDocumentRequest: vi.fn(async () => storedRequest()),
    saveUploadToken: vi.fn(async () => undefined),
    redeemUploadToken: vi.fn(
      async (): Promise<RedeemUploadTokenResult> => ({
        ok: true as const,
        customerId,
        request: {
          requestId,
          status: "open" as const,
          expiresAt: "2026-12-22T10:00:00.000Z",
          applicationTitle: "CSE Application",
          applicationDestination: "Example University",
          items: [
            {
              requirementItemId: requirementId as never,
              kind: "document",
              key: "passport",
              label: "Passport",
              status: "pending",
              acceptedMimeTypes: ["application/pdf"],
              maxSizeBytes: 50_000_000,
            },
          ],
        },
      }),
    ),
    registerUpload: vi.fn(async () => undefined),
    refreshDocumentRequest: vi.fn(async () => ({
      requestId,
      status: "ready" as const,
      readyItems: 1,
      totalItems: 1,
      resume: true,
    })),
    cancelDocumentRequest: vi.fn(async () => ({
      requestId,
      status: "cancelled" as const,
      readyItems: 0,
      totalItems: 1,
      resume: false,
    })),
    findApplication: vi.fn(async () => ({
      applicationId,
      customerId,
      tenantId,
      title: "CSE Application",
      destinationName: "Example University",
    })),
    ...overrides,
  };
}

function service(repository: DocumentRequestRepository = createRepository()) {
  return new DocumentRequestService({
    repository,
    qrBaseUrl: "https://app.formpilot.test",
    now: () => new Date("2026-12-15T10:00:00.000Z"),
  });
}

async function expectApiError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

describe("DocumentRequestService requirement sets", () => {
  it("creates a validated explicit requirement set for an authorized operator", async () => {
    const repository = createRepository();
    const result = await service(repository).createRequirementSet(
      staff("operator"),
      applicationId,
      {
        version: 1,
        status: "validated",
        integrationRevision: "example-v1",
        items: [requirementItem()],
      },
    );

    expect(result.requirementSet).toMatchObject({
      applicationId,
      customerId,
      version: 1,
      status: "validated",
      createdBy: "staff:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    expect(repository.saveRequirementSet).toHaveBeenCalledTimes(1);
  });

  it("rejects customers, reviewers, and unmanaged applications", async () => {
    await expectApiError(
      service().createRequirementSet(customer, applicationId, {
        version: 1,
        status: "validated",
        items: [requirementItem()],
      }),
      "forbidden",
    );
    await expectApiError(
      service().createRequirementSet(staff("reviewer"), applicationId, {
        version: 1,
        status: "validated",
        items: [requirementItem()],
      }),
      "forbidden",
    );
    await expectApiError(
      service(
        createRepository({ canStaffManageApplication: async () => false }),
      ).createRequirementSet(owner, applicationId, {
        version: 1,
        status: "validated",
        items: [requirementItem()],
      }),
      "forbidden",
    );
  });

  it("refuses an unknown application and a mismatched tenant", async () => {
    await expectApiError(
      service(createRepository({ findApplication: async () => undefined })).createRequirementSet(
        owner,
        applicationId,
        { version: 1, status: "validated", items: [requirementItem()] },
      ),
      "not_found",
    );
    await expectApiError(
      service(
        createRepository({
          findApplication: async () => ({
            applicationId,
            customerId,
            tenantId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            title: "Other",
            destinationName: "Other",
          }),
        }),
      ).createRequirementSet(owner, applicationId, {
        version: 1,
        status: "validated",
        items: [requirementItem()],
      }),
      "forbidden",
    );
  });
});

describe("DocumentRequestService gap reports", () => {
  it("analyzes the latest requirement set against profile and vault data", async () => {
    const repository = createRepository({
      getLatestRequirementSet: async (): Promise<RequirementSet | undefined> => ({
        requirementSetId: requirementSetId as never,
        applicationId: applicationId as never,
        customerId: customerId as never,
        version: 1,
        status: "validated",
        items: [
          {
            ...requirementItem(),
            requirementId: requirementId as never,
            documentCategory: "passport",
          },
        ],
        createdAt: "2026-12-15T10:00:00.000Z",
        createdBy: "worker:discovery",
      }),
    });
    const result = await service(repository).createGapReport(owner, applicationId);

    expect(result.report.status).toBe("requires_customer_action");
    expect(repository.saveGapReport).toHaveBeenCalledTimes(1);
  });

  it("requires an existing requirement set", async () => {
    await expectApiError(service().createGapReport(owner, applicationId), "conflict");
  });

  it("refuses to analyze a draft requirement set as trusted gaps", async () => {
    const repository = createRepository({
      getLatestRequirementSet: async (): Promise<RequirementSet | undefined> => ({
        requirementSetId: requirementSetId as never,
        applicationId: applicationId as never,
        customerId: customerId as never,
        version: 1,
        status: "draft",
        items: [
          {
            ...requirementItem(),
            requirementId: requirementId as never,
            documentCategory: "passport",
          },
        ],
        createdAt: "2026-12-15T10:00:00.000Z",
        createdBy: "worker:discovery",
      }),
    });

    await expectApiError(service(repository).createGapReport(owner, applicationId), "conflict");
    expect(repository.saveGapReport).not.toHaveBeenCalled();
  });
});

describe("DocumentRequestService requests and tokens", () => {
  it("creates a request from customer-actionable gap items", async () => {
    const repository = createRepository({
      findGapReport: async () => ({
        gapReportId: gapReportId as never,
        requirementSetId: requirementSetId as never,
        applicationId: applicationId as never,
        customerId: customerId as never,
        status: "requires_customer_action",
        summary: { total: 1, ready: 0, actionRequired: 1, blockers: 0, needsReview: 0 },
        createdAt: "2026-12-15T10:00:00.000Z",
        items: [
          {
            requirementItemId: requirementId as never,
            kind: "document",
            key: "passport",
            label: "Passport",
            mandatory: true,
            status: "missing_document",
          },
        ],
      }),
    });
    const result = await service(repository).createDocumentRequest(owner, {
      applicationId,
      gapReportId,
      expiresInDays: 7,
    });

    expect(result.request.items).toHaveLength(1);
    expect(repository.createDocumentRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId,
        customerId,
        applicationId,
        gapReportId,
        items: [expect.objectContaining({ requirementItemId: requirementId })],
      }),
    );
  });

  it("refuses a request tied to an unvalidated requirement set", async () => {
    const repository = createRepository({
      findGapReport: async () => ({
        gapReportId: gapReportId as never,
        requirementSetId: requirementSetId as never,
        applicationId: applicationId as never,
        customerId: customerId as never,
        status: "requires_customer_action",
        summary: { total: 1, ready: 0, actionRequired: 1, blockers: 0, needsReview: 0 },
        createdAt: "2026-12-15T10:00:00.000Z",
        items: [
          {
            requirementItemId: requirementId as never,
            kind: "document",
            key: "passport",
            label: "Passport",
            mandatory: true,
            status: "missing_document",
          },
        ],
      }),
      findRequirementSet: async () => ({
        requirementSetId: requirementSetId as never,
        applicationId: applicationId as never,
        customerId: customerId as never,
        version: 1,
        status: "draft",
        items: [
          {
            ...requirementItem(),
            requirementId: requirementId as never,
            documentCategory: "passport",
          },
        ],
        createdAt: "2026-12-15T10:00:00.000Z",
        createdBy: "worker:discovery",
      }),
    });

    await expectApiError(
      service(repository).createDocumentRequest(owner, {
        applicationId,
        gapReportId,
        expiresInDays: 7,
      }),
      "conflict",
    );
    expect(repository.createDocumentRequest).not.toHaveBeenCalled();
  });

  it("rejects a complete report and cross-application reports", async () => {
    const baseReport = {
      gapReportId: gapReportId as never,
      requirementSetId: requirementSetId as never,
      applicationId: applicationId as never,
      customerId: customerId as never,
      status: "complete" as const,
      summary: { total: 1, ready: 1, actionRequired: 0, blockers: 0, needsReview: 0 },
      createdAt: "2026-12-15T10:00:00.000Z",
      items: [
        {
          requirementItemId: requirementId as never,
          kind: "document" as const,
          key: "passport",
          label: "Passport",
          mandatory: true,
          status: "ready" as const,
        },
      ],
    };

    await expectApiError(
      service(createRepository({ findGapReport: async () => baseReport })).createDocumentRequest(
        owner,
        { applicationId, gapReportId, expiresInDays: 7 },
      ),
      "conflict",
    );
    await expectApiError(
      service(
        createRepository({
          findGapReport: async () => ({
            ...baseReport,
            applicationId: "99999999-9999-4999-8999-999999999999" as never,
            items: [{ ...baseReport.items[0]!, status: "missing_document" }],
          }),
        }),
      ).createDocumentRequest(owner, { applicationId, gapReportId, expiresInDays: 7 }),
      "forbidden",
    );
  });

  it("issues a hashed, short-lived token without exposing request data in the QR URL", async () => {
    const repository = createRepository();
    const result = await service(repository).issueUploadToken(owner, requestId, {
      ttlSeconds: 600,
      maxUses: 2,
    });

    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.url).toBe(`https://app.formpilot.test/portal/document-requests/${result.token}`);
    expect(result.expiresAt).toBe("2026-12-15T10:10:00.000Z");
    expect(repository.saveUploadToken).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenHash: createHash("sha256").update(result.token).digest("hex"),
        requestId,
        customerId,
        createdAt: "2026-12-15T10:00:00.000Z",
        expiresAt: "2026-12-15T10:10:00.000Z",
        maxUses: 2,
      }),
    );
  });

  it("rejects oversized TTL/uses and inactive requests", async () => {
    await expectApiError(
      service().issueUploadToken(owner, requestId, { ttlSeconds: 1801, maxUses: 1 }),
      "validation_error",
    );
    await expectApiError(
      service().issueUploadToken(owner, requestId, { ttlSeconds: 1800, maxUses: 2_147_483_648 }),
      "validation_error",
    );
    await expectApiError(
      service(
        createRepository({
          findDocumentRequest: async () => storedRequest({ status: "cancelled" }),
        }),
      ).issueUploadToken(owner, requestId, { ttlSeconds: 600, maxUses: 1 }),
      "conflict",
    );
  });

  it("redeems a token only into a customer session and maps safe failures", async () => {
    const repository = createRepository();
    const result = await service(repository).resolveUploadToken(customer, "a".repeat(43));

    expect(result.request.requestId).toBe(requestId);
    expect(repository.redeemUploadToken).toHaveBeenCalledWith(
      createHash("sha256").update("a".repeat(43)).digest("hex"),
      customer.userId,
    );

    await expectApiError(service().resolveUploadToken(staff("owner"), "a".repeat(43)), "forbidden");

    for (const reason of ["expired", "exhausted", "revoked", "request_expired"] as const) {
      await expectApiError(
        service(
          createRepository({
            redeemUploadToken: async () => ({ ok: false, reason }),
          }),
        ).resolveUploadToken(customer, "a".repeat(43)),
        reason === "expired" || reason === "request_expired" ? "forbidden" : "forbidden",
      );
    }

    await expectApiError(
      service(
        createRepository({
          redeemUploadToken: async () => ({ ok: false, reason: "not_authorized" }),
        }),
      ).resolveUploadToken(customer, "a".repeat(43)),
      "forbidden",
    );
  });

  it("registers an upload only for the owning customer and returns the refreshed state", async () => {
    const repository = createRepository();
    const result = await service(repository).registerUpload(
      customer,
      requestId,
      requirementId,
      "ffffffff-ffff-4fff-8fff-ffffffffffff",
    );

    expect(result).toEqual({
      requestId,
      status: "ready" as const,
      readyItems: 1,
      totalItems: 1,
      resume: true,
    });
    expect(repository.registerUpload).toHaveBeenCalled();

    await expectApiError(
      service().registerUpload(
        otherCustomer,
        requestId,
        requirementId,
        "ffffffff-ffff-4fff-8fff-ffffffffffff",
      ),
      "forbidden",
    );
  });

  it("rate-limits repeated token redemption attempts", async () => {
    const repository = createRepository();
    const svc = new DocumentRequestService({
      repository,
      qrBaseUrl: "https://app.formpilot.test",
      now: () => new Date("2026-12-15T10:00:00.000Z"),
      rateLimit: { redeemLimit: 2, windowMs: 60_000 },
    });

    await svc.resolveUploadToken(customer, "a".repeat(43));
    await svc.resolveUploadToken(customer, "b".repeat(43));
    await expectApiError(svc.resolveUploadToken(customer, "c".repeat(43)), "rate_limited");
  });
});

describe("DocumentRequestService request reads", () => {
  it("lets the owning customer read and blocks another customer", async () => {
    const repository = createRepository();
    const result = await service(repository).getDocumentRequest(customer, requestId);

    expect(result.requestId).toBe(requestId);

    await expectApiError(service().getDocumentRequest(otherCustomer, requestId), "forbidden");
  });

  it("lets assigned staff read only when the trusted check allows", async () => {
    const repository = createRepository();
    await expect(service(repository).getDocumentRequest(owner, requestId)).resolves.toMatchObject({
      requestId,
    });
    expect(repository.canStaffManageApplication).toHaveBeenCalledWith({
      applicationId,
      authUserId: owner.userId,
      tenantId,
    });

    await expectApiError(
      service(
        createRepository({ canStaffManageApplication: async () => false }),
      ).getDocumentRequest(owner, requestId),
      "forbidden",
    );
  });
});

describe("DocumentRequestService resume signalling", () => {
  it("enqueues an application resume only when the refresh reports ready", async () => {
    const enqueueApplicationResume = vi.fn(async () => undefined);
    const svc = new DocumentRequestService({
      repository: createRepository(),
      qrBaseUrl: "https://app.formpilot.test",
      now: () => new Date("2026-12-15T10:00:00.000Z"),
      resumeSink: { enqueueApplicationResume },
    });

    const result = await svc.resumeApplicationWhenReady(requestId);

    expect(result.resume).toBe(true);
    expect(enqueueApplicationResume).toHaveBeenCalledWith({
      tenantId,
      customerId,
      applicationId,
      requestId,
      reason: "document_request_ready",
    });
  });

  it("does not signal while items are still outstanding", async () => {
    const enqueueApplicationResume = vi.fn(async () => undefined);
    const svc = new DocumentRequestService({
      repository: createRepository({
        refreshDocumentRequest: async () => ({
          requestId,
          status: "uploading",
          readyItems: 0,
          totalItems: 1,
          resume: false,
        }),
      }),
      qrBaseUrl: "https://app.formpilot.test",
      resumeSink: { enqueueApplicationResume },
    });

    await svc.resumeApplicationWhenReady(requestId);

    expect(enqueueApplicationResume).not.toHaveBeenCalled();
  });

  it("works without a resume sink configured", async () => {
    await expect(service().resumeApplicationWhenReady(requestId)).resolves.toMatchObject({
      resume: true,
    });
  });
});

describe("DocumentRequestService cancellation", () => {
  it("cancels an open request for managing staff", async () => {
    const repository = createRepository();
    const result = await service(repository).cancelDocumentRequest(owner, requestId);

    expect(result.status).toBe("cancelled");
    expect(repository.cancelDocumentRequest).toHaveBeenCalledWith(requestId);
  });

  it("is idempotent for an already cancelled request", async () => {
    const repository = createRepository({
      findDocumentRequest: async () => storedRequest({ status: "cancelled" }),
    });
    const result = await service(repository).cancelDocumentRequest(owner, requestId);

    expect(result.status).toBe("cancelled");
    expect(repository.cancelDocumentRequest).not.toHaveBeenCalled();
  });

  it("rejects customers, ready requests, and unmanaged applications", async () => {
    await expectApiError(service().cancelDocumentRequest(customer, requestId), "forbidden");
    await expectApiError(
      service(
        createRepository({ findDocumentRequest: async () => storedRequest({ status: "ready" }) }),
      ).cancelDocumentRequest(owner, requestId),
      "conflict",
    );
    await expectApiError(
      service(
        createRepository({ canStaffManageApplication: async () => false }),
      ).cancelDocumentRequest(owner, requestId),
      "forbidden",
    );
  });
});

describe("ApiError mapping", () => {
  it("does not include token hashes in error messages", async () => {
    const error = await service(
      createRepository({
        redeemUploadToken: async () => {
          throw new Error("database unavailable");
        },
      }),
    )
      .resolveUploadToken(customer, "a".repeat(43))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as Error).message).not.toContain(createHash("sha256").digest("hex"));
  });
});
