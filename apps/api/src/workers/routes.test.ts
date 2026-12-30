import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { createJobTokenIssuer, parseEd25519PrivateKeyPem } from "./job-token-issuer.js";
import { WorkerApiService } from "./service.js";

const workerToken = "synthetic-worker-api-token-0123456789abcdef";
const serviceKey = "synthetic-service-role-key-123456";
const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";
const leaseId = "55555555-5555-4555-8555-555555555555";
const snapshotId = "66666666-6666-4666-8666-666666666666";
const integrationId = "77777777-7777-4777-8777-777777777777";
const attemptId = "88888888-8888-4888-8888-888888888888";
const snapshotHash = "a".repeat(64);
const revisionId = "99999999-9999-4999-8999-999999999999";
const approvalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const documentVersionId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const handoffId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const internalReviewId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const integrationSpec = {
  canonicalDomain: "apply.example.edu",
  canonicalUrl: "https://apply.example.edu/admissions",
  displayName: "Example University Admissions",
  urlPatterns: ["https://apply.example.edu/admissions/*"],
  fieldMap: [
    {
      externalKey: "full_name",
      label: "Full name",
      semanticKey: "full_name",
      source: "profile",
      required: true,
      selector: "#full_name",
    },
    {
      externalKey: "email",
      label: "Email",
      semanticKey: "email",
      source: "profile",
      required: false,
      selector: "#email",
    },
  ],
  requirementRefs: ["document|passport|passport_copy|Passport copy"],
  authMethod: "public",
  blockers: [],
  successSignal: { selector: "#confirmation", receiptFormat: "reference" },
  selectors: [
    { name: "full_name", selector: "#full_name", required: true, kind: "field" },
    { name: "submit", selector: "#submit", required: true, kind: "submit" },
  ],
  testTargetUrl: "https://apply.example.edu/admissions",
  riskTier: "standard",
};

type Call = { method: string; url: string; body?: unknown };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function jobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: jobId,
    tenant_id: tenantId,
    customer_id: customerId,
    application_id: applicationId,
    status: "submitting",
    attempt: 1,
    idempotency_key: "worker-job-idem-0001",
    lease_id: leaseId,
    lease_owner: "browser-worker-1",
    lease_expires_at: "2026-12-20T10:05:00.000Z",
    snapshot_id: snapshotId,
    snapshot_hash: snapshotHash,
    integration_id: integrationId,
    integration_revision_id: revisionId,
    ...overrides,
  };
}

function setup(
  approvalMocks: {
    applicationReviews?: unknown[];
    customerApprovals?: unknown[];
  } = {},
  options: { workerApiTokens?: string[] } = {},
) {
  const { privateKey } = generateKeyPairSync("ed25519");
  const privatePem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const issuer = createJobTokenIssuer({
    privateKey: parseEd25519PrivateKeyPem(privatePem),
    kid: "test-key-1",
    ttlSeconds: 300,
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
  const calls: Call[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, url, body });

    if (url.endsWith("/rpc/worker_browser_job_claim")) return jsonResponse(jobRow());
    if (url.endsWith("/rpc/ai_worker_job_claim")) return jsonResponse(null);
    if (url.endsWith("/rpc/worker_job_authorization_ensure")) {
      return jsonResponse({ job_id: jobId, authorization_version: 1, revoked_at: null });
    }
    if (url.endsWith("/rpc/worker_job_authorization_revoke")) {
      return jsonResponse({
        job_id: jobId,
        authorization_version: 2,
        revoked_at: "2026-12-20T10:01:00.000Z",
      });
    }
    if (url.endsWith("/rpc/worker_job_token_consume_replay"))
      return jsonResponse({ consumed: true });
    if (url.endsWith("/rpc/worker_job_token_check_revocation")) return jsonResponse("active");
    if (url.endsWith("/rpc/automation_job_complete_attempt")) return jsonResponse(jobRow());
    if (url.endsWith("/rpc/automation_job_transition"))
      return jsonResponse(jobRow({ status: "submitted" }));
    if (url.endsWith("/rpc/worker_job_heartbeat")) {
      return jsonResponse(jobRow({ lease_expires_at: "2026-12-20T10:07:00.000Z" }));
    }
    if (url.endsWith("/rpc/submission_attempt_authorize_with_policy")) {
      return jsonResponse({
        allowed: true,
        attempt_id: attemptId,
        resume: true,
        status: "authorized",
      });
    }
    if (url.endsWith("/rpc/submission_attempt_mark_external_started")) return jsonResponse({});
    if (url.endsWith("/rpc/submission_attempt_record_result")) return jsonResponse({});
    if (url.endsWith("/rpc/human_handoff_create")) {
      return jsonResponse({
        id: handoffId,
        status: "pending",
        expires_at: "2026-12-20T10:15:00.000Z",
      });
    }
    if (url.includes("/rest/v1/submission_attempts?")) {
      return jsonResponse([
        {
          id: attemptId,
          job_id: jobId,
          idempotency_key: `${jobId}:${snapshotId}`,
          status: "submitted",
          receipt_reference: "RECEIPT-001",
          error_code: null,
        },
      ]);
    }
    if (url.includes("/rest/v1/automation_jobs?")) {
      return jsonResponse([
        { ...jobRow(), status: "submitting", integration_revision_id: revisionId },
      ]);
    }
    if (url.includes("/rest/v1/application_snapshots?")) {
      return jsonResponse([
        {
          id: snapshotId,
          fields: [
            { kind: "field", fieldKey: "full_name", value: "Synthetic Student" },
            { field_key: "email", field_value: "student@example.edu" },
            {
              kind: "document",
              requirementKey: "passport_copy",
              documentVersionId,
            },
          ],
        },
      ]);
    }
    if (url.includes("/rest/v1/site_integration_revisions?")) {
      return jsonResponse([{ id: revisionId, status: "approved", spec_json: integrationSpec }]);
    }
    if (url.includes("/rest/v1/application_customer_approvals?")) {
      return jsonResponse(approvalMocks.customerApprovals ?? [{ id: approvalId }]);
    }
    if (url.includes("/rest/v1/application_reviews?")) {
      return jsonResponse(approvalMocks.applicationReviews ?? [{ id: internalReviewId }]);
    }
    if (url.includes("/rest/v1/application_submit_authorizations?")) return jsonResponse([]);
    if (url.includes("/rest/v1/customer_document_versions?")) {
      return jsonResponse([
        {
          id: documentVersionId,
          scan_status: "clean",
          mime_type: "application/pdf",
          clean_storage_bucket: "customer-document-clean",
          clean_storage_path: `customer/${documentVersionId}.pdf`,
        },
      ]);
    }
    if (url.includes("/storage/v1/object/customer-document-clean/")) {
      return new Response(Buffer.from("%PDF-1.4 synthetic"), {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    }
    return undefined;
  };
  const service = new WorkerApiService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fetchImpl as typeof fetch,
    },
    issuer,
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
  const app = buildApp({
    logger: false,
    workerApi: {
      service,
      issuer,
      workerApiToken: workerToken,
      ...(options.workerApiTokens === undefined
        ? {}
        : { workerApiTokens: options.workerApiTokens }),
    },
  });
  return { app, calls, issuer };
}

function makeJobToken(issuer: ReturnType<typeof createJobTokenIssuer>): string {
  return issuer.sign({
    jobId,
    tenantId,
    customerId,
    applicationId,
    jobType: "submit",
    scope: "submission.execute",
    workerPool: "browser",
    attempt: 1,
    authorizationVersion: 1,
    workerId: "browser-worker-1",
    instanceId: "instance-browser-1",
    leaseId,
    snapshotId,
    snapshotHash,
    integrationId,
  }).token;
}

describe("worker API mediation routes", () => {
  it("requires worker authentication and exposes JWKS", async () => {
    const { app } = setup();

    const unauth = await app.inject({ method: "GET", url: "/internal/v1/workers/jwks" });
    expect(unauth.statusCode).toBe(401);

    const wrong = await app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: { authorization: "Bearer wrong-token" },
    });
    expect(wrong.statusCode).toBe(403);

    const ok = await app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({
      keys: [
        expect.objectContaining({ kty: "OKP", crv: "Ed25519", alg: "EdDSA", kid: "test-key-1" }),
      ],
    });
    await app.close();
  });

  it("accepts optional per-shop worker tokens and still rejects unknown ones", async () => {
    const extraToken = "synthetic-shop-pc-2-token-0123456789abcdef";
    const { app } = setup({}, { workerApiTokens: [extraToken] });

    const extra = await app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: { authorization: `Bearer ${extraToken}` },
    });
    expect(extra.statusCode).toBe(200);

    const primary = await app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(primary.statusCode).toBe(200);

    const unknown = await app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: {
        authorization: "Bearer synthetic-shop-pc-3-token-0123456789abcdef",
      },
    });
    expect(unknown.statusCode).toBe(403);
    await app.close();
  });

  it("claims a browser job with a signed v2 job token and serves context/heartbeat", async () => {
    const { app, calls } = setup();
    const auth = { authorization: `Bearer ${workerToken}` };

    const claimResponse = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/claim",
      headers: auth,
      payload: {
        workerId: "browser-worker-1",
        pool: "browser",
        instanceId: "instance-browser-1",
        version: "0.1.0",
      },
    });
    expect(claimResponse.statusCode).toBe(200);
    const claimBody = claimResponse.json() as {
      job: { claim: Record<string, unknown>; jobToken: string };
    };
    expect(claimBody.job.claim).toMatchObject({
      jobId,
      tenantId,
      customerId,
      applicationId,
      jobType: "submit",
      workerPool: "browser",
      leaseId,
      authorizationVersion: 1,
      snapshotId,
      snapshotHash,
      integrationId,
    });
    const parts = claimBody.job.jobToken.split(".");
    expect(parts).toHaveLength(3);
    const tokenPayload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    expect(tokenPayload).toMatchObject({
      sub: jobId,
      token_version: 2,
      authorization_version: 1,
      job_type: "submit",
      scope: "submission.execute",
      worker_pool: "browser",
      lease_id: leaseId,
      snapshot_id: snapshotId,
      snapshot_hash: snapshotHash,
      integration_id: integrationId,
    });
    const approvals = tokenPayload.approvals as Array<Record<string, unknown>>;
    expect(approvals).toHaveLength(2);
    expect(approvals).toEqual([
      {
        approvalId: internalReviewId,
        approvalRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        role: "internal_review",
      },
      {
        approvalId,
        approvalRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        role: "customer",
      },
    ]);
    expect(approvals[0]?.approvalRequestId).not.toBe(approvals[1]?.approvalRequestId);
    expect(claimBody.job.claim).toMatchObject({ approvals });

    const aiClaim = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/claim",
      headers: auth,
      payload: {
        workerId: "ai-worker-1",
        pool: "ai",
        instanceId: "instance-ai-1",
        version: "0.1.0",
      },
    });
    expect(aiClaim.statusCode).toBe(200);
    expect(aiClaim.json()).toEqual({ job: null });

    const context = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/context",
      headers: auth,
      payload: {
        jobId,
        tenantId,
        workerId: "browser-worker-1",
        instanceId: "instance-browser-1",
        leaseId,
      },
    });
    expect(context.statusCode).toBe(200);
    expect(context.json()).toMatchObject({
      context: {
        jobId,
        tenantId,
        customerId,
        applicationId,
        jobType: "submit",
        authorizationVersion: 1,
        workerPool: "browser",
        workerId: "browser-worker-1",
        instanceId: "instance-browser-1",
        leaseId,
        snapshotId,
        snapshotHash,
        integrationId,
        approvals,
      },
    });

    const heartbeat = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/heartbeat",
      headers: auth,
      payload: {
        lease: {
          leaseId,
          jobId,
          workerId: "browser-worker-1",
          instanceId: "instance-browser-1",
          attempt: 1,
          expiresAt: "2026-12-20T10:05:00.000Z",
        },
      },
    });
    expect(heartbeat.statusCode).toBe(200);
    expect(heartbeat.json()).toMatchObject({
      lease: { leaseId, jobId, expiresAt: "2026-12-20T10:07:00.000Z" },
    });
    expect(calls.some((call) => call.url.endsWith("/rpc/worker_job_heartbeat"))).toBe(true);
    await app.close();
  });

  it("fails closed when a submit claim has incomplete internal or customer approvals", async () => {
    const { app, calls } = setup({ customerApprovals: [] });
    const response = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/claim",
      headers: { authorization: `Bearer ${workerToken}` },
      payload: {
        workerId: "browser-worker-1",
        pool: "browser",
        instanceId: "instance-browser-1",
        version: "0.1.0",
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ job: null });
    const release = calls.find((call) => call.url.endsWith("/rpc/automation_job_complete_attempt"));
    expect(release?.body).toMatchObject({
      p_job_id: jobId,
      p_outcome: "failed",
      p_error_code: "approval_missing",
    });
    await app.close();
  });

  it("mediates replay consumption, revocation checks, revocation, and completion", async () => {
    const { app, calls } = setup();
    const auth = { authorization: `Bearer ${workerToken}` };

    const replay = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/replay/consume",
      headers: auth,
      payload: { jtiHash: "b".repeat(64), expiresAt: 1_900_000_000 },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ result: "consumed" });

    const revocation = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/revocation/check",
      headers: auth,
      payload: {
        jtiHash: "b".repeat(64),
        jobId,
        authorizationVersion: 1,
        expectedAuthorizationVersion: 1,
        attempt: 1,
        expiresAt: 1_900_000_000,
      },
    });
    expect(revocation.statusCode).toBe(200);
    expect(revocation.json()).toEqual({ status: "active" });

    const revoke = await app.inject({
      method: "POST",
      url: `/internal/v1/workers/jobs/${jobId}/revoke`,
      headers: auth,
      payload: { reason: "operator_cancelled" },
    });
    expect(revoke.statusCode).toBe(200);
    expect(revoke.json()).toEqual({ ok: true, authorizationVersion: 2 });

    const complete = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/complete",
      headers: auth,
      payload: {
        lease: {
          leaseId,
          jobId,
          workerId: "browser-worker-1",
          instanceId: "instance-browser-1",
          attempt: 1,
          expiresAt: "2026-12-20T10:05:00.000Z",
        },
      },
    });
    expect(complete.statusCode).toBe(200);
    expect(complete.json()).toEqual({ ok: true });

    const transition = calls.find((call) => call.url.endsWith("/rpc/automation_job_transition"));
    expect(transition?.body).toMatchObject({
      p_job_id: jobId,
      p_expected_status: "submitting",
      p_next_status: "submitted",
      p_stage: "evidence",
      p_patch: { receipt_reference: "RECEIPT-001" },
      p_metadata: {
        output_refs: { receiptReference: "RECEIPT-001", attemptId },
      },
    });
    const release = calls.find((call) => call.url.endsWith("/rpc/automation_job_complete_attempt"));
    expect(release?.body).toMatchObject({
      p_job_id: jobId,
      p_lease_id: leaseId,
      p_outcome: "completed",
    });
    await app.close();
  });

  it("mediates job-scoped bundles, submission authorization/results, handoffs and document bytes", async () => {
    const { app, calls, issuer } = setup();
    const auth = {
      authorization: `Bearer ${workerToken}`,
      "x-worker-job-token": makeJobToken(issuer),
    };
    const bundleInput = {
      tenantId,
      customerId,
      applicationId,
      jobId,
      snapshotId,
      snapshotHash,
      integrationId,
    };

    const bundleResponse = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/bundle",
      headers: auth,
      payload: bundleInput,
    });
    expect(bundleResponse.statusCode).toBe(200);
    expect(bundleResponse.json()).toMatchObject({
      bundle: {
        integrationRevisionId: revisionId,
        integrationSpec,
        idempotencyKey: `${jobId}:${snapshotId}`,
        fields: [
          { fieldKey: "full_name", value: "Synthetic Student" },
          { fieldKey: "email", value: "student@example.edu" },
        ],
        documents: [
          {
            documentVersionId,
            storageRef: `worker-api://documents/${documentVersionId}`,
          },
        ],
      },
    });

    const forbiddenBundle = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/bundle",
      headers: { authorization: `Bearer ${workerToken}` },
      payload: bundleInput,
    });
    expect(forbiddenBundle.statusCode).toBe(401);

    const authorizeResponse = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/submission/authorize",
      headers: auth,
      payload: {
        ...bundleInput,
        integrationRevisionId: revisionId,
        idempotencyKey: `${jobId}:${snapshotId}`,
      },
    });
    expect(authorizeResponse.statusCode).toBe(200);
    expect(authorizeResponse.json()).toEqual({
      decision: { allowed: true, attemptId, resume: true },
    });
    const authorizeCall = calls.find((call) =>
      call.url.endsWith("/rpc/submission_attempt_authorize_with_policy"),
    );
    expect(authorizeCall?.body).toMatchObject({
      p_job_id: jobId,
      p_idempotency_key: `${jobId}:${snapshotId}`,
      p_policy_mode: "exact_snapshot_approval",
      p_approval_id: approvalId,
    });

    const startedResponse = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/submission/mark-external-started",
      headers: auth,
      payload: { attemptId },
    });
    expect(startedResponse.statusCode).toBe(200);

    const resultResponse = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/submission/record-result",
      headers: auth,
      payload: {
        attemptId,
        status: "submitted",
        receiptReference: "RECEIPT-001",
        evidence: { receiptHash: "c".repeat(64) },
      },
    });
    expect(resultResponse.statusCode).toBe(200);
    const recordCall = calls.find((call) =>
      call.url.endsWith("/rpc/submission_attempt_record_result"),
    );
    expect(recordCall?.body).toMatchObject({
      p_attempt_id: attemptId,
      p_status: "submitted",
      p_receipt_reference: "RECEIPT-001",
      p_evidence_hashes: { receiptHash: "c".repeat(64) },
    });

    const handoffResponse = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/handoff",
      headers: auth,
      payload: {
        ...bundleInput,
        handoffType: "captcha",
        mode: "assisted_kiosk",
        reason: "CAPTCHA requires a human step.",
        expiresAt: "2026-12-20T10:15:00.000Z",
      },
    });
    expect(handoffResponse.statusCode).toBe(200);
    expect(handoffResponse.json()).toEqual({
      handoff: {
        handoffId,
        status: "pending",
        expiresAt: "2026-12-20T10:15:00.000Z",
      },
    });

    const documentResponse = await app.inject({
      method: "GET",
      url: `/internal/v1/workers/documents/${documentVersionId}`,
      headers: auth,
    });
    expect(documentResponse.statusCode).toBe(200);
    expect(documentResponse.headers["content-type"]).toContain("application/pdf");
    expect(documentResponse.headers["cache-control"]).toBe("no-store");
    expect(documentResponse.rawPayload.toString()).toBe("%PDF-1.4 synthetic");
    await app.close();
  });
});
