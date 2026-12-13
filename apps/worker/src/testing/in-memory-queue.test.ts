import { describe, expect, it } from "vitest";
import type { JobClaim, JobEnvelope, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import { InMemoryJobQueue, QueueError, createInMemoryJobQueue } from "./in-memory-queue";

const tenantId = "22222222-2222-4222-8222-222222222222";
const otherTenantId = "99999999-9999-4999-8999-999999999999";
const customerId = "33333333-3333-4333-8333-333333333333";
const applicationId = "44444444-4444-4444-8444-444444444444";
const documentId = "55555555-5555-4555-8555-555555555555";
const snapshotId = "77777777-7777-4777-8777-777777777777";
const snapshotHash = "a".repeat(64);
const integrationId = "88888888-8888-4888-8888-888888888888";
const internalApprovalRequestId = "99999999-9999-4999-8999-999999999999";
const customerApprovalRequestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const internalApprovalId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const customerApprovalId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const workerA: WorkerIdentity = {
  workerId: "worker-a",
  pool: "ai",
  instanceId: "instance-a",
  version: "0.1.0",
};

const workerB: WorkerIdentity = {
  workerId: "worker-b",
  pool: "ai",
  instanceId: "instance-b",
  version: "0.1.0",
};

const workerAOtherInstance: WorkerIdentity = {
  ...workerA,
  instanceId: "instance-a-2",
};

const browserWorker: WorkerIdentity = {
  workerId: "worker-browser",
  pool: "browser",
  instanceId: "instance-browser",
  version: "0.1.0",
};

const envelope: JobEnvelope = {
  jobId: "11111111-1111-4111-8111-111111111111",
  tenantId,
  customerId,
  applicationId,
  jobType: "ai_extract",
  attempt: 1,
  authorizationVersion: 1,
  idempotencyKey: "idem-1",
  enqueuedAt: "2026-12-13T00:00:00.000Z",
  documentVersionIds: [documentId],
};

const submitEnvelope: JobEnvelope = {
  jobId: "66666666-6666-4666-8666-666666666666",
  tenantId,
  customerId,
  applicationId,
  jobType: "submit",
  attempt: 1,
  authorizationVersion: 1,
  idempotencyKey: "idem-submit",
  enqueuedAt: "2026-12-13T00:00:00.000Z",
  snapshotId,
  snapshotHash,
  integrationId,
  approvals: [
    {
      approvalId: internalApprovalId,
      approvalRequestId: internalApprovalRequestId,
      role: "internal_review",
    },
    {
      approvalId: customerApprovalId,
      approvalRequestId: customerApprovalRequestId,
      role: "customer",
    },
  ],
};

function createQueue(): { queue: InMemoryJobQueue; advance: (ms: number) => void } {
  let current = new Date("2026-12-13T00:00:00.000Z");
  let id = 0;
  const queue = createInMemoryJobQueue({
    now: () => current,
    leaseTtlMs: 1000,
    maxAttempts: 2,
    idFactory: () => `lease-${++id}`,
  });

  return {
    queue,
    advance: (ms) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

function requireClaim(claim: JobClaim | null): JobClaim {
  if (claim === null) {
    throw new Error("Expected a job claim.");
  }

  return claim;
}

function leaseFor(claim: JobClaim, worker: WorkerIdentity): Lease {
  return {
    leaseId: claim.leaseId,
    jobId: claim.jobId,
    workerId: worker.workerId,
    instanceId: worker.instanceId,
    attempt: claim.attempt,
    expiresAt: claim.expiresAt,
  };
}

function expectQueueError(action: () => Promise<unknown>, code: QueueError["code"]): Promise<void> {
  return action().then(
    () => {
      throw new Error(`Expected QueueError with code ${code}`);
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(QueueError);
      expect((error as QueueError).code).toBe(code);
    },
  );
}

describe("in-memory job queue", () => {
  it("enqueues idempotently", () => {
    const { queue } = createQueue();

    expect(queue.enqueue(envelope).created).toBe(true);
    expect(queue.enqueue(envelope).created).toBe(false);
    expect(queue.pendingCount()).toBe(1);
  });

  it("claims a job and renews its lease", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);

    const claim = requireClaim(await queue.claim(workerA, tenantId));
    expect(claim.jobId).toBe(envelope.jobId);
    expect(claim.workerId).toBe(workerA.workerId);
    expect(claim.instanceId).toBe(workerA.instanceId);
    expect(claim.workerPool).toBe("ai");
    expect(claim.authorizationVersion).toBe(1);
    expect(claim.customerId).toBe(customerId);
    expect(claim.applicationId).toBe(applicationId);

    const lease = await queue.heartbeat(leaseFor(claim, workerA));
    expect(lease.leaseId).toBe(claim.leaseId);
  });

  it("rejects a lease used by the wrong worker", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);
    const claim = requireClaim(await queue.claim(workerA, tenantId));

    await expectQueueError(() => queue.heartbeat(leaseFor(claim, workerB)), "wrong_worker");
  });

  it("rejects a lease used by the wrong worker instance", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);
    const claim = requireClaim(await queue.claim(workerA, tenantId));

    await expectQueueError(
      () => queue.heartbeat(leaseFor(claim, workerAOtherInstance)),
      "wrong_instance",
    );
  });

  it("rejects an unknown lease", async () => {
    const { queue } = createQueue();
    await expectQueueError(
      () =>
        queue.heartbeat({
          leaseId: "missing-lease",
          jobId: envelope.jobId,
          workerId: workerA.workerId,
          instanceId: workerA.instanceId,
          attempt: 1,
          expiresAt: "2026-12-13T00:00:01.000Z",
        }),
      "lease_not_found",
    );
  });

  it("expires a lease and retries the job once", async () => {
    const { queue, advance } = createQueue();
    queue.enqueue(envelope);
    const first = requireClaim(await queue.claim(workerA, tenantId));
    expect(first.attempt).toBe(1);

    advance(1500);
    const second = requireClaim(await queue.claim(workerB, tenantId));

    expect(second.jobId).toBe(envelope.jobId);
    expect(second.attempt).toBe(2);
  });

  it("stops retrying after the maximum attempts", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);

    const first = requireClaim(await queue.claim(workerA, tenantId));
    await queue.nack(leaseFor(first, workerA), "retry");

    const second = requireClaim(await queue.claim(workerA, tenantId));
    await queue.nack(leaseFor(second, workerA), "retry");

    expect(queue.getStatus(envelope.jobId)).toBe("failed");
    expect(await queue.claim(workerA, tenantId)).toBeNull();
  });

  it("cancels a leased job", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);
    const claim = requireClaim(await queue.claim(workerA, tenantId));

    await queue.cancel(leaseFor(claim, workerA));

    expect(queue.getStatus(envelope.jobId)).toBe("cancelled");
    expect(await queue.claim(workerA, tenantId)).toBeNull();
  });

  it("does not claim a completed job again", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);
    const claim = requireClaim(await queue.claim(workerA, tenantId));
    await queue.ack(leaseFor(claim, workerA));

    expect(queue.redeliver(envelope.jobId)).toBe(false);
    expect(await queue.claim(workerA, tenantId)).toBeNull();
  });

  it("does not redeliver or re-lease a leased job", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);
    const claim = requireClaim(await queue.claim(workerA, tenantId));

    expect(queue.redeliver(envelope.jobId)).toBe(false);
    expect(await queue.claim(workerB, tenantId)).toBeNull();
    expect(queue.getStatus(envelope.jobId)).toBe("leased");
    expect(claim.attempt).toBe(1);
  });

  it("does not claim a cancelled job", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);
    const claim = requireClaim(await queue.claim(workerA, tenantId));
    await queue.cancel(leaseFor(claim, workerA));

    expect(queue.redeliver(envelope.jobId)).toBe(false);
    expect(await queue.claim(workerB, tenantId)).toBeNull();
  });

  it("rejects a stale lease after a new lease is issued", async () => {
    const { queue, advance } = createQueue();
    queue.enqueue(envelope);
    const first = requireClaim(await queue.claim(workerA, tenantId));

    advance(1500);
    const second = requireClaim(await queue.claim(workerB, tenantId));

    await expectQueueError(() => queue.ack(leaseFor(first, workerA)), "lease_not_found");
    await expectQueueError(() => queue.nack(leaseFor(first, workerA), "retry"), "lease_not_found");
    await expectQueueError(() => queue.cancel(leaseFor(first, workerA)), "lease_not_found");

    await queue.ack(leaseFor(second, workerB));
    expect(queue.getStatus(envelope.jobId)).toBe("completed");
  });

  it("rejects a stale lease before lease expiration is observed", async () => {
    const { queue, advance } = createQueue();
    queue.enqueue(envelope);
    const claim = requireClaim(await queue.claim(workerA, tenantId));

    advance(1500);

    await expectQueueError(() => queue.ack(leaseFor(claim, workerA)), "lease_expired");
  });

  it("enforces worker-pool affinity without dropping other jobs", async () => {
    const { queue } = createQueue();
    queue.enqueue(submitEnvelope);

    expect(await queue.claim(workerA, tenantId)).toBeNull();
    const browserClaim = requireClaim(await queue.claim(browserWorker, tenantId));

    expect(browserClaim.jobType).toBe("submit");
    expect(browserClaim.workerPool).toBe("browser");
    expect(browserClaim.snapshotId).toBe(snapshotId);
    expect(browserClaim.approvals).toEqual(submitEnvelope.approvals);
  });

  it("enforces tenant scoping without dropping other jobs", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);

    expect(await queue.claim(workerA, otherTenantId)).toBeNull();
    const claim = requireClaim(await queue.claim(workerA, tenantId));

    expect(claim.tenantId).toBe(tenantId);
  });

  it("does not create a second lease on repeated claims", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);
    const first = requireClaim(await queue.claim(workerA, tenantId));

    expect(await queue.claim(workerB, tenantId)).toBeNull();
    expect(first.attempt).toBe(1);
    expect(queue.getStatus(envelope.jobId)).toBe("leased");
  });

  it("requires a trusted tenant scope", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);

    await expectQueueError(() => queue.claim(workerA, ""), "tenant_required");
  });

  it("reaps an expired lease without requiring a new claim", async () => {
    const { queue, advance } = createQueue();
    queue.enqueue(envelope);
    requireClaim(await queue.claim(workerA, tenantId));

    advance(1500);
    queue.reapExpiredLeases();

    expect(queue.getStatus(envelope.jobId)).toBe("queued");
    const next = requireClaim(await queue.claim(workerB, tenantId));
    expect(next.attempt).toBe(2);
  });

  it("allows only one of two concurrent claims", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);

    const claims = await Promise.all([
      queue.claim(workerA, tenantId),
      queue.claim(workerB, tenantId),
    ]);

    expect(claims.filter((claim) => claim !== null)).toHaveLength(1);
  });

  it("allows only one of two concurrent acknowledgements", async () => {
    const { queue } = createQueue();
    queue.enqueue(envelope);
    const claim = requireClaim(await queue.claim(workerA, tenantId));
    const lease = leaseFor(claim, workerA);

    const results = await Promise.allSettled([queue.ack(lease), queue.ack(lease)]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  });
});
