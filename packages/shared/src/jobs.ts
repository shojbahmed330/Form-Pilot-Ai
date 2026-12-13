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
