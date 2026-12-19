import { describe, expect, it } from "vitest";
import type { WorkerIdentity } from "@formpilot/shared/jobs";
import { parseWorkerApiRuntimeConfig } from "../config/worker-api-env.js";
import { createHttpWorkerApiClient, HttpWorkerApiError } from "./http-worker-api.js";
import { isAuthenticatedJobContext } from "./authenticated-context.js";

const token = "synthetic-worker-api-token-0123456789abcdef";
const worker: WorkerIdentity = {
  workerId: "browser-worker-1",
  pool: "browser",
  instanceId: "instance-1",
  version: "0.1.0",
};
const jobId = "44444444-4444-4444-8444-444444444444";
const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const leaseId = "55555555-5555-4555-8555-555555555555";
const snapshotId = "66666666-6666-4666-8666-666666666666";
const integrationId = "77777777-7777-4777-8777-777777777777";
const attemptId = "88888888-8888-4888-8888-888888888888";
const documentVersionId = "99999999-9999-4999-8999-999999999999";
const jobToken = "synthetic-job-token";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const claim = {
  jobId,
  tenantId,
  customerId,
  applicationId,
  jobType: "submit",
  attempt: 1,
  authorizationVersion: 1,
  workerPool: "browser",
  workerId: worker.workerId,
  instanceId: worker.instanceId,
  leaseId,
  idempotencyKey: `${jobId}:${snapshotId}`,
  expiresAt: "2026-12-20T10:05:00.000Z",
  snapshotId,
  snapshotHash: "a".repeat(64),
  integrationId,
};

describe("parseWorkerApiRuntimeConfig", () => {
  it("requires base URL and token file together and never puts the token in env", () => {
    expect(parseWorkerApiRuntimeConfig({})).toBeUndefined();
    expect(() => parseWorkerApiRuntimeConfig({ WORKER_API_BASE_URL: "https://api.test" })).toThrow(
      /WORKER_API_TOKEN_FILE/,
    );
    expect(() =>
      parseWorkerApiRuntimeConfig({
        WORKER_API_BASE_URL: "http://api.example.test",
        WORKER_API_TOKEN_FILE: "token.txt",
      }),
    ).toThrow(/HTTPS/);

    const config = parseWorkerApiRuntimeConfig(
      {
        WORKER_API_BASE_URL: "https://api.formpilot.test/",
        WORKER_API_TOKEN_FILE: "token.txt",
        WORKER_API_TIMEOUT_MS: "5000",
      },
      { readFile: () => `  ${token}\n` },
    );
    expect(config).toEqual({
      baseUrl: "https://api.formpilot.test",
      token,
      timeoutMs: 5000,
    });
  });
});

describe("createHttpWorkerApiClient", () => {
  it("mediates claims, context, job-scoped bundle/authorization/handoff and document bytes", async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body?: unknown }> = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ url, method, headers, body });
      expect(headers.get("authorization")).toBe(`Bearer ${token}`);

      if (url.endsWith("/internal/v1/workers/claim")) {
        return jsonResponse({ job: { claim, jobToken } });
      }
      if (url.endsWith("/internal/v1/workers/context")) {
        return jsonResponse({
          context: {
            jobId,
            tenantId,
            customerId,
            applicationId,
            jobType: "submit",
            attempt: 1,
            authorizationVersion: 1,
            workerPool: "browser",
            workerId: worker.workerId,
            instanceId: worker.instanceId,
            leaseId,
            snapshotId,
            snapshotHash: "a".repeat(64),
            integrationId,
          },
        });
      }
      if (url.endsWith("/internal/v1/workers/bundle")) {
        expect(headers.get("x-worker-job-token")).toBe(jobToken);
        return jsonResponse({
          bundle: {
            integrationRevisionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            integrationSpec: { canonicalDomain: "example.edu" },
            idempotencyKey: `${jobId}:${snapshotId}`,
            fields: [{ fieldKey: "full_name", value: "Synthetic Student" }],
            documents: [],
          },
        });
      }
      if (url.endsWith("/internal/v1/workers/submission/authorize")) {
        expect(headers.get("x-worker-job-token")).toBe(jobToken);
        return jsonResponse({ decision: { allowed: true, attemptId, resume: true } });
      }
      if (url.endsWith("/internal/v1/workers/submission/mark-external-started")) {
        expect(headers.get("x-worker-job-token")).toBe(jobToken);
        return jsonResponse({ ok: true });
      }
      if (url.endsWith("/internal/v1/workers/submission/record-result")) {
        expect(headers.get("x-worker-job-token")).toBe(jobToken);
        return jsonResponse({ ok: true });
      }
      if (url.endsWith("/internal/v1/workers/handoff")) {
        expect(headers.get("x-worker-job-token")).toBe(jobToken);
        return jsonResponse({
          handoff: {
            handoffId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            status: "pending",
            expiresAt: "2026-12-20T10:15:00.000Z",
          },
        });
      }
      if (url.endsWith(`/internal/v1/workers/documents/${documentVersionId}`)) {
        expect(headers.get("x-worker-job-token")).toBe(jobToken);
        return new Response(Buffer.from("%PDF-1.4 synthetic"), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      if (url.endsWith("/internal/v1/workers/replay/consume")) {
        return jsonResponse({ result: "consumed" });
      }
      if (url.endsWith("/internal/v1/workers/revocation/check")) {
        return jsonResponse({ status: "active" });
      }
      if (url.endsWith("/internal/v1/workers/jwks")) {
        return jsonResponse({ keys: [{ kty: "OKP", crv: "Ed25519", x: "abc", kid: "k1" }] });
      }
      if (url.endsWith("/internal/v1/workers/complete")) return jsonResponse({ ok: true });
      return undefined;
    };
    const client = createHttpWorkerApiClient({
      baseUrl: "https://api.formpilot.test",
      workerApiToken: token,
      worker,
      fetchImpl: fetchImpl as typeof fetch,
      timeoutMs: 1000,
    });

    const claimed = await client.claim();
    expect(claimed).toMatchObject({ claim: { jobId }, jobToken });

    const context = await client.contextBoundary.load({
      jobId,
      tenantId,
      workerId: worker.workerId,
      instanceId: worker.instanceId,
      leaseId,
    });
    expect(isAuthenticatedJobContext(context)).toBe(true);
    expect(context).toMatchObject({ jobId, workerPool: "browser", authorizationVersion: 1 });

    const bundle = await client.bundlePort.load({
      tenantId,
      customerId,
      applicationId,
      jobId,
      snapshotId,
      snapshotHash: "a".repeat(64),
      integrationId,
    });
    expect(bundle).toMatchObject({
      idempotencyKey: `${jobId}:${snapshotId}`,
      fields: [{ fieldKey: "full_name", value: "Synthetic Student" }],
    });

    const authorization = await client.authorizationPort.authorize({
      tenantId,
      customerId,
      applicationId,
      jobId,
      snapshotId,
      snapshotHash: "a".repeat(64),
      integrationId,
      integrationRevisionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      idempotencyKey: `${jobId}:${snapshotId}`,
    });
    expect(authorization).toEqual({ allowed: true, attemptId, resume: true });

    await client.authorizationPort.markExternalStarted({ attemptId });
    await client.authorizationPort.recordResult({
      attemptId,
      status: "submitted",
      receiptReference: "RECEIPT-001",
      evidence: { receiptHash: "c".repeat(64) },
    });
    const handoff = await client.handoffPort.create({
      tenantId,
      customerId,
      applicationId,
      jobId,
      handoffType: "captcha",
      mode: "assisted_kiosk",
      reason: "CAPTCHA requires a human step.",
      expiresAt: "2026-12-20T10:15:00.000Z",
    });
    expect(handoff).toMatchObject({ status: "pending" });

    const material = await client.documentLoader(
      { documentVersionId, storageRef: `worker-api://documents/${documentVersionId}` },
      { spec: { canonicalDomain: "example.edu" } as never, jobId },
    );
    expect(material).toMatchObject({
      filename: `document-${documentVersionId}.pdf`,
      mimeType: "application/pdf",
    });
    expect(Buffer.isBuffer((material as { buffer: Buffer }).buffer)).toBe(true);

    await client.replayStore.consume("d".repeat(64), 1_900_000_000);
    await client.revocationProvider.check({
      jtiHash: "d".repeat(64),
      jobId,
      authorizationVersion: 1,
      expectedAuthorizationVersion: 1,
      attempt: 1,
      expiresAt: 1_900_000_000,
    });
    const jwks = await client.fetchJwks();
    expect(jwks.keys).toHaveLength(1);

    await client.queue.complete({
      leaseId,
      jobId,
      workerId: worker.workerId,
      instanceId: worker.instanceId,
      attempt: 1,
      expiresAt: "2026-12-20T10:05:00.000Z",
    });
    await expect(
      client.bundlePort.load({
        tenantId,
        customerId,
        applicationId,
        jobId,
        snapshotId,
        snapshotHash: "a".repeat(64),
        integrationId,
      }),
    ).rejects.toMatchObject({ code: "worker_api_unavailable" });

    const completeCall = calls.find((call) => call.url.endsWith("/internal/v1/workers/complete"));
    expect(completeCall?.method).toBe("POST");
  });

  it("maps non-2xx worker API responses to safe error codes", async () => {
    const client = createHttpWorkerApiClient({
      baseUrl: "https://api.formpilot.test",
      workerApiToken: token,
      worker,
      fetchImpl: (async () => new Response(null, { status: 403 })) as typeof fetch,
    });
    await expect(client.claim()).rejects.toMatchObject({
      code: "worker_api_http_403",
      status: 403,
    });
    await expect(client.fetchJwks()).rejects.toBeInstanceOf(HttpWorkerApiError);
  });
});
