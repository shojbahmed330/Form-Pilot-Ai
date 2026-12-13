import { randomUUID } from "node:crypto";
import type { JobType, WorkerPool } from "@formpilot/shared/job-token";
import type {
  JobClaim,
  JobConsumer,
  JobEnvelope,
  Lease,
  WorkerIdentity,
} from "@formpilot/shared/jobs";

// Test-only in-memory queue adapter. It is not a production queue and is not
// wired into the worker runtime. The envelope is a queue payload; production
// verification context must come from an authenticated API claim, not only
// from this envelope.

const JOB_TYPE_POOL: Record<JobType, WorkerPool> = {
  ai_extract: "ai",
  ai_map: "ai",
  submit: "browser",
};

export type QueueErrorCode =
  | "lease_not_found"
  | "lease_expired"
  | "job_not_leased"
  | "wrong_worker"
  | "wrong_instance"
  | "wrong_job"
  | "wrong_attempt"
  | "tenant_required"
  | "job_not_found";

export class QueueError extends Error {
  readonly code: QueueErrorCode;

  constructor(code: QueueErrorCode, message: string) {
    super(message);
    this.name = "QueueError";
    this.code = code;
  }
}

type JobStatus = "queued" | "leased" | "completed" | "failed" | "cancelled";

type JobState = {
  envelope: JobEnvelope;
  status: JobStatus;
  attempt: number;
  currentLeaseId: string | undefined;
  failureReason?: string;
};

type LeaseState = {
  lease: Lease;
  job: JobState;
};

export type InMemoryJobQueueOptions = {
  now?: () => Date;
  leaseTtlMs?: number;
  maxAttempts?: number;
  idFactory?: () => string;
};

export class InMemoryJobQueue implements JobConsumer {
  private readonly now: () => Date;
  private readonly leaseTtlMs: number;
  private readonly maxAttempts: number;
  private readonly idFactory: () => string;
  private readonly jobs = new Map<string, JobState>();
  private readonly queue: string[] = [];
  private readonly leases = new Map<string, LeaseState>();
  private readonly idempotency = new Map<string, string>();

  constructor(options: InMemoryJobQueueOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.leaseTtlMs = options.leaseTtlMs ?? 30_000;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.idFactory = options.idFactory ?? randomUUID;

    if (this.leaseTtlMs <= 0) {
      throw new Error("leaseTtlMs must be positive.");
    }

    if (this.maxAttempts < 1) {
      throw new Error("maxAttempts must be at least 1.");
    }
  }

  enqueue(envelope: JobEnvelope): { jobId: string; created: boolean } {
    const existingId = this.idempotency.get(envelope.idempotencyKey);

    if (existingId !== undefined) {
      return { jobId: existingId, created: false };
    }

    if (this.jobs.has(envelope.jobId)) {
      return { jobId: envelope.jobId, created: false };
    }

    this.jobs.set(envelope.jobId, {
      envelope,
      status: "queued",
      attempt: envelope.attempt,
      currentLeaseId: undefined,
    });
    this.queue.push(envelope.jobId);
    this.idempotency.set(envelope.idempotencyKey, envelope.jobId);

    return { jobId: envelope.jobId, created: true };
  }

  redeliver(jobId: string): boolean {
    const job = this.jobs.get(jobId);

    if (job === undefined || job.status !== "queued") {
      return false;
    }

    if (this.queue.includes(jobId)) {
      return false;
    }

    this.queue.push(jobId);
    return true;
  }

  async claim(worker: WorkerIdentity, tenantId: string): Promise<JobClaim | null> {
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

      if (job === undefined || job.status !== "queued" || job.currentLeaseId !== undefined) {
        continue;
      }

      if (JOB_TYPE_POOL[job.envelope.jobType] !== worker.pool) {
        this.queue.push(jobId);
        continue;
      }

      if (job.envelope.tenantId !== tenantId) {
        this.queue.push(jobId);
        continue;
      }

      const leaseId = this.idFactory();
      const expiresAt = new Date(this.now().getTime() + this.leaseTtlMs).toISOString();
      const lease: Lease = {
        leaseId,
        jobId,
        workerId: worker.workerId,
        instanceId: worker.instanceId,
        attempt: job.attempt,
        expiresAt,
      };

      job.status = "leased";
      job.currentLeaseId = leaseId;
      this.leases.set(leaseId, { lease, job });

      return buildClaim(job, lease, worker);
    }

    return null;
  }

  async heartbeat(lease: Lease): Promise<Lease> {
    const state = this.requireLease(lease);
    const expiresAt = new Date(this.now().getTime() + this.leaseTtlMs).toISOString();
    const renewed: Lease = { ...state.lease, expiresAt };
    state.lease = renewed;
    this.leases.set(lease.leaseId, state);

    return renewed;
  }

  async ack(lease: Lease): Promise<void> {
    const state = this.requireLease(lease);
    state.job.status = "completed";
    state.job.currentLeaseId = undefined;
    this.leases.delete(lease.leaseId);
  }

  async nack(lease: Lease, reason: string): Promise<void> {
    const state = this.requireLease(lease);
    state.job.currentLeaseId = undefined;
    this.leases.delete(lease.leaseId);

    if (state.job.attempt < this.maxAttempts) {
      state.job.attempt += 1;
      state.job.status = "queued";
      this.queue.push(state.job.envelope.jobId);
      return;
    }

    state.job.status = "failed";
    state.job.failureReason = reason;
  }

  async cancel(lease: Lease): Promise<void> {
    const state = this.requireLease(lease);
    state.job.status = "cancelled";
    state.job.currentLeaseId = undefined;
    this.leases.delete(lease.leaseId);
  }

  getStatus(jobId: string): JobStatus | undefined {
    return this.jobs.get(jobId)?.status;
  }

  pendingCount(): number {
    return this.queue.length;
  }

  private requireLease(lease: Lease): LeaseState {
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
      state.job.status !== "leased" ||
      state.job.currentLeaseId === undefined ||
      state.job.currentLeaseId !== lease.leaseId
    ) {
      throw new QueueError("job_not_leased", "Job is no longer leased by this lease.");
    }

    return state;
  }

  reapExpiredLeases(): void {
    const now = this.now().getTime();

    for (const [leaseId, state] of this.leases) {
      if (new Date(state.lease.expiresAt).getTime() > now) {
        continue;
      }

      this.leases.delete(leaseId);

      if (state.job.status !== "leased" || state.job.currentLeaseId !== leaseId) {
        continue;
      }

      state.job.currentLeaseId = undefined;

      if (state.job.attempt < this.maxAttempts) {
        state.job.attempt += 1;
        state.job.status = "queued";
        this.queue.push(state.job.envelope.jobId);
      } else {
        state.job.status = "failed";
      }
    }
  }
}

function buildClaim(job: JobState, lease: Lease, worker: WorkerIdentity): JobClaim {
  const claim: JobClaim = {
    jobId: job.envelope.jobId,
    tenantId: job.envelope.tenantId,
    customerId: job.envelope.customerId,
    applicationId: job.envelope.applicationId,
    jobType: job.envelope.jobType,
    attempt: job.attempt,
    authorizationVersion: job.envelope.authorizationVersion,
    workerPool: worker.pool,
    workerId: worker.workerId,
    instanceId: worker.instanceId,
    leaseId: lease.leaseId,
    idempotencyKey: job.envelope.idempotencyKey,
    expiresAt: lease.expiresAt,
  };

  if (job.envelope.documentVersionIds !== undefined) {
    claim.documentVersionIds = job.envelope.documentVersionIds;
  }

  if (job.envelope.formTemplateVersionId !== undefined) {
    claim.formTemplateVersionId = job.envelope.formTemplateVersionId;
  }

  if (job.envelope.snapshotId !== undefined) {
    claim.snapshotId = job.envelope.snapshotId;
  }

  if (job.envelope.snapshotHash !== undefined) {
    claim.snapshotHash = job.envelope.snapshotHash;
  }

  if (job.envelope.integrationId !== undefined) {
    claim.integrationId = job.envelope.integrationId;
  }

  if (job.envelope.approvals !== undefined) {
    claim.approvals = job.envelope.approvals;
  }

  return claim;
}

export function createInMemoryJobQueue(options: InMemoryJobQueueOptions = {}): InMemoryJobQueue {
  return new InMemoryJobQueue(options);
}
