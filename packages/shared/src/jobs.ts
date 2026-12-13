import type { JobApproval, JobType, WorkerPool } from "./job-token.js";

export type WorkerIdentity = {
  workerId: string;
  pool: WorkerPool;
  instanceId: string;
  version: string;
};

/**
 * Untrusted queue payload. Never treat this as authenticated execution context.
 */
export type JobEnvelope = {
  jobId: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  jobType: JobType;
  attempt: number;
  authorizationVersion: number;
  idempotencyKey: string;
  enqueuedAt: string;
  documentVersionIds?: string[];
  formTemplateVersionId?: string;
  snapshotId?: string;
  snapshotHash?: string;
  integrationId?: string;
  approvals?: JobApproval[];
};

/**
 * Authenticated execution context data supplied by the API boundary.
 *
 * The worker trusts only a context object issued by the authenticated-context
 * boundary; this plain data type is not itself proof of authentication.
 */
export type AuthenticatedJobContextData = {
  jobId: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  jobType: JobType;
  attempt: number;
  authorizationVersion: number;
  workerPool: WorkerPool;
  workerId: string;
  instanceId: string;
  leaseId: string;
  documentVersionIds?: string[];
  formTemplateVersionId?: string;
  snapshotId?: string;
  snapshotHash?: string;
  integrationId?: string;
  approvals?: JobApproval[];
};

/**
 * Untrusted queue claim. It is not an authenticated execution context and
 * must not be passed directly to token verification.
 */
export type JobClaim = {
  jobId: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  jobType: JobType;
  attempt: number;
  authorizationVersion: number;
  workerPool: WorkerPool;
  workerId: string;
  instanceId: string;
  leaseId: string;
  idempotencyKey: string;
  expiresAt: string;
  documentVersionIds?: string[];
  formTemplateVersionId?: string;
  snapshotId?: string;
  snapshotHash?: string;
  integrationId?: string;
  approvals?: JobApproval[];
};

/**
 * Boundary for loading authenticated execution context from the API.
 *
 * No implementation is provided in Gate 3.
 */
export type AuthenticatedContextProvider = {
  load(input: {
    jobId: string;
    tenantId: string;
    workerId: string;
    instanceId: string;
    leaseId: string;
  }): Promise<AuthenticatedJobContextData>;
};

export type Lease = {
  leaseId: string;
  jobId: string;
  workerId: string;
  instanceId: string;
  attempt: number;
  expiresAt: string;
};

export type JobConsumer = {
  claim(worker: WorkerIdentity, tenantId: string): Promise<JobClaim | null>;
  heartbeat(lease: Lease): Promise<Lease>;
  ack(lease: Lease): Promise<void>;
  nack(lease: Lease, reason: string): Promise<void>;
  cancel(lease: Lease): Promise<void>;
};

export const QUEUE_JOB_STATES = ["queued", "leased", "completed", "failed", "cancelled"] as const;
export type QueueJobState = (typeof QUEUE_JOB_STATES)[number];

/**
 * Minimal producer request. A payload reference must identify stored data; it
 * must never contain raw customer PII.
 */
export type EnqueueJobRequest = {
  jobType: JobType;
  tenantId: string;
  payloadRef: string;
  idempotencyKey: string;
};

export type EnqueuedJob = {
  jobId: string;
  jobType: JobType;
  tenantId: string;
  payloadRef: string;
  idempotencyKey: string;
  state: QueueJobState;
  created: boolean;
};

export type QueueLease = {
  leaseId: string;
  jobId: string;
  tenantId: string;
  workerId: string;
  instanceId: string;
  attempt: number;
  expiresAt: string;
};

/**
 * Untrusted queue claim. It is not an authenticated execution context.
 */
export type QueueClaim = {
  jobId: string;
  jobType: JobType;
  tenantId: string;
  payloadRef: string;
  idempotencyKey: string;
  attempt: number;
  leaseId: string;
  workerId: string;
  instanceId: string;
  expiresAt: string;
};

export type QueueProducer = {
  enqueue(request: EnqueueJobRequest): Promise<EnqueuedJob>;
};

export type QueueConsumer = {
  claim(worker: WorkerIdentity, tenantId: string): Promise<QueueClaim | null>;
  heartbeat(lease: QueueLease): Promise<QueueLease>;
  ack(lease: QueueLease): Promise<void>;
  nack(lease: QueueLease, reason: string): Promise<void>;
  cancel(lease: QueueLease): Promise<void>;
};

export type QueueErrorCode =
  | "invalid_request"
  | "invalid_job_type"
  | "invalid_tenant"
  | "invalid_payload_ref"
  | "invalid_idempotency_key"
  | "idempotency_conflict"
  | "tenant_required"
  | "job_not_found"
  | "lease_not_found"
  | "lease_expired"
  | "wrong_worker"
  | "wrong_instance"
  | "wrong_job"
  | "wrong_attempt"
  | "job_not_leased"
  | "invalid_transition";

export class QueueError extends Error {
  readonly code: QueueErrorCode;

  constructor(code: QueueErrorCode, message: string) {
    super(message);
    this.name = "QueueError";
    this.code = code;
  }
}
