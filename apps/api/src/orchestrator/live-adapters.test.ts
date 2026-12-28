import { describe, expect, it } from "vitest";
import type { DocumentRequestRepository } from "../document-requests/service.js";
import type { IntegrationSpec } from "@formpilot/shared/integrations";
import { createLiveOrchestratorAdapters } from "./live-adapters.js";
import { OrchestratorStageError } from "./types.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";
const integrationId = "55555555-5555-4555-8555-555555555555";
const revisionId = "66666666-6666-4666-8666-666666666666";
const requirementSetId = "77777777-7777-4777-8777-777777777777";
const documentVersionId = "99999999-9999-4999-8999-999999999999";
const approvalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const approvalActorId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const attemptId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const snapshotId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const snapshotHash = "d".repeat(64);
const serviceKey = "synthetic-service-role-key-123456";

const spec: IntegrationSpec = {
  canonicalDomain: "apply.example.edu",
  canonicalUrl: "https://apply.example.edu/admissions",
  displayName: "Example University Admissions",
  institutionName: "Example University",
  programName: "Computer Science",
  urlPatterns: ["https://apply.example.edu/admissions/*"],
  fieldMap: [
    {
      externalKey: "full_name",
      label: "Full name",
      semanticKey: "full_name",
      source: "profile",
      required: true,
      inputType: "name",
    },
    {
      externalKey: "email",
      label: "Email address",
      semanticKey: "email",
      source: "profile",
      required: true,
      inputType: "email",
    },
  ],
  requirementRefs: ["document|passport|passport_copy|Passport copy"],
  authMethod: "account_login",
  blockers: [],
  successSignal: {
    selector: "[data-success]",
    textPattern: "submitted",
    receiptFormat: "reference",
  },
  selectors: [{ name: "submit", selector: "button[type=submit]", required: true, kind: "submit" }],
  testTargetUrl: "https://apply.example.edu/admissions",
  riskTier: "standard",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type Call = { method: string; url: string; body?: unknown };

function createFetch(
  handler: (call: Call) => Response | undefined | Promise<Response | undefined>,
) {
  const calls: Call[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const call = { method, url, body };
    calls.push(call);
    const response = await handler(call);
    if (response === undefined) {
      throw new Error(`Unexpected request ${method} ${url}`);
    }
    return response;
  };
  return { fetchImpl: fetchImpl as typeof fetch, calls };
}

function integrationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: integrationId,
    canonical_domain: spec.canonicalDomain,
    canonical_url: spec.canonicalUrl,
    display_name: spec.displayName,
    institution_name: spec.institutionName,
    program_name: spec.programName,
    status: "approved",
    tos_status: "approved",
    risk_tier: "standard",
    current_revision_id: revisionId,
    ...overrides,
  };
}

function revisionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: revisionId,
    integration_id: integrationId,
    version: 1,
    status: "approved",
    spec_json: spec,
    spec_hash: "a".repeat(64),
    ...overrides,
  };
}

function createRepository(
  overrides: Partial<DocumentRequestRepository> = {},
): DocumentRequestRepository {
  const base: Partial<DocumentRequestRepository> = {
    async getLatestRequirementSet() {
      return undefined;
    },
    async saveRequirementSet() {},
    async findRequirementSet() {
      return undefined;
    },
    async listProfileFields() {
      return [];
    },
    async listVaultCandidates() {
      return [];
    },
    async saveGapReport() {},
    async findGapReport() {
      return undefined;
    },
    async createDocumentRequest() {
      throw new Error("not implemented");
    },
  };
  return { ...base, ...overrides } as DocumentRequestRepository;
}

describe("createLiveOrchestratorAdapters", () => {
  it("authorizes staff/customer access through the trusted Supabase RPC", async () => {
    const { fetchImpl, calls } = createFetch((call) => {
      if (call.url.endsWith("/rest/v1/rpc/automation_staff_can_manage_customer")) {
        return jsonResponse(true);
      }
      if (call.url.includes("/rest/v1/shop_access_grants?")) {
        return jsonResponse([{ customer_id: customerId }]);
      }
      if (call.url.includes("/rest/v1/customer_profile_fields?")) {
        return jsonResponse([
          { customer_id: customerId, field_name: "full_name", field_value: "Karim Rahman" },
        ]);
      }
      return undefined;
    });
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: "https://project.supabase.test", serviceRoleKey: serviceKey, fetchImpl },
      documentRequestsRepository: createRepository(),
    });

    await expect(
      adapters.authorizeCustomer({
        tenantId,
        staffUserId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        role: "operator",
        customerId,
      }),
    ).resolves.toBe(true);
    await expect(
      adapters.customerResolver!.resolveByName({ tenantId, name: "karim rahman" }),
    ).resolves.toEqual([{ customerId, displayName: "Karim Rahman" }]);

    const rpcCall = calls.find((call) => call.url.includes("automation_staff_can_manage_customer"));
    expect(rpcCall?.body).toMatchObject({
      p_organization_id: tenantId,
      p_customer_id: customerId,
    });
  });

  it("resolves an approved integration by URL and fails closed when the execution gate denies", async () => {
    const denied = createFetch((call) => {
      if (call.url.includes("/rest/v1/site_integrations?")) {
        return jsonResponse([integrationRow()]);
      }
      if (call.url.includes("/rest/v1/site_integration_revisions?")) {
        return jsonResponse([revisionRow()]);
      }
      if (call.url.endsWith("/rpc/site_integration_authorize_execution")) {
        return jsonResponse({
          allowed: false,
          reason: "kill_switch_active",
          revision_id: revisionId,
        });
      }
      return undefined;
    });
    const deniedAdapters = createLiveOrchestratorAdapters({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: serviceKey,
        fetchImpl: denied.fetchImpl,
      },
      documentRequestsRepository: createRepository(),
    });

    await expect(
      deniedAdapters.discovery.discover({
        tenantId,
        customerId,
        applicationId,
        plan: {
          instructionText: "Apply",
          siteUrl: "https://apply.example.edu/admissions",
          clarificationQuestions: [],
          readyForPlanning: true,
        },
      }),
    ).rejects.toMatchObject({ code: "integration_kill_switch_active" });

    const allowed = createFetch((call) => {
      if (call.url.includes("/rest/v1/site_integrations?")) {
        return jsonResponse([integrationRow()]);
      }
      if (call.url.includes("/rest/v1/site_integration_revisions?")) {
        return jsonResponse([revisionRow()]);
      }
      if (call.url.endsWith("/rpc/site_integration_authorize_execution")) {
        return jsonResponse({ allowed: true, reason: "allowed", revision_id: revisionId });
      }
      if (call.url.endsWith("/rpc/website_registry_record_usage")) {
        return jsonResponse(true);
      }
      return undefined;
    });
    const allowedAdapters = createLiveOrchestratorAdapters({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: serviceKey,
        fetchImpl: allowed.fetchImpl,
      },
      documentRequestsRepository: createRepository(),
    });

    await expect(
      allowedAdapters.discovery.discover({
        tenantId,
        customerId,
        applicationId,
        plan: {
          instructionText: "Apply",
          siteUrl: "https://apply.example.edu/admissions",
          clarificationQuestions: [],
          readyForPlanning: true,
        },
      }),
    ).resolves.toEqual({ integrationId, integrationRevisionId: revisionId });
    const usageCall = allowed.calls.find((call) =>
      call.url.endsWith("/rpc/website_registry_record_usage"),
    );
    expect(usageCall?.body).toMatchObject({
      p_hostname: spec.canonicalDomain,
      p_purpose: "site_discovery",
      p_tenant_id: tenantId,
    });

    const notAllowlisted = createFetch((call) => {
      if (call.url.includes("/rest/v1/site_integrations?")) {
        return jsonResponse([integrationRow()]);
      }
      if (call.url.includes("/rest/v1/site_integration_revisions?")) {
        return jsonResponse([revisionRow()]);
      }
      if (call.url.endsWith("/rpc/site_integration_authorize_execution")) {
        return jsonResponse({ allowed: true, reason: "allowed", revision_id: revisionId });
      }
      if (call.url.endsWith("/rpc/website_registry_record_usage")) {
        return jsonResponse(false);
      }
      return undefined;
    });
    const notAllowlistedAdapters = createLiveOrchestratorAdapters({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: serviceKey,
        fetchImpl: notAllowlisted.fetchImpl,
      },
      documentRequestsRepository: createRepository(),
    });

    await expect(
      notAllowlistedAdapters.discovery.discover({
        tenantId,
        customerId,
        applicationId,
        plan: {
          instructionText: "Apply",
          siteUrl: "https://apply.example.edu/admissions",
          clarificationQuestions: [],
          readyForPlanning: true,
        },
      }),
    ).rejects.toMatchObject({ code: "website_not_allowlisted" });
  });

  it("creates a validated requirement set from the approved integration spec", async () => {
    let saved: unknown;
    const repository = createRepository({
      async saveRequirementSet(set) {
        saved = set;
      },
    });
    const { fetchImpl } = createFetch((call) => {
      if (call.url.includes("/rest/v1/applications?")) {
        return jsonResponse([
          {
            id: applicationId,
            customer_id: customerId,
            tenant_id: tenantId,
            title: "Application",
            destination_name: "Example University",
            status: "draft",
          },
        ]);
      }
      if (call.url.includes("/rest/v1/site_integration_revisions?")) {
        return jsonResponse([revisionRow()]);
      }
      return undefined;
    });
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: "https://project.supabase.test", serviceRoleKey: serviceKey, fetchImpl },
      documentRequestsRepository: repository,
      now: () => new Date("2026-12-20T10:00:00.000Z"),
    });

    const result = await adapters.requirements.createRequirementSet({
      tenantId,
      customerId,
      applicationId,
      integrationId,
      integrationRevisionId: revisionId,
      plan: {
        instructionText: "Apply",
        clarificationQuestions: [],
        readyForPlanning: true,
      },
    });

    expect(result.requirementSetId).toBeTypeOf("string");
    expect(saved).toMatchObject({
      applicationId,
      customerId,
      version: 1,
      status: "validated",
      integrationRevision: revisionId,
      createdBy: "system:orchestrator",
    });
    expect((saved as { items: Array<{ kind: string; key: string }> }).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "field", key: "full_name" }),
        expect.objectContaining({ kind: "field", key: "email" }),
        expect.objectContaining({ kind: "document", key: "passport_copy" }),
      ]),
    );
  });

  it("extracts model OCR data from clean authorized documents and maps profile fields", async () => {
    const requirementSet = {
      requirementSetId,
      applicationId,
      customerId,
      version: 1,
      status: "validated",
      integrationRevision: revisionId,
      createdBy: "system:orchestrator",
      createdAt: "2026-12-20T10:00:00.000Z",
      items: [
        {
          requirementId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          kind: "field",
          key: "full_name",
          label: "Full name",
          mandatory: true,
          sourceUrl: spec.canonicalUrl,
          sourceLocator: "integration-spec",
          sourceHash: "a".repeat(64),
          confidence: 1,
          origin: "explicit",
          discoveredAt: "2026-12-20T10:00:00.000Z",
        },
        {
          requirementId: "abababab-abab-4bab-8bab-abababababab",
          kind: "field",
          key: "email",
          label: "Email address",
          mandatory: true,
          sourceUrl: spec.canonicalUrl,
          sourceLocator: "integration-spec",
          sourceHash: "a".repeat(64),
          confidence: 1,
          origin: "explicit",
          discoveredAt: "2026-12-20T10:00:00.000Z",
        },
        {
          requirementId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
          kind: "document",
          key: "passport_copy",
          label: "Passport copy",
          mandatory: true,
          sourceUrl: spec.canonicalUrl,
          sourceLocator: "integration-spec",
          sourceHash: "a".repeat(64),
          confidence: 1,
          origin: "explicit",
          discoveredAt: "2026-12-20T10:00:00.000Z",
          documentCategory: "passport",
          acceptedMimeTypes: ["application/pdf"],
          maxSizeBytes: 1024,
        },
      ],
    };
    const repository = createRepository({
      async findRequirementSet() {
        return requirementSet as never;
      },
      async listProfileFields() {
        return [
          {
            field: "email",
            value: "karim@example.test",
            source: "customer",
            status: "verified",
          },
        ] as never;
      },
    });
    const enqueuedJobId = "abababab-abab-4bab-8bab-abababababab";
    const calls: Array<Record<string, unknown>> = [];
    const signals: Array<Record<string, unknown>> = [];
    const { fetchImpl } = createFetch((call) => {
      if (call.url.endsWith("/rest/v1/rpc/ai_worker_job_enqueue")) {
        calls.push({ method: "enqueueAiJob", input: call.body });
        return jsonResponse({ id: enqueuedJobId, status: "queued", created: true });
      }
      if (call.url.includes("/rest/v1/applications?")) {
        return jsonResponse([
          {
            id: applicationId,
            customer_id: customerId,
            tenant_id: tenantId,
            title: "Application",
            destination_name: "Example University",
            status: "in_preparation",
          },
        ]);
      }
      if (call.url.includes("/rest/v1/automation_jobs?")) {
        return jsonResponse([{ integration_id: integrationId }]);
      }
      if (call.url.includes("/rest/v1/site_integration_revisions?")) {
        return jsonResponse([revisionRow()]);
      }
      if (call.url.includes("/rest/v1/customer_documents?")) {
        return jsonResponse([
          {
            id: "12121212-1212-4212-8212-121212121212",
            category: "passport",
            status: "active",
            current_version_id: documentVersionId,
          },
        ]);
      }
      if (call.url.includes("/rest/v1/customer_document_versions?")) {
        return jsonResponse([{ id: documentVersionId }]);
      }
      return undefined;
    });
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: "https://project.supabase.test", serviceRoleKey: serviceKey, fetchImpl },
      documentRequestsRepository: repository,
      signalPublisher: {
        async publish(signal) {
          signals.push(signal as unknown as Record<string, unknown>);
        },
      },
    });

    const result = await adapters.aiFill.prepare({
      tenantId,
      customerId,
      applicationId,
      jobId,
      requirementSetId,
      attempt: 1,
    });

    expect(result).toEqual({
      fields: [],
      needsInput: [],
      pending: { jobId: enqueuedJobId },
    });
    expect(calls[0]).toMatchObject({
      method: "enqueueAiJob",
      input: expect.objectContaining({
        p_tenant_id: tenantId,
        p_customer_id: customerId,
        p_application_id: applicationId,
        p_automation_job_id: jobId,
        p_job_type: "ai_extract",
        p_idempotency_key: `ai-fill:${jobId}:${requirementSetId}:1`,
        p_input_refs: expect.objectContaining({
          documentVersionIds: [documentVersionId],
          requirementSetId,
          targetFields: [
            expect.objectContaining({ fieldKey: "full_name", type: "name" }),
            expect.objectContaining({ fieldKey: "email", type: "email" }),
          ],
          profileSourceValues: [expect.objectContaining({ sourceKey: "profile_email" })],
        }),
      }),
    });
    expect(signals).toEqual([
      expect.objectContaining({
        kind: "ai_job_enqueued",
        jobId: enqueuedJobId,
        tenantId,
        jobType: "ai_extract",
      }),
    ]);
  });

  it("creates an immutable snapshot and obtains the canonical hash from the database", async () => {
    const requirementSet = {
      requirementSetId,
      applicationId,
      customerId,
      version: 1,
      status: "validated",
      integrationRevision: revisionId,
      createdBy: "system:orchestrator",
      createdAt: "2026-12-20T10:00:00.000Z",
      items: [
        {
          requirementId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          kind: "field",
          key: "full_name",
          label: "Full name",
          mandatory: true,
          sourceUrl: spec.canonicalUrl,
          sourceLocator: "integration-spec",
          sourceHash: "a".repeat(64),
          confidence: 1,
          origin: "explicit",
          discoveredAt: "2026-12-20T10:00:00.000Z",
        },
      ],
    };
    const repository = createRepository({
      async findRequirementSet() {
        return requirementSet as never;
      },
    });
    const { fetchImpl, calls } = createFetch((call) => {
      if (call.url.includes("/rest/v1/applications?")) {
        return jsonResponse([
          {
            id: applicationId,
            customer_id: customerId,
            tenant_id: tenantId,
            title: "Application",
            destination_name: "Example University",
            status: "in_preparation",
          },
        ]);
      }
      if (call.url.includes("/rest/v1/site_integration_revisions?")) {
        return jsonResponse([revisionRow()]);
      }
      if (call.url.includes("/rest/v1/application_fields?")) {
        return jsonResponse([
          {
            field_key: "full_name",
            field_value: "Synthetic Student",
            source: "ai",
            verification_status: "unverified",
          },
        ]);
      }
      if (call.url.includes("/rest/v1/application_snapshots?") && call.method === "GET") {
        return jsonResponse([{ snapshot_number: 1 }]);
      }
      if (call.url.includes("/rest/v1/gap_reports?")) {
        return jsonResponse([]);
      }
      if (call.url.endsWith("/rest/v1/application_snapshots") && call.method === "POST") {
        return new Response(null, { status: 201 });
      }
      if (call.url.endsWith("/rpc/application_snapshot_canonical_hash")) {
        return jsonResponse(snapshotHash);
      }
      if (call.url.includes("/rest/v1/applications?id=eq.") && call.method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      if (call.url.endsWith("/rest/v1/application_status_history")) {
        return new Response(null, { status: 201 });
      }
      return undefined;
    });
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: "https://project.supabase.test", serviceRoleKey: serviceKey, fetchImpl },
      documentRequestsRepository: repository,
      now: () => new Date("2026-12-20T10:00:00.000Z"),
    });

    const result = await adapters.snapshot.createSnapshot({
      tenantId,
      customerId,
      applicationId,
      integrationId,
      integrationRevisionId: revisionId,
      requirementSetId,
    });

    expect(result).toEqual({
      snapshotId: expect.any(String),
      snapshotHash,
      requiresApproval: true,
    });
    const snapshotCall = calls.find(
      (call) => call.url.endsWith("/rest/v1/application_snapshots") && call.method === "POST",
    );
    expect(snapshotCall?.body).toMatchObject({
      application_id: applicationId,
      customer_id: customerId,
      snapshot_number: 2,
      fields: [
        {
          kind: "field",
          fieldKey: "full_name",
          value: "Synthetic Student",
          source: "ai",
          verificationStatus: "unverified",
        },
      ],
    });
  });

  it("includes documents uploaded against a ready document request in the snapshot", async () => {
    const documentRequirementId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const requirementSet = {
      requirementSetId,
      applicationId,
      customerId,
      version: 1,
      status: "validated",
      integrationRevision: revisionId,
      createdBy: "system:orchestrator",
      createdAt: "2026-12-20T10:00:00.000Z",
      items: [
        {
          requirementId: documentRequirementId,
          kind: "document",
          key: "passport_copy",
          label: "Passport copy",
          mandatory: true,
          documentCategory: "passport",
          sourceUrl: spec.canonicalUrl,
          sourceLocator: "integration-spec",
          sourceHash: "a".repeat(64),
          confidence: 1,
          origin: "explicit",
          discoveredAt: "2026-12-20T10:00:00.000Z",
        },
      ],
    };
    const repository = createRepository({
      async findRequirementSet() {
        return requirementSet as never;
      },
    });
    const { fetchImpl, calls } = createFetch((call) => {
      if (call.url.includes("/rest/v1/applications?")) {
        return jsonResponse([
          {
            id: applicationId,
            customer_id: customerId,
            tenant_id: tenantId,
            title: "Application",
            destination_name: "Example University",
            status: "in_preparation",
          },
        ]);
      }
      if (call.url.includes("/rest/v1/site_integration_revisions?")) {
        return jsonResponse([revisionRow()]);
      }
      if (call.url.includes("/rest/v1/application_fields?")) {
        return jsonResponse([]);
      }
      if (call.url.includes("/rest/v1/application_snapshots?") && call.method === "GET") {
        return jsonResponse([{ snapshot_number: 1 }]);
      }
      if (call.url.includes("/rest/v1/gap_reports?")) {
        return jsonResponse([]);
      }
      if (call.url.includes("/rest/v1/document_request_items?")) {
        return jsonResponse([
          {
            requirement_item_id: documentRequirementId,
            resolved_document_version_id: documentVersionId,
          },
        ]);
      }
      if (call.url.endsWith("/rest/v1/application_snapshots") && call.method === "POST") {
        return new Response(null, { status: 201 });
      }
      if (call.url.endsWith("/rpc/application_snapshot_canonical_hash")) {
        return jsonResponse(snapshotHash);
      }
      if (call.url.includes("/rest/v1/applications?id=eq.") && call.method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      if (call.url.endsWith("/rest/v1/application_status_history")) {
        return new Response(null, { status: 201 });
      }
      return undefined;
    });
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: "https://project.supabase.test", serviceRoleKey: serviceKey, fetchImpl },
      documentRequestsRepository: repository,
      now: () => new Date("2026-12-20T10:00:00.000Z"),
    });

    await adapters.snapshot.createSnapshot({
      tenantId,
      customerId,
      applicationId,
      integrationId,
      integrationRevisionId: revisionId,
      requirementSetId,
    });

    const snapshotCall = calls.find(
      (call) => call.url.endsWith("/rest/v1/application_snapshots") && call.method === "POST",
    );
    expect(snapshotCall?.body).toMatchObject({
      fields: [
        {
          kind: "document",
          requirementKey: "passport_copy",
          documentVersionId,
        },
      ],
    });
  });

  it("authorizes submission attempts with exact-snapshot approval and returns a queued handoff", async () => {
    const { fetchImpl, calls } = createFetch((call) => {
      if (call.url.includes("/rest/v1/automation_jobs?")) {
        return jsonResponse([
          {
            integration_revision_id: revisionId,
            snapshot_id: snapshotId,
            snapshot_hash: snapshotHash,
            approval_granted_by_member_id: approvalActorId,
          },
        ]);
      }
      if (call.url.includes("/rest/v1/application_reviews?")) {
        return jsonResponse([{ id: approvalActorId, created_at: "2026-12-20T09:59:00.000Z" }]);
      }
      if (call.url.includes("/rest/v1/application_snapshots?")) {
        return jsonResponse([{ created_at: "2026-12-20T09:58:00.000Z" }]);
      }
      if (call.url.includes("/rest/v1/application_customer_approvals?")) {
        return jsonResponse([{ id: approvalId }]);
      }
      if (call.url.includes("/rest/v1/application_submit_authorizations?")) {
        return jsonResponse([]);
      }
      if (call.url.endsWith("/rpc/submission_attempt_authorize_with_policy")) {
        return jsonResponse({
          allowed: true,
          reason: "allowed",
          resume: false,
          attempt_id: attemptId,
          status: "authorized",
        });
      }
      return undefined;
    });
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: "https://project.supabase.test", serviceRoleKey: serviceKey, fetchImpl },
      documentRequestsRepository: createRepository(),
      now: () => new Date("2026-12-20T10:00:00.000Z"),
    });

    await expect(
      adapters.submission.enqueueSubmission({
        tenantId,
        customerId,
        applicationId,
        jobId,
        snapshotId,
        snapshotHash,
        integrationId,
      }),
    ).resolves.toEqual({ status: "queued", attemptId });

    const rpcCall = calls.find((call) =>
      call.url.endsWith("/rpc/submission_attempt_authorize_with_policy"),
    );
    expect(rpcCall?.body).toMatchObject({
      p_policy_mode: "exact_snapshot_approval",
      p_approval_id: approvalId,
      p_snapshot_hash: snapshotHash,
      p_integration_revision_id: revisionId,
      p_idempotency_key: `${jobId}:${snapshotId}`,
    });

    const denied = createFetch((call) => {
      if (call.url.includes("/rest/v1/automation_jobs?")) {
        return jsonResponse([
          {
            integration_revision_id: revisionId,
            snapshot_id: snapshotId,
            snapshot_hash: snapshotHash,
            approval_granted_by_member_id: approvalActorId,
          },
        ]);
      }
      if (call.url.includes("/rest/v1/application_reviews?")) {
        return jsonResponse([{ id: approvalActorId, created_at: "2026-12-20T09:59:00.000Z" }]);
      }
      if (call.url.includes("/rest/v1/application_snapshots?")) {
        return jsonResponse([{ created_at: "2026-12-20T09:58:00.000Z" }]);
      }
      if (call.url.includes("/rest/v1/application_customer_approvals?")) {
        return jsonResponse([]);
      }
      if (call.url.includes("/rest/v1/application_submit_authorizations?")) {
        return jsonResponse([]);
      }
      if (call.url.endsWith("/rpc/submission_attempt_authorize_with_policy")) {
        return jsonResponse({ allowed: false, reason: "approval_required" });
      }
      return undefined;
    });
    const deniedAdapters = createLiveOrchestratorAdapters({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: serviceKey,
        fetchImpl: denied.fetchImpl,
      },
      documentRequestsRepository: createRepository(),
    });

    await expect(
      deniedAdapters.submission.enqueueSubmission({
        tenantId,
        customerId,
        applicationId,
        jobId,
        snapshotId,
        snapshotHash,
        integrationId,
      }),
    ).rejects.toBeInstanceOf(OrchestratorStageError);
    await expect(
      deniedAdapters.submission.enqueueSubmission({
        tenantId,
        customerId,
        applicationId,
        jobId,
        snapshotId,
        snapshotHash,
        integrationId,
      }),
    ).rejects.toMatchObject({ code: "customer_approval_required" });
  });

  it("records operator approval as internal review before authorizing a snapshot with none", async () => {
    const { fetchImpl, calls } = createFetch((call) => {
      if (call.url.includes("/rest/v1/automation_jobs?")) {
        return jsonResponse([
          {
            integration_revision_id: revisionId,
            snapshot_id: snapshotId,
            snapshot_hash: snapshotHash,
            approval_granted_by_member_id: approvalActorId,
          },
        ]);
      }
      if (call.url.includes("/rest/v1/application_reviews?") && call.method === "GET") {
        return jsonResponse([]);
      }
      if (call.url.includes("/rest/v1/application_snapshots?")) {
        return jsonResponse([{ created_at: "2026-12-20T09:58:00.000Z" }]);
      }
      if (call.url.endsWith("/rest/v1/application_reviews") && call.method === "POST") {
        return jsonResponse({}, 201);
      }
      if (call.url.includes("/rest/v1/application_customer_approvals?")) {
        return jsonResponse([{ id: approvalId }]);
      }
      if (call.url.includes("/rest/v1/application_submit_authorizations?")) {
        return jsonResponse([]);
      }
      if (call.url.endsWith("/rpc/submission_attempt_authorize_with_policy")) {
        return jsonResponse({
          allowed: true,
          reason: "allowed",
          resume: false,
          attempt_id: attemptId,
          status: "authorized",
        });
      }
      return undefined;
    });
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: "https://project.supabase.test", serviceRoleKey: serviceKey, fetchImpl },
      documentRequestsRepository: createRepository(),
      now: () => new Date("2026-12-20T10:00:00.000Z"),
    });

    await expect(
      adapters.submission.enqueueSubmission({
        tenantId,
        customerId,
        applicationId,
        jobId,
        snapshotId,
        snapshotHash,
        integrationId,
      }),
    ).resolves.toEqual({ status: "queued", attemptId });

    const reviewPost = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/rest/v1/application_reviews"),
    );
    expect(reviewPost?.body).toMatchObject({
      application_id: applicationId,
      customer_id: customerId,
      reviewer_member_id: approvalActorId,
      decision: "approved",
    });
    expect(calls.indexOf(reviewPost!)).toBeLessThan(
      calls.findIndex((call) => call.url.endsWith("/rpc/submission_attempt_authorize_with_policy")),
    );
  });

  it("fails closed when the operator approval actor is missing", async () => {
    const { fetchImpl } = createFetch((call) => {
      if (call.url.includes("/rest/v1/automation_jobs?")) {
        return jsonResponse([
          {
            integration_revision_id: revisionId,
            snapshot_id: snapshotId,
            snapshot_hash: snapshotHash,
            approval_granted_by_member_id: null,
          },
        ]);
      }
      return undefined;
    });
    const adapters = createLiveOrchestratorAdapters({
      supabase: { url: "https://project.supabase.test", serviceRoleKey: serviceKey, fetchImpl },
      documentRequestsRepository: createRepository(),
    });

    await expect(
      adapters.submission.enqueueSubmission({
        tenantId,
        customerId,
        applicationId,
        jobId,
        snapshotId,
        snapshotHash,
        integrationId,
      }),
    ).rejects.toMatchObject({ code: "approval_actor_missing" });
  });
});
