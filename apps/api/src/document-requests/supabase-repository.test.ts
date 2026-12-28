import { describe, expect, it, vi } from "vitest";
import { asRequirementId } from "@formpilot/shared/domain-ids";
import { buildGapReport, validateRequirementSet } from "@formpilot/shared/requirements";
import { SupabaseDocumentRequestRepository } from "./supabase-repository.js";

type CapturedCall = {
  url: URL;
  method: string;
  headers: Headers;
  body: unknown;
};

type MockReply = { status?: number; body?: unknown };

function createRepository(handler: (call: CapturedCall) => MockReply) {
  const calls: CapturedCall[] = [];
  const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const call = { url, method: init?.method ?? "GET", headers, body };
    calls.push(call);
    const reply = handler(call);
    const status = reply.status ?? 200;
    const payload =
      status === 204 || reply.body === undefined
        ? null
        : typeof reply.body === "string"
          ? reply.body
          : JSON.stringify(reply.body);

    return new Response(payload, {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });

  const repository = new SupabaseDocumentRequestRepository({
    url: "http://127.0.0.1:54321",
    serviceRoleKey: "test-service-role-key-1234567890",
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });

  return { repository, calls };
}

const ids = {
  tenant: "44444444-4444-4444-8444-444444444444",
  customer: "11111111-1111-4111-8111-111111111111",
  application: "33333333-3333-4333-8333-333333333333",
  requirementSet: "66666666-6666-4666-8666-666666666666",
  requirementDoc: "ffff2222-2222-4222-8222-222222222222",
  requirementField: "ffff3333-3333-4333-8333-333333333333",
  gapReport: "88888888-8888-4888-8888-888888888888",
  request: "55555555-5555-4555-8555-555555555555",
  version: "33333333-3333-4333-8333-333333333333",
  authUser: "aaaa7777-7777-4777-8777-777777777771",
};

function requirementSetRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ids.requirementSet,
    application_id: ids.application,
    customer_id: ids.customer,
    version: 1,
    status: "validated",
    integration_revision: "example-v1",
    created_by: "staff:operator",
    created_at: "2026-12-15T10:00:00.000Z",
    supersedes_requirement_set_id: null,
    ...overrides,
  };
}

function requirementItemRows() {
  return [
    {
      id: ids.requirementField,
      kind: "field",
      key: "full_name",
      label: "Full name",
      mandatory: true,
      source_url: "https://example.edu/apply",
      source_locator: "#name",
      source_hash: "b".repeat(64),
      confidence: "0.900",
      origin: "explicit",
      discovered_at: "2026-12-15T10:00:00.000Z",
      document_category: null,
      accepted_mime_types: null,
      max_size_bytes: null,
      format_hint: null,
      allow_expired: false,
      condition: null,
      metadata: {},
      created_at: "2026-12-15T10:00:00.000Z",
    },
    {
      id: ids.requirementDoc,
      kind: "document",
      key: "passport",
      label: "Passport",
      mandatory: true,
      source_url: "https://example.edu/apply",
      source_locator: "#passport",
      source_hash: "a".repeat(64),
      confidence: "0.950",
      origin: "explicit",
      discovered_at: "2026-12-15T10:00:00.000Z",
      document_category: "passport",
      accepted_mime_types: ["application/pdf", "image/jpeg"],
      max_size_bytes: "52428800",
      format_hint: "Passport bio page",
      allow_expired: false,
      condition: null,
      metadata: { pdf_only: false },
      created_at: "2026-12-15T10:00:00.000Z",
    },
  ];
}

function validatedRequirementSet() {
  const set = validateRequirementSet({
    requirementSetId: ids.requirementSet,
    applicationId: ids.application,
    customerId: ids.customer,
    version: 1,
    status: "validated",
    integrationRevision: "example-v1",
    items: [
      {
        requirementId: ids.requirementDoc,
        kind: "document",
        key: "passport",
        label: "Passport",
        mandatory: true,
        sourceUrl: "https://example.edu/apply",
        sourceLocator: "#passport",
        sourceHash: "a".repeat(64),
        confidence: 0.95,
        origin: "explicit",
        discoveredAt: "2026-12-15T10:00:00.000Z",
        documentCategory: "passport",
        acceptedMimeTypes: ["application/pdf"],
        maxSizeBytes: 52_428_800,
        formatHint: "Passport bio page",
      },
    ],
    createdAt: "2026-12-15T10:00:00.000Z",
    createdBy: "staff:operator",
  });

  return set;
}

describe("SupabaseDocumentRequestRepository", () => {
  it("maps application context and verifies staff management through the trusted RPC", async () => {
    const { repository, calls } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/applications") {
        return {
          body: [
            {
              id: ids.application,
              customer_id: ids.customer,
              tenant_id: ids.tenant,
              title: "CSE Application",
              destination_name: "Example University",
            },
          ],
        };
      }

      if (call.url.pathname === "/rest/v1/rpc/document_request_staff_can_manage") {
        return { body: true };
      }

      throw new Error(`Unexpected call ${call.method} ${call.url.pathname}`);
    });

    const application = await repository.findApplication(ids.application);
    expect(application).toEqual({
      applicationId: ids.application,
      customerId: ids.customer,
      tenantId: ids.tenant,
      title: "CSE Application",
      destinationName: "Example University",
    });

    const allowed = await repository.canStaffManageApplication({
      applicationId: ids.application,
      authUserId: ids.authUser,
      tenantId: ids.tenant,
    });
    expect(allowed).toBe(true);
    expect(calls[1]?.body).toEqual({
      p_application_id: ids.application,
      p_auth_user_id: ids.authUser,
      p_organization_id: ids.tenant,
    });
  });

  it("rejects a non-boolean staff management response", async () => {
    const { repository } = createRepository(() => ({ body: { value: "yes" } }));

    await expect(
      repository.canStaffManageApplication({
        applicationId: ids.application,
        authUserId: ids.authUser,
        tenantId: ids.tenant,
      }),
    ).rejects.toThrow(/invalid response/i);
  });

  it("loads profile fields from only the latest profile version", async () => {
    const { repository, calls } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/customer_profile_versions") {
        return { body: [{ id: "pv-latest" }] };
      }

      if (call.url.pathname === "/rest/v1/customer_profile_fields") {
        return {
          body: [
            {
              field_name: "full_name",
              field_value: "Ada Lovelace",
              source: "customer",
              status: "verified",
              verified_at: "2026-12-14T10:00:00.000Z",
              source_document_id: "99999999-9999-4999-8999-999999999999",
            },
          ],
        };
      }

      throw new Error(`Unexpected call ${call.url.pathname}`);
    });

    const fields = await repository.listProfileFields(ids.customer);
    expect(calls[0]?.url.searchParams.get("order")).toBe("version.desc");
    expect(fields).toEqual([
      {
        field: "full_name",
        value: "Ada Lovelace",
        source: "customer",
        status: "verified",
        verifiedAt: "2026-12-14T10:00:00.000Z",
        sourceDocumentId: "99999999-9999-4999-8999-999999999999",
      },
    ]);
  });

  it("maps vault documents with scan status and skips malformed rows", async () => {
    const documentOne = "d1111111-1111-4111-8111-111111111111";
    const documentTwo = "d2222222-2222-4222-8222-222222222222";
    const documentThree = "d3333333-3333-4333-8333-333333333333";
    const versionOne = "a1111111-1111-4111-8111-111111111111";
    const versionTwo = "a2222222-2222-4222-8222-222222222222";
    const versionThree = "a3333333-3333-4333-8333-333333333333";
    const { repository } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/customer_documents") {
        return {
          body: [
            {
              id: documentOne,
              customer_id: ids.customer,
              category: "passport",
              scope: "vault",
              reusable: true,
              status: "active",
              current_version_id: versionOne,
              expires_at: null,
              created_at: "2026-12-15T10:00:00.000Z",
              updated_at: "2026-12-15T10:00:00.000Z",
            },
            {
              id: documentTwo,
              customer_id: ids.customer,
              category: "id_card",
              scope: "vault",
              reusable: true,
              status: "expired",
              current_version_id: versionTwo,
              expires_at: "2026-12-16T10:00:00.000Z",
              created_at: "2026-12-15T10:00:00.000Z",
              updated_at: "2026-12-15T10:00:00.000Z",
            },
            {
              id: documentThree,
              customer_id: ids.customer,
              category: "not-a-category",
              scope: "vault",
              reusable: true,
              status: "active",
              current_version_id: versionThree,
              expires_at: null,
              created_at: "2026-12-15T10:00:00.000Z",
              updated_at: "2026-12-15T10:00:00.000Z",
            },
          ],
        };
      }

      if (call.url.pathname === "/rest/v1/customer_document_versions") {
        return {
          body: [
            { id: versionOne, scan_status: "clean" },
            { id: versionTwo, scan_status: "pending" },
          ],
        };
      }

      throw new Error(`Unexpected call ${call.url.pathname}`);
    });

    const candidates = await repository.listVaultCandidates(ids.customer);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      scanStatus: "clean",
      document: { documentId: documentOne, category: "passport", status: "active" },
    });
    expect(candidates[1]).toMatchObject({
      scanStatus: "pending",
      document: {
        documentId: documentTwo,
        category: "id_card",
        status: "expired",
        expiresAt: "2026-12-16T10:00:00.000Z",
      },
    });
  });

  it("loads and validates the latest requirement set", async () => {
    const { repository, calls } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/requirement_sets") {
        return { body: [requirementSetRow()] };
      }

      if (call.url.pathname === "/rest/v1/requirement_items") {
        return { body: requirementItemRows() };
      }

      throw new Error(`Unexpected call ${call.url.pathname}`);
    });

    const set = await repository.getLatestRequirementSet(ids.application);
    expect(calls[0]?.url.searchParams.get("order")).toBe("version.desc");
    expect(set?.requirementSetId).toBe(ids.requirementSet);
    expect(set?.items).toHaveLength(2);
    expect(set?.items[1]).toMatchObject({
      requirementId: ids.requirementDoc,
      kind: "document",
      documentCategory: "passport",
      maxSizeBytes: 52_428_800,
      metadata: { pdf_only: false },
    });
  });

  it("rejects a stored validated set that contains inferred items", async () => {
    const inferredRows = requirementItemRows();
    inferredRows[1] = { ...inferredRows[1]!, origin: "inferred" };
    const { repository } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/requirement_sets") {
        return { body: [requirementSetRow()] };
      }

      return { body: inferredRows };
    });

    await expect(repository.getLatestRequirementSet(ids.application)).rejects.toThrow(
      /inferred requirements cannot be marked validated/i,
    );
  });

  it("saves a requirement set and its items as separate PostgREST inserts", async () => {
    const { repository, calls } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/applications") {
        return {
          body: [
            {
              customer_id: ids.customer,
              tenant_id: ids.tenant,
              shop_id: "dddd2222-2222-4222-8222-222222222222",
            },
          ],
        };
      }

      if (call.url.pathname === "/rest/v1/requirement_sets") {
        expect(call.method).toBe("POST");
        return { status: 201 };
      }

      if (call.url.pathname === "/rest/v1/requirement_items") {
        expect(call.method).toBe("POST");
        return { status: 201 };
      }

      throw new Error(`Unexpected call ${call.url.pathname}`);
    });

    const set = validatedRequirementSet();
    await repository.saveRequirementSet(set);
    expect(calls).toHaveLength(3);
    expect(calls[1]?.headers.get("Prefer")).toBe("return=minimal");
    expect(calls[1]?.body).toMatchObject({
      id: ids.requirementSet,
      application_id: ids.application,
      customer_id: ids.customer,
      tenant_id: ids.tenant,
      shop_id: "dddd2222-2222-4222-8222-222222222222",
      version: 1,
      status: "validated",
    });
    expect(calls[1]?.body).not.toHaveProperty("requirement_items");
    expect(calls[2]?.headers.get("Prefer")).toBe("return=minimal");
    expect(calls[2]?.body).toEqual([
      expect.objectContaining({
        id: ids.requirementDoc,
        requirement_set_id: ids.requirementSet,
        kind: "document",
        key: "passport",
        document_category: "passport",
        max_size_bytes: 52_428_800,
      }),
    ]);
  });

  it("removes the requirement set parent if the item insert fails", async () => {
    const { repository, calls } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/applications") {
        return {
          body: [{ customer_id: ids.customer, tenant_id: ids.tenant, shop_id: null }],
        };
      }
      if (call.url.pathname === "/rest/v1/requirement_sets" && call.method === "POST") {
        return { status: 201 };
      }
      if (call.url.pathname === "/rest/v1/requirement_items") {
        throw new Error("child insert failed");
      }
      if (call.url.pathname === "/rest/v1/requirement_sets" && call.method === "DELETE") {
        return { status: 204 };
      }
      throw new Error(`Unexpected call ${call.method} ${call.url.pathname}`);
    });

    await expect(repository.saveRequirementSet(validatedRequirementSet())).rejects.toThrow(
      /child insert failed/,
    );
    expect(calls.at(-1)?.method).toBe("DELETE");
    expect(calls.at(-1)?.url.pathname).toBe("/rest/v1/requirement_sets");
  });

  it("refuses to save a requirement set when the application customer mismatches", async () => {
    const { repository, calls } = createRepository(() => ({
      body: [{ customer_id: "other", tenant_id: ids.tenant, shop_id: null }],
    }));

    await expect(repository.saveRequirementSet(validatedRequirementSet())).rejects.toThrow(
      /application context is invalid/i,
    );
    expect(calls).toHaveLength(1);
  });

  it("saves a gap report and its items as separate PostgREST inserts", async () => {
    const { repository, calls } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/gap_reports") {
        return { status: 201 };
      }
      if (call.url.pathname === "/rest/v1/gap_report_items") {
        return { status: 201 };
      }
      throw new Error(`Unexpected call ${call.url.pathname}`);
    });

    const report = buildGapReport(
      {
        requirementSet: validatedRequirementSet(),
        profileFields: [],
        documents: [],
        now: new Date("2026-12-15T10:00:00.000Z"),
      },
      { now: new Date("2026-12-15T10:00:00.000Z") },
    );

    await repository.saveGapReport(report);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.body).toMatchObject({
      id: report.gapReportId,
      requirement_set_id: ids.requirementSet,
      application_id: ids.application,
      customer_id: ids.customer,
      status: "requires_customer_action",
      summary: { total: 1, actionRequired: 1 },
    });
    expect(calls[0]?.body).not.toHaveProperty("gap_report_items");
    expect(calls[1]?.body).toEqual([
      expect.objectContaining({
        gap_report_id: report.gapReportId,
        requirement_item_id: ids.requirementDoc,
        status: "missing_document",
      }),
    ]);
  });

  it("creates a document request and its items as separate PostgREST inserts", async () => {
    const { repository, calls } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/document_requests") {
        return { status: 201 };
      }
      if (call.url.pathname === "/rest/v1/document_request_items") {
        return { status: 201 };
      }
      throw new Error(`Unexpected call ${call.url.pathname}`);
    });

    const request = await repository.createDocumentRequest({
      tenantId: ids.tenant,
      customerId: ids.customer,
      applicationId: ids.application,
      requirementSetId: ids.requirementSet,
      gapReportId: ids.gapReport,
      expiresAt: "2026-12-22T10:00:00.000Z",
      items: [
        {
          requirementItemId: asRequirementId(ids.requirementDoc),
          kind: "document",
          key: "passport",
          label: "Passport",
          status: "pending",
          documentCategory: "passport",
          acceptedMimeTypes: ["application/pdf"],
          maxSizeBytes: 52_428_800,
          formatHint: "Passport bio page",
        },
      ],
    });

    expect(request.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(request.items[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.headers.get("Prefer")).toBe("return=minimal");
    expect(calls[0]?.body).toMatchObject({
      id: request.requestId,
      tenant_id: ids.tenant,
      customer_id: ids.customer,
      application_id: ids.application,
      gap_report_id: ids.gapReport,
      status: "open",
      expires_at: "2026-12-22T10:00:00.000Z",
    });
    expect(calls[0]?.body).not.toHaveProperty("document_request_items");
    expect(calls[1]?.headers.get("Prefer")).toBe("return=minimal");
    expect(calls[1]?.body).toEqual([
      expect.objectContaining({
        id: request.items[0]?.id,
        request_id: request.requestId,
        requirement_item_id: ids.requirementDoc,
        status: "pending",
        document_category: "passport",
      }),
    ]);
  });

  it("loads a document request with requirement details sorted deterministically", async () => {
    const { repository } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/document_requests") {
        return {
          body: [
            {
              id: ids.request,
              tenant_id: ids.tenant,
              customer_id: ids.customer,
              application_id: ids.application,
              requirement_set_id: ids.requirementSet,
              gap_report_id: ids.gapReport,
              status: "scan_pending",
              expires_at: "2026-12-22T10:00:00.000Z",
              created_at: "2026-12-15T10:00:00.000Z",
            },
          ],
        };
      }

      if (call.url.pathname === "/rest/v1/document_request_items") {
        return {
          body: [
            {
              id: "item-doc",
              requirement_item_id: ids.requirementDoc,
              status: "scan_pending",
              resolved_document_version_id: ids.version,
            },
            {
              id: "item-field",
              requirement_item_id: ids.requirementField,
              status: "pending",
              resolved_document_version_id: null,
            },
          ],
        };
      }

      if (call.url.pathname === "/rest/v1/requirement_items") {
        return {
          body: [
            {
              id: ids.requirementField,
              kind: "field",
              key: "full_name",
              label: "Full name",
              document_category: null,
              accepted_mime_types: null,
              max_size_bytes: null,
              format_hint: null,
              created_at: "2026-12-15T10:00:00.000Z",
            },
            {
              id: ids.requirementDoc,
              kind: "document",
              key: "passport",
              label: "Passport",
              document_category: "passport",
              accepted_mime_types: ["application/pdf"],
              max_size_bytes: "52428800",
              format_hint: "Passport bio page",
              created_at: "2026-12-15T10:00:00.000Z",
            },
          ],
        };
      }

      throw new Error(`Unexpected call ${call.url.pathname}`);
    });

    const request = await repository.findDocumentRequest(ids.request);
    expect(request?.status).toBe("scan_pending");
    expect(request?.items.map((item) => item.requirementItemId)).toEqual([
      ids.requirementField,
      ids.requirementDoc,
    ]);
    expect(request?.items[0]).toMatchObject({
      id: "item-field",
      kind: "field",
      status: "pending",
    });
    expect(request?.items[0]?.resolvedDocumentVersionId).toBeUndefined();
    expect(request?.items[1]).toMatchObject({
      id: "item-doc",
      kind: "document",
      documentCategory: "passport",
      maxSizeBytes: 52_428_800,
      resolvedDocumentVersionId: ids.version,
    });
  });

  it("stores only the token hash and metadata", async () => {
    const { repository, calls } = createRepository(() => ({ status: 201 }));

    await repository.saveUploadToken({
      tokenId: "77777777-7777-4777-8777-777777777777",
      tokenHash: "a".repeat(64),
      requestId: ids.request,
      customerId: ids.customer,
      createdAt: "2026-12-15T10:00:00.000Z",
      expiresAt: "2026-12-15T10:10:00.000Z",
      maxUses: 2,
    });

    expect(calls[0]?.body).toEqual({
      id: "77777777-7777-4777-8777-777777777777",
      token_hash: "a".repeat(64),
      request_id: ids.request,
      customer_id: ids.customer,
      created_at: "2026-12-15T10:00:00.000Z",
      expires_at: "2026-12-15T10:10:00.000Z",
      max_uses: 2,
    });
  });

  it("maps token redemption success and failure reasons", async () => {
    const { repository, calls } = createRepository((call) => {
      const body = call.body as { p_token_hash: string; p_auth_user_id: string };

      if (body.p_token_hash === "x".repeat(64)) {
        return {
          body: {
            ok: true,
            request_id: ids.request,
            customer_id: ids.customer,
            status: "open",
            expires_at: "2026-12-22T10:00:00.000Z",
            application_title: "CSE Application",
            application_destination: "Example University",
            items: [
              {
                id: "item-doc",
                requirement_item_id: ids.requirementDoc,
                kind: "document",
                key: "passport",
                label: "Passport",
                status: "pending",
                document_category: "passport",
                accepted_mime_types: ["application/pdf"],
                max_size_bytes: "52428800",
                format_hint: "Passport bio page",
              },
            ],
          },
        };
      }

      return { body: { ok: false, reason: "exhausted" } };
    });

    const success = await repository.redeemUploadToken("x".repeat(64), ids.authUser);
    expect(success).toEqual({
      ok: true,
      customerId: ids.customer,
      request: {
        requestId: ids.request,
        status: "open",
        expiresAt: "2026-12-22T10:00:00.000Z",
        applicationTitle: "CSE Application",
        applicationDestination: "Example University",
        items: [
          {
            requirementItemId: ids.requirementDoc,
            kind: "document",
            key: "passport",
            label: "Passport",
            status: "pending",
            documentCategory: "passport",
            acceptedMimeTypes: ["application/pdf"],
            maxSizeBytes: 52_428_800,
            formatHint: "Passport bio page",
          },
        ],
      },
    });
    expect(calls[0]?.url.pathname).toBe("/rest/v1/rpc/document_upload_token_redeem");

    const failed = await repository.redeemUploadToken("y".repeat(64), ids.authUser);
    expect(failed).toEqual({ ok: false, reason: "exhausted" });
  });

  it("registers an upload and refreshes/cancels through trusted RPCs", async () => {
    const { repository, calls } = createRepository((call) => {
      if (call.url.pathname === "/rest/v1/rpc/document_request_register_upload") {
        return { body: { request_id: ids.request, status: "scan_pending" } };
      }
      if (call.url.pathname === "/rest/v1/rpc/document_request_refresh") {
        return {
          body: {
            request_id: ids.request,
            status: "ready",
            ready_items: 1,
            total_items: 1,
            resume: true,
          },
        };
      }
      if (call.url.pathname === "/rest/v1/rpc/document_request_cancel") {
        return {
          body: {
            request_id: ids.request,
            status: "cancelled",
            ready_items: 0,
            total_items: 1,
            resume: false,
          },
        };
      }
      throw new Error(`Unexpected call ${call.url.pathname}`);
    });

    await repository.registerUpload(ids.request, ids.requirementDoc, ids.version);
    expect(calls[0]?.body).toEqual({
      p_request_id: ids.request,
      p_requirement_item_id: ids.requirementDoc,
      p_document_version_id: ids.version,
    });

    const refreshed = await repository.refreshDocumentRequest(ids.request);
    expect(refreshed).toEqual({
      requestId: ids.request,
      status: "ready",
      readyItems: 1,
      totalItems: 1,
      resume: true,
    });

    const cancelled = await repository.cancelDocumentRequest(ids.request);
    expect(cancelled).toEqual({
      requestId: ids.request,
      status: "cancelled",
      readyItems: 0,
      totalItems: 1,
      resume: false,
    });
  });

  it("defaults missing counts for closed requests", async () => {
    const { repository } = createRepository(() => ({
      body: { request_id: ids.request, status: "expired", resume: false },
    }));

    await expect(repository.refreshDocumentRequest(ids.request)).resolves.toEqual({
      requestId: ids.request,
      status: "expired",
      readyItems: 0,
      totalItems: 0,
      resume: false,
    });
  });
});
