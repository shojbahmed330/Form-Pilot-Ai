import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { SessionResolver } from "../auth/session.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import type { DocumentRequestService } from "./service.js";

const applicationId = "33333333-3333-4333-8333-333333333333";
const gapReportId = "88888888-8888-4888-8888-888888888888";
const requestId = "55555555-5555-4555-8555-555555555555";
const tenantId = "44444444-4444-4444-8444-444444444444";
const customerId = "11111111-1111-4111-8111-111111111111";

const operator: Principal = {
  type: "staff",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  tenantId,
  role: "operator",
};

function createService(overrides: Partial<DocumentRequestService> = {}): DocumentRequestService {
  return {
    createDocumentRequest: vi.fn(async () => ({ request: { requestId } })),
    issueUploadToken: vi.fn(async () => ({
      token: "t".repeat(43),
      url: `https://app.formpilot.test/portal/document-requests/${"t".repeat(43)}`,
      expiresAt: "2026-12-15T10:10:00.000Z",
      requestId,
    })),
    getDocumentRequest: vi.fn(async () => ({ requestId, status: "open", items: [] })),
    refreshDocumentRequest: vi.fn(async () => ({
      requestId,
      status: "ready",
      readyItems: 1,
      totalItems: 1,
      resume: true,
    })),
    cancelDocumentRequest: vi.fn(async () => ({
      requestId,
      status: "cancelled",
      readyItems: 0,
      totalItems: 1,
      resume: false,
    })),
    ...overrides,
  } as unknown as DocumentRequestService;
}

function buildTestApp(service: DocumentRequestService, sessionResolver?: SessionResolver) {
  return buildApp({
    logger: false,
    documentRequests: service,
    ...(sessionResolver === undefined ? {} : { sessionResolver }),
  });
}

describe("document request routes", () => {
  it("is not registered when no service is configured", async () => {
    const app = buildApp({ logger: false });
    const response = await app.inject({
      method: "GET",
      url: `/v1/document-requests/${requestId}`,
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "not_found" } });
    await app.close();
  });

  it("delegates rejection of an unauthenticated session to the trusted service", async () => {
    const service = createService({
      getDocumentRequest: vi.fn(async () => {
        throw new ApiError("unauthenticated", "Authentication is required.");
      }),
    } as Partial<DocumentRequestService>);
    const app = buildTestApp(service);
    const response = await app.inject({
      method: "GET",
      url: `/v1/document-requests/${requestId}`,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: "unauthenticated" } });
    await app.close();
  });

  it("returns a QR-ready upload token URL once for an authenticated operator", async () => {
    const service = createService();
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "POST",
      url: `/v1/document-requests/${requestId}/upload-token`,
      payload: { ttlSeconds: 900, maxUses: 2 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ requestId, expiresAt: expect.any(String) });
    expect(service.issueUploadToken).toHaveBeenCalledWith(operator, requestId, {
      ttlSeconds: 900,
      maxUses: 2,
    });
    await app.close();
  });

  it("passes the request id and default token bounds when no payload is sent", async () => {
    const service = createService();
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "POST",
      url: `/v1/document-requests/${requestId}/upload-token`,
      payload: {},
    });

    expect(response.statusCode).toBe(200);
    expect(service.issueUploadToken).toHaveBeenCalledTimes(1);
    expect(service.issueUploadToken).toHaveBeenCalledWith(operator, requestId, {
      ttlSeconds: 1800,
      maxUses: 2_147_483_647,
    });
    await app.close();
  });

  it("validates application and gap report identifiers", async () => {
    const app = buildTestApp(createService(), async () => operator);
    const response = await app.inject({
      method: "POST",
      url: "/v1/document-requests",
      payload: { applicationId: "not-a-uuid", gapReportId, expiresInDays: 7 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "validation_error" } });
    await app.close();
  });

  it("creates a document request for a validated payload", async () => {
    const service = createService();
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "POST",
      url: "/v1/document-requests",
      payload: { applicationId, gapReportId, expiresInDays: 7 },
    });

    expect(response.statusCode).toBe(201);
    expect(service.createDocumentRequest).toHaveBeenCalledWith(operator, {
      applicationId,
      gapReportId,
      expiresInDays: 7,
    });
    await app.close();
  });

  it("surfaces service authorization errors as HTTP errors", async () => {
    const service = createService({
      refreshDocumentRequest: vi.fn(async () => {
        throw new ApiError("forbidden", "The required application assignment is missing.");
      }),
    } as Partial<DocumentRequestService>);
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "POST",
      url: `/v1/document-requests/${requestId}/refresh`,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden" } });
    await app.close();
  });

  it("cancels a request through the trusted service", async () => {
    const service = createService();
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "POST",
      url: `/v1/document-requests/${requestId}/cancel`,
      payload: {},
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "cancelled" });
    expect(service.cancelDocumentRequest).toHaveBeenCalledWith(operator, requestId);
    await app.close();
  });

  it("exposes the customer-safe request view", async () => {
    const service = createService({
      getDocumentRequest: vi.fn(async () => ({
        requestId,
        status: "open",
        items: [
          {
            id: "item-1",
            requirementItemId: "req-1",
            label: "Passport",
            status: "pending",
          },
        ],
      })),
    } as unknown as Partial<DocumentRequestService>);
    const customer: Principal = { type: "customer", userId: "user-1", tenantId, customerId };
    const app = buildTestApp(service, async () => customer);
    const response = await app.inject({
      method: "GET",
      url: `/v1/document-requests/${requestId}`,
    });

    expect(response.statusCode).toBe(200);
    expect(service.getDocumentRequest).toHaveBeenCalledWith(customer, requestId);
    await app.close();
  });

  it("validates the request id format before calling the service", async () => {
    const service = createService();
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "GET",
      url: "/v1/document-requests/not-a-uuid",
    });

    expect(response.statusCode).toBe(400);
    expect(service.getDocumentRequest).not.toHaveBeenCalled();
    await app.close();
  });

  it("creates a schema-validated requirement set for an application", async () => {
    const createRequirementSet = vi.fn(async () => ({
      requirementSet: { requirementSetId: "set-1", status: "validated", items: [] },
    }));
    const service = createService({
      createRequirementSet,
    } as unknown as Partial<DocumentRequestService>);
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "POST",
      url: `/v1/applications/${applicationId}/requirement-sets`,
      payload: {
        version: 1,
        status: "validated",
        integrationRevision: "example-v1",
        items: [{ kind: "document", key: "passport", label: "Passport" }],
      },
    });

    expect(response.statusCode).toBe(201);
    expect(createRequirementSet).toHaveBeenCalledWith(operator, applicationId, {
      version: 1,
      status: "validated",
      integrationRevision: "example-v1",
      items: [{ kind: "document", key: "passport", label: "Passport" }],
    });
    await app.close();
  });

  it("creates a gap report through the validated service", async () => {
    const createGapReport = vi.fn(async () => ({
      report: { gapReportId: gapReportId, status: "requires_customer_action" },
    }));
    const service = createService({
      createGapReport,
    } as unknown as Partial<DocumentRequestService>);
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "POST",
      url: `/v1/applications/${applicationId}/gap-reports`,
    });

    expect(response.statusCode).toBe(201);
    expect(createGapReport).toHaveBeenCalledWith(operator, applicationId);
    await app.close();
  });

  it("rejects invalid requirement set payloads before the service", async () => {
    const service = createService({
      createRequirementSet: vi.fn(),
    } as unknown as Partial<DocumentRequestService>);
    const app = buildTestApp(service, async () => operator);
    const response = await app.inject({
      method: "POST",
      url: `/v1/applications/${applicationId}/requirement-sets`,
      payload: { version: 0, status: "unknown", items: [] },
    });

    expect(response.statusCode).toBe(400);
    expect(service.createRequirementSet).not.toHaveBeenCalled();
    await app.close();
  });
});
