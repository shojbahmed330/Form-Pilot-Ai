import { randomUUID } from "node:crypto";
import {
  QueueError,
  type EnqueueJobRequest,
  type EnqueuedJob,
  type QueueProducer,
} from "@formpilot/shared/jobs";

type StoredJob = Omit<EnqueuedJob, "created">;

export type InMemoryQueueProducerOptions = {
  idFactory?: () => string;
};

/**
 * Test-only producer adapter. It is single-process and non-durable; it does not
 * claim cross-process or restart idempotency.
 */
export class InMemoryQueueProducer implements QueueProducer {
  private readonly idFactory: () => string;
  private readonly jobs = new Map<string, StoredJob>();
  private readonly idempotency = new Map<string, { jobId: string; fingerprint: string }>();

  constructor(options: InMemoryQueueProducerOptions = {}) {
    this.idFactory = options.idFactory ?? randomUUID;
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

      return { ...job, created: false };
    }

    const job: StoredJob = {
      jobId: this.idFactory(),
      jobType: request.jobType,
      tenantId: request.tenantId,
      payloadRef: request.payloadRef,
      idempotencyKey: request.idempotencyKey,
      state: "queued",
    };

    this.jobs.set(job.jobId, job);
    this.idempotency.set(key, { jobId: job.jobId, fingerprint });

    return { ...job, created: true };
  }

  getJob(jobId: string): EnqueuedJob | undefined {
    const job = this.jobs.get(jobId);
    return job === undefined ? undefined : { ...job, created: false };
  }

  listJobs(): EnqueuedJob[] {
    return [...this.jobs.values()].map((job) => ({ ...job, created: false }));
  }

  jobCount(): number {
    return this.jobs.size;
  }
}
