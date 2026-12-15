import { describe, expect, it, vi } from "vitest";
import { SupabaseVaultScanQueue, VaultScanQueueError } from "./supabase-vault-scan-queue.js";

const baseUrl = "http://127.0.0.1:54321";
const serviceRoleKey = "service-role-key-that-is-long-enough";
const jobId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createQueue(responses: Response[]) {
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();

    if (next === undefined) {
      throw new Error("Unexpected fetch call");
    }

    return next;
  });

  return {
    queue: new SupabaseVaultScanQueue({
      url: baseUrl,
      serviceRoleKey,
      fetchImpl,
      leaseMs: 60_000,
    }),
    fetchImpl,
  };
}

const claimPayload = {
  job_id: jobId,
  document_version_id: versionId,
  customer_id: customerId,
  attempt: 2,
  max_attempts: 5,
  lease_expires_at: "2026-12-15T10:01:00.000Z",
  source_bucket: "customer-document-quarantine",
  source_path: `${customerId}/passport.pdf`,
  target_bucket: "customer-document-vault",
  target_path: `${customerId}/clean/${versionId}.pdf`,
};

describe("SupabaseVaultScanQueue", () => {
  it("claims a job through the service-role RPC", async () => {
    const { queue, fetchImpl } = createQueue([response(claimPayload)]);

    await expect(queue.claim("vault-worker-a")).resolves.toEqual({
      jobId,
      documentVersionId: versionId,
      customerId,
      attempt: 2,
      maxAttempts: 5,
      sourceBucket: "customer-document-quarantine",
      sourcePath: `${customerId}/passport.pdf`,
      targetBucket: "customer-document-vault",
      targetPath: `${customerId}/clean/${versionId}.pdf`,
    });

    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/rest/v1/rpc/document_scan_claim_job`,
    );
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      p_worker_id: "vault-worker-a",
      p_lease_ms: 60_000,
    });
  });

  it("returns null when no job is ready", async () => {
    const { queue } = createQueue([response(null)]);

    await expect(queue.claim("vault-worker-a")).resolves.toBeNull();
  });

  it("fails closed on a malformed claim response without leaking ids or the key", async () => {
    const { queue } = createQueue([response({ ...claimPayload, source_path: undefined })]);
    let message = "";

    try {
      await queue.claim("vault-worker-a");
    } catch (error) {
      expect(error).toBeInstanceOf(VaultScanQueueError);
      message = error instanceof Error ? error.message : "unknown";
    }

    expect(message).toContain("claim_invalid_response");
    expect(message).not.toContain(versionId);
    expect(message).not.toContain(serviceRoleKey);
  });

  it("completes a job with a sanitized outcome payload", async () => {
    const { queue, fetchImpl } = createQueue([
      response({ job_id: jobId, state: "completed", attempt: 2 }),
    ]);

    await expect(
      queue.complete({
        jobId,
        workerId: "vault-worker-a",
        outcome: "completed",
      }),
    ).resolves.toEqual({ state: "completed", attempt: 2 });

    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      p_job_id: jobId,
      p_worker_id: "vault-worker-a",
      p_outcome: "completed",
      p_retry_after_ms: 0,
      p_error_code: null,
    });
  });

  it("passes retry delay and a safe error code", async () => {
    const { queue, fetchImpl } = createQueue([
      response({ job_id: jobId, state: "queued", attempt: 2 }),
    ]);

    await expect(
      queue.complete({
        jobId,
        workerId: "vault-worker-a",
        outcome: "retry",
        retryAfterMs: 4_000,
        errorCode: "clamav_timeout",
      }),
    ).resolves.toEqual({ state: "queued", attempt: 2 });

    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toMatchObject({
      p_outcome: "retry",
      p_retry_after_ms: 4_000,
      p_error_code: "clamav_timeout",
    });
  });

  it("rejects an unsafe error code before any network call", async () => {
    const { queue, fetchImpl } = createQueue([]);

    await expect(
      queue.complete({
        jobId,
        workerId: "vault-worker-a",
        outcome: "failed",
        errorCode: "Bad Code With Spaces",
      }),
    ).rejects.toMatchObject({ operation: "error_code_invalid" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails closed on an unexpected completion response", async () => {
    const { queue } = createQueue([response({ job_id: jobId, state: "leased", attempt: 2 })]);

    await expect(
      queue.complete({ jobId, workerId: "vault-worker-a", outcome: "completed" }),
    ).rejects.toMatchObject({ operation: "complete_invalid_response" });
  });

  it("fails closed on an RPC error without leaking ids or the service key", async () => {
    const { queue } = createQueue([response({ message: "denied" }, 403)]);
    let message = "";

    try {
      await queue.complete({ jobId, workerId: "vault-worker-a", outcome: "failed" });
    } catch (error) {
      expect(error).toBeInstanceOf(VaultScanQueueError);
      message = error instanceof Error ? error.message : "unknown";
    }

    expect(message).toContain("rpc_request_failed");
    expect(message).not.toContain(jobId);
    expect(message).not.toContain(serviceRoleKey);
  });
});
