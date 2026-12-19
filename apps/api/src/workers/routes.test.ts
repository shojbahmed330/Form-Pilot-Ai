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
    integration_revision_id: "99999999-9999-4999-8999-999999999999",
    ...overrides,
  };
}

function setup() {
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
    if (url.includes("/rest/v1/submission_attempts?")) {
      return jsonResponse([
        {
          id: attemptId,
          status: "submitted",
          receipt_reference: "RECEIPT-001",
          error_code: null,
        },
      ]);
    }
    if (url.includes("/rest/v1/automation_jobs?")) return jsonResponse([jobRow()]);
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
    workerApi: { service, issuer, workerApiToken: workerToken },
  });
  return { app, calls };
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
});
