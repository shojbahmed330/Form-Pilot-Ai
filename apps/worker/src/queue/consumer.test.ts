import { describe, expect, it } from "vitest";
import type { WorkerIdentity } from "@formpilot/shared/jobs";
import { assertQueueJobTransition, type QueueJobState } from "./consumer";
import {
  createInMemoryQueueConsumer,
  type InMemoryQueueConsumer,
} from "../testing/in-memory-queue-consumer";

const tenantId = "22222222-2222-4222-8222-222222222222";
const otherTenantId = "99999999-9999-4999-8999-999999999999";
const payloadRef = "55555555-5555-4555-8555-555555555555";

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

function createQueue(nowMs = 1_000): InMemoryQueueConsumer {
  let jobId = 0;
  let leaseId = 0;

  return createInMemoryQueueConsumer({
    now: () => new Date(nowMs),
    leaseTtlMs: 1_000,
    maxAttempts: 2,
    jobIdFactory: () => `job-${++jobId}`,
    leaseIdFactory: () => `lease-${++leaseId}`,
  });
}

function enqueue(queue: InMemoryQueueConsumer, overrides: Record<string, unknown> = {}) {
  return queue.enqueue({
    jobType: "ai_extract",
    tenantId,
    payloadRef,
    idempotencyKey: "idem-1",
    ...overrides,
  });
}

async function claimJob(queue: InMemoryQueueConsumer, worker = workerA) {
  const result = await queue.claim(worker, tenantId);

  if (result === null) {
    throw new Error("Expected a queue claim.");
  }

  return result;
}

async function expectQueueError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

function expectTransitionError(from: QueueJobState, to: QueueJobState): void {
  try {
    assertQueueJobTransition(from, to);
    throw new Error("Expected an invalid queue transition.");
  } catch (error) {
    expect(error).toMatchObject({ code: "invalid_transition" });
  }
}

describe("queue consumer contract", () => {
  it("leases a queued job", async () => {
    const queue = createQueue();
    const job = await enqueue(queue);
    const claim = await claimJob(queue);

    expect(claim).toMatchObject({
      jobId: job.jobId,
      tenantId,
      jobType: "ai_extract",
      payloadRef,
      idempotencyKey: "idem-1",
      workerId: workerA.workerId,
      instanceId: workerA.instanceId,
      attempt: 1,
      leaseId: "lease-1",
    });
    expect(queue.getStatus(job.jobId)).toBe("leased");
  });

  it("rejects a lease used by a different worker", async () => {
    const queue = createQueue();
    await enqueue(queue);
    const claim = await claimJob(queue);

    await expectQueueError(
      queue.ack({
        leaseId: claim.leaseId,
        jobId: claim.jobId,
        tenantId: claim.tenantId,
        workerId: workerB.workerId,
        instanceId: workerB.instanceId,
        attempt: claim.attempt,
        expiresAt: claim.expiresAt,
      }),
      "wrong_worker",
    );
  });

  it("rejects a lease used by a different worker instance", async () => {
    const queue = createQueue();
    await enqueue(queue);
    const claim = await claimJob(queue);

    await expectQueueError(
      queue.heartbeat({
        leaseId: claim.leaseId,
        jobId: claim.jobId,
        tenantId: claim.tenantId,
        workerId: workerA.workerId,
        instanceId: "other-instance",
        attempt: claim.attempt,
        expiresAt: claim.expiresAt,
      }),
      "wrong_instance",
    );
  });

  it("validates lease ownership for nack and cancel", async () => {
    const queue = createQueue();
    await enqueue(queue);
    const claim = await claimJob(queue);
    const wrongLease = {
      leaseId: claim.leaseId,
      jobId: claim.jobId,
      tenantId: claim.tenantId,
      workerId: workerB.workerId,
      instanceId: workerB.instanceId,
      attempt: claim.attempt,
      expiresAt: claim.expiresAt,
    };

    await expectQueueError(queue.nack(wrongLease, "retry"), "wrong_worker");
    await expectQueueError(queue.cancel(wrongLease), "wrong_worker");
  });

  it("rejects an expired lease and prevents stale acknowledgement", async () => {
    let nowMs = 1_000;
    const queue = createInMemoryQueueConsumer({
      now: () => new Date(nowMs),
      leaseTtlMs: 1_000,
      maxAttempts: 2,
      jobIdFactory: () => "job-1",
      leaseIdFactory: () => "lease-1",
    });
    await enqueue(queue);
    const claim = await claimJob(queue);
    nowMs = 2_001;

    await expectQueueError(
      queue.ack({
        leaseId: claim.leaseId,
        jobId: claim.jobId,
        tenantId: claim.tenantId,
        workerId: claim.workerId,
        instanceId: claim.instanceId,
        attempt: claim.attempt,
        expiresAt: claim.expiresAt,
      }),
      "lease_expired",
    );
    expect(queue.getStatus(claim.jobId)).toBe("leased");

    queue.reapExpiredLeases();
    expect(queue.getStatus(claim.jobId)).toBe("queued");
  });

  it("acknowledges a leased job", async () => {
    const queue = createQueue();
    const job = await enqueue(queue);
    const claim = await claimJob(queue);

    await queue.ack({
      leaseId: claim.leaseId,
      jobId: claim.jobId,
      tenantId: claim.tenantId,
      workerId: claim.workerId,
      instanceId: claim.instanceId,
      attempt: claim.attempt,
      expiresAt: claim.expiresAt,
    });

    expect(queue.getStatus(job.jobId)).toBe("completed");
    expect(await queue.claim(workerA, tenantId)).toBeNull();
  });

  it("nacks a leased job and requeues it", async () => {
    const queue = createQueue();
    const job = await enqueue(queue);
    const first = await claimJob(queue);

    await queue.nack(
      {
        leaseId: first.leaseId,
        jobId: first.jobId,
        tenantId: first.tenantId,
        workerId: first.workerId,
        instanceId: first.instanceId,
        attempt: first.attempt,
        expiresAt: first.expiresAt,
      },
      "retry",
    );

    expect(queue.getStatus(job.jobId)).toBe("queued");
    const second = await claimJob(queue);
    expect(second.jobId).toBe(job.jobId);
    expect(second.attempt).toBe(2);
  });

  it("fails a job after the final nack", async () => {
    const nowMs = 1_000;
    const queue = createInMemoryQueueConsumer({
      now: () => new Date(nowMs),
      leaseTtlMs: 1_000,
      maxAttempts: 1,
      jobIdFactory: () => "job-1",
      leaseIdFactory: () => "lease-1",
    });
    const job = await enqueue(queue);
    const claim = await claimJob(queue);

    await queue.nack(
      {
        leaseId: claim.leaseId,
        jobId: claim.jobId,
        tenantId: claim.tenantId,
        workerId: claim.workerId,
        instanceId: claim.instanceId,
        attempt: claim.attempt,
        expiresAt: claim.expiresAt,
      },
      "final failure",
    );

    expect(queue.getStatus(job.jobId)).toBe("failed");
    expect(await queue.claim(workerA, tenantId)).toBeNull();
  });

  it("cancels a leased job and prevents further claims", async () => {
    const queue = createQueue();
    const job = await enqueue(queue);
    const claim = await claimJob(queue);

    await queue.cancel({
      leaseId: claim.leaseId,
      jobId: claim.jobId,
      tenantId: claim.tenantId,
      workerId: claim.workerId,
      instanceId: claim.instanceId,
      attempt: claim.attempt,
      expiresAt: claim.expiresAt,
    });

    expect(queue.getStatus(job.jobId)).toBe("cancelled");
    expect(await queue.claim(workerA, tenantId)).toBeNull();
  });

  it("rejects invalid lifecycle transitions", () => {
    expectTransitionError("queued", "completed");
    expectTransitionError("completed", "leased");
    expectTransitionError("failed", "queued");
    expectTransitionError("cancelled", "leased");
  });

  it("does not create duplicate logical jobs on duplicate delivery", async () => {
    const queue = createQueue();
    const first = await enqueue(queue);
    const second = await enqueue(queue);

    expect(second.jobId).toBe(first.jobId);
    expect(second.created).toBe(false);
    expect(queue.jobCount()).toBe(1);

    const claim = await claimJob(queue);
    expect(await queue.claim(workerB, tenantId)).toBeNull();

    await queue.ack({
      leaseId: claim.leaseId,
      jobId: claim.jobId,
      tenantId: claim.tenantId,
      workerId: claim.workerId,
      instanceId: claim.instanceId,
      attempt: claim.attempt,
      expiresAt: claim.expiresAt,
    });

    await expectQueueError(
      queue.ack({
        leaseId: claim.leaseId,
        jobId: claim.jobId,
        tenantId: claim.tenantId,
        workerId: claim.workerId,
        instanceId: claim.instanceId,
        attempt: claim.attempt,
        expiresAt: claim.expiresAt,
      }),
      "lease_not_found",
    );
  });

  it("does not claim another tenant's job", async () => {
    const queue = createQueue();
    await enqueue(queue);

    expect(await queue.claim(workerA, otherTenantId)).toBeNull();
    const claim = await claimJob(queue);
    expect(claim.tenantId).toBe(tenantId);
  });

  it("stores only reference fields and never raw PII", async () => {
    const queue = createQueue();
    const pii = "customer@example.com";
    const job = await queue.enqueue({
      jobType: "ai_extract",
      tenantId,
      payloadRef,
      idempotencyKey: "idem-pii",
      customerEmail: pii,
    } as never);
    const claim = await claimJob(queue);
    const serialized = JSON.stringify(queue.getJob(job.jobId));

    expect(serialized).not.toContain(pii);
    expect(JSON.stringify(claim)).not.toContain(pii);
    expect(Object.keys(queue.getJob(job.jobId) ?? {}).sort()).toEqual(
      ["attempt", "idempotencyKey", "jobId", "jobType", "payloadRef", "state", "tenantId"].sort(),
    );
  });
});
