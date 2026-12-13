import { randomUUID } from "node:crypto";
import { JOB_TYPE_POOL } from "@formpilot/shared/job-token";
import {
  QueueError,
  type EnqueueJobRequest,
  type EnqueuedJob,
  type QueueClaim,
  type QueueConsumer,
  type QueueJobState,
  type QueueLease,
  type QueueProducer,
  type WorkerIdentity,
} from "@formpilot/shared/jobs";
import { assertQueueJobTransition } from "../queue/consumer.js";

type StoredJob = {
  jobId: string;
  jobType: EnqueueJobRequest["jobType"];
  tenantId: string;
  payloadRef: string;
  idempotencyKey: string;
  state: QueueJobState;
  attempt: number;
  currentLeaseId: string | undefined;
  failureReason: string | undefined;
};

type LeaseState = {
  lease: QueueLease;
  job: StoredJob;
};

export type InMemoryQueueConsumerOptions = {
  now?: () => Date;
  leaseTtlMs?: number;
  maxAttempts?: number;
  jobIdFactory?: () => string;
  leaseIdFactory?: () => string;
};

/**
 * Test-only producer/consumer adapter. It is single-process and non-durable.
 * It does not claim cross-process or restart idempotency.
 */
export class InMemoryQueueConsumer implements QueueProducer, QueueConsumer {
  private readonly now: () => Date;
  private readonly leaseTtlMs: number;
  private readonly maxAttempts: number;
  private readonly jobIdFactory: () => string;
  private readonly leaseIdFactory: () => string;
  private readonly jobs = new Map<string, StoredJob>();
  private readonly queue: string[] = [];
  private readonly leases = new Map<string, LeaseState>();
  private readonly idempotency = new Map<string, { jobId: string; fingerprint: string }>();

  constructor(options: InMemoryQueueConsumerOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.leaseTtlMs = options.leaseTtlMs ?? 30_000;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.jobIdFactory = options.jobIdFactory ?? randomUUID;
    this.leaseIdFactory = options.leaseIdFactory ?? randomUUID;

    if (this.leaseTtlMs <= 0) {
      throw new Error("leaseTtlMs must be positive.");
    }

    if (this.maxAttempts < 1) {
      throw new Error("maxAttempts must be at least 1.");
    }
  }

  async enqueue(request: EnqueueJobRequest): Promise<EnqueuedJob> {
    const key = `${request.tenantId}\u0000${request.idempotencyKey}`;
    const fingerprint = JSON.stringify([request.jobType, request.tenantId, request.payloadRef]);
    const existing = this.idempotency.get(key);

    if (existing !== undefined) {
      if (existing.fingerprint !== fingerprint) {
        throw new QueueError(
          "idempotency_conflict",
          "Idempotency key was reused for a different logical request.",
        );
      }

      const job = this.jobs.get(existing.jobId);

      if (job === undefined) {
        throw new QueueError("job_not_found", "Idempotent job record was not found.");
      }

      return toEnqueuedJob(job, false);
    }

    const job: StoredJob = {
      jobId: this.jobIdFactory(),
      jobType: request.jobType,
      tenantId: request.tenantId,
      payloadRef: request.payloadRef,
      idempotencyKey: request.idempotencyKey,
      state: "queued",
      attempt: 1,
      currentLeaseId: undefined,
      failureReason: undefined,
    };

    this.jobs.set(job.jobId, job);
    this.queue.push(job.jobId);
    this.idempotency.set(key, { jobId: job.jobId, fingerprint });

    return toEnqueuedJob(job, true);
  }

  async claim(worker: WorkerIdentity, tenantId: string): Promise<QueueClaim | null> {
    if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
      throw new QueueError("tenant_required", "A trusted tenant scope is required to claim jobs.");
    }

    this.reapExpiredLeases();

    const candidates = this.queue.length;

    for (let index = 0; index < candidates; index += 1) {
      const jobId = this.queue.shift();

      if (jobId === undefined) {
        return null;
      }

      const job = this.jobs.get(jobId);

      if (job === undefined || job.state !== "queued" || job.currentLeaseId !== undefined) {
        continue;
      }

      if (JOB_TYPE_POOL[job.jobType] !== worker.pool) {
        this.queue.push(jobId);
        continue;
      }

      if (job.tenantId !== tenantId) {
        this.queue.push(jobId);
        continue;
      }

      assertQueueJobTransition("queued", "leased");

      const lease: QueueLease = {
        leaseId: this.leaseIdFactory(),
        jobId,
        tenantId,
        workerId: worker.workerId,
        instanceId: worker.instanceId,
        attempt: job.attempt,
        expiresAt: new Date(this.now().getTime() + this.leaseTtlMs).toISOString(),
      };

      job.state = "leased";
      job.currentLeaseId = lease.leaseId;
      this.leases.set(lease.leaseId, { lease, job });

      return toClaim(job, lease);
    }

    return null;
  }

  async heartbeat(lease: QueueLease): Promise<QueueLease> {
    const state = this.requireLease(lease);
    const renewed: QueueLease = {
      ...state.lease,
      expiresAt: new Date(this.now().getTime() + this.leaseTtlMs).toISOString(),
    };
    state.lease = renewed;
    this.leases.set(renewed.leaseId, state);

    return renewed;
  }

  async ack(lease: QueueLease): Promise<void> {
    const state = this.requireLease(lease);
    assertQueueJobTransition("leased", "completed");
    state.job.state = "completed";
    state.job.currentLeaseId = undefined;
    this.leases.delete(lease.leaseId);
  }

  async nack(lease: QueueLease, reason: string): Promise<void> {
    const state = this.requireLease(lease);
    state.job.currentLeaseId = undefined;
    this.leases.delete(lease.leaseId);

    if (state.job.attempt < this.maxAttempts) {
      assertQueueJobTransition("leased", "queued");
      state.job.attempt += 1;
      state.job.state = "queued";
      this.queue.push(state.job.jobId);
      return;
    }

    assertQueueJobTransition("leased", "failed");
    state.job.state = "failed";
    state.job.failureReason = reason;
  }

  async cancel(lease: QueueLease): Promise<void> {
    const state = this.requireLease(lease);
    assertQueueJobTransition("leased", "cancelled");
    state.job.state = "cancelled";
    state.job.currentLeaseId = undefined;
    this.leases.delete(lease.leaseId);
  }

  getStatus(jobId: string): QueueJobState | undefined {
    return this.jobs.get(jobId)?.state;
  }

  getJob(jobId: string): Omit<StoredJob, "currentLeaseId" | "failureReason"> | undefined {
    const job = this.jobs.get(jobId);

    if (job === undefined) {
      return undefined;
    }

    return {
      jobId: job.jobId,
      jobType: job.jobType,
      tenantId: job.tenantId,
      payloadRef: job.payloadRef,
      idempotencyKey: job.idempotencyKey,
      state: job.state,
      attempt: job.attempt,
    };
  }

  jobCount(): number {
    return this.jobs.size;
  }

  pendingCount(): number {
    return this.queue.length;
  }

  reapExpiredLeases(): void {
    const now = this.now().getTime();

    for (const [leaseId, state] of this.leases) {
      if (new Date(state.lease.expiresAt).getTime() > now) {
        continue;
      }

      this.leases.delete(leaseId);

      if (state.job.state !== "leased" || state.job.currentLeaseId !== leaseId) {
        continue;
      }

      state.job.currentLeaseId = undefined;

      if (state.job.attempt < this.maxAttempts) {
        assertQueueJobTransition("leased", "queued");
        state.job.attempt += 1;
        state.job.state = "queued";
        this.queue.push(state.job.jobId);
      } else {
        assertQueueJobTransition("leased", "failed");
        state.job.state = "failed";
      }
    }
  }

  private requireLease(lease: QueueLease): LeaseState {
    const state = this.leases.get(lease.leaseId);

    if (state === undefined) {
      throw new QueueError("lease_not_found", "Job lease was not found.");
    }

    if (state.lease.workerId !== lease.workerId) {
      throw new QueueError("wrong_worker", "Job lease belongs to a different worker.");
    }

    if (state.lease.instanceId !== lease.instanceId) {
      throw new QueueError("wrong_instance", "Job lease belongs to a different worker instance.");
    }

    if (state.lease.jobId !== lease.jobId) {
      throw new QueueError("wrong_job", "Job lease belongs to a different job.");
    }

    if (state.lease.attempt !== lease.attempt) {
      throw new QueueError("wrong_attempt", "Job lease attempt does not match.");
    }

    if (new Date(state.lease.expiresAt).getTime() <= this.now().getTime()) {
      throw new QueueError("lease_expired", "Job lease has expired.");
    }

    if (
      state.job.state !== "leased" ||
      state.job.currentLeaseId === undefined ||
      state.job.currentLeaseId !== lease.leaseId
    ) {
      throw new QueueError("job_not_leased", "Job is no longer leased by this lease.");
    }

    return state;
  }
}

function toEnqueuedJob(job: StoredJob, created: boolean): EnqueuedJob {
  return {
    jobId: job.jobId,
    jobType: job.jobType,
    tenantId: job.tenantId,
    payloadRef: job.payloadRef,
    idempotencyKey: job.idempotencyKey,
    state: job.state,
    created,
  };
}

function toClaim(job: StoredJob, lease: QueueLease): QueueClaim {
  return {
    jobId: job.jobId,
    jobType: job.jobType,
    tenantId: job.tenantId,
    payloadRef: job.payloadRef,
    idempotencyKey: job.idempotencyKey,
    attempt: job.attempt,
    leaseId: lease.leaseId,
    workerId: lease.workerId,
    instanceId: lease.instanceId,
    expiresAt: lease.expiresAt,
  };
}

export function createInMemoryQueueConsumer(
  options: InMemoryQueueConsumerOptions = {},
): InMemoryQueueConsumer {
  return new InMemoryQueueConsumer(options);
}
