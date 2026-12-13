import {
  asCustomerId,
  asDeletionJobId,
  asDeletionRequestId,
  asShopId,
  asTenantId,
  type CustomerId,
  type DeletionJobId,
  type DeletionRequestId,
  type ShopId,
  type TenantId,
} from "./domain-ids.js";
import {
  requireBoolean,
  requireEnum,
  requireHex64,
  requireIsoDate,
  requirePositiveInteger,
  requireRecord,
  requireString,
} from "./domain-validation.js";

export const CUSTOMER_DELETION_STATES = [
  "requested",
  "access_revoked",
  "processing",
  "storage_cleanup_pending",
  "database_cleanup_pending",
  "backup_expiration_pending",
  "verification_pending",
  "completed",
  "failed",
  "requires_attention",
] as const;
export type CustomerDeletionState = (typeof CUSTOMER_DELETION_STATES)[number];

export const DELETION_STEP_NAMES = [
  "access_revocation",
  "auth_deletion",
  "storage_cleanup",
  "database_cleanup",
  "backup_expiration",
  "verification",
] as const;
export type DeletionStepName = (typeof DELETION_STEP_NAMES)[number];

/**
 * Execution order is fixed so access is revoked before any destructive step and
 * verification is always last.
 */
export const DELETION_STEP_ORDER: readonly DeletionStepName[] = DELETION_STEP_NAMES;

export const DELETION_STEP_STATUSES = [
  "pending",
  "running",
  "completed",
  "failed",
  "requires_attention",
] as const;
export type DeletionStepStatus = (typeof DELETION_STEP_STATUSES)[number];

export const DELETION_VERIFICATION_STATUSES = ["pending", "verified", "failed"] as const;
export type DeletionVerificationStatus = (typeof DELETION_VERIFICATION_STATUSES)[number];

export const DELETION_BACKUP_STATUSES = [
  "pending",
  "provider_expiry_unverified",
  "verified",
  "not_guaranteed",
] as const;
export type DeletionBackupStatus = (typeof DELETION_BACKUP_STATUSES)[number];

export const DELETION_DEADLINE_DAYS = 7;
export const DELETION_DEADLINE_MS = DELETION_DEADLINE_DAYS * 24 * 60 * 60 * 1000;

export type CustomerDeletionRequest = {
  requestId: DeletionRequestId;
  customerId: CustomerId;
  initiatedBy: "customer" | "system";
  initiatingTenantId?: TenantId;
  initiatingShopId?: ShopId;
  state: CustomerDeletionState;
  requestedAt: string;
  deadlineAt: string;
  deadlineBreachedAt?: string;
  completedAt?: string;
  failureCode?: string;
  verificationStatus: DeletionVerificationStatus;
  backupStatus: DeletionBackupStatus;
};

export type CustomerDeletionJob = {
  jobId: DeletionJobId;
  requestId: DeletionRequestId;
  customerId: CustomerId;
  state: CustomerDeletionState;
  attempt: number;
  maxAttempts: number;
  nextAttemptAt: string;
  leaseOwner?: string;
  leaseExpiresAt?: string;
  lastErrorCode?: string;
  createdAt: string;
  updatedAt: string;
};

export type CustomerDeletionStep = {
  requestId: DeletionRequestId;
  step: DeletionStepName;
  status: DeletionStepStatus;
  attempt: number;
  lastErrorCode?: string;
  updatedAt: string;
};

/**
 * Minimal completion record. It intentionally stores a keyed hash of the
 * customer identifier instead of the raw identifier or any profile data.
 */
export type CustomerDeletionTombstone = {
  requestId: DeletionRequestId;
  customerReferenceHash: string;
  completedAt: string;
  verificationStatus: DeletionVerificationStatus;
  backupStatus: DeletionBackupStatus;
  deadlineBreached: boolean;
};

export type DeletionRetryPolicy = {
  baseDelayMs: number;
  maxDelayMs: number;
};

export type StorageVersioningStatus = "disabled" | "enabled" | "suspended" | "unknown";

export type BackupRetentionPolicy = {
  dailyBackupRetentionDays: number;
  pitrEnabled: boolean;
  pitrRetentionDays?: number;
  storageVersioning: StorageVersioningStatus;
  managedBackupSelectiveDelete: boolean;
};

export type BackupDeletionGuarantee = {
  status: "guaranteed" | "conditional" | "not_guaranteed";
  reasons: string[];
  effectiveRetentionDays: number;
  earliestPhysicalExpiryAt?: string;
};

export const CUSTOMER_DELETION_TRANSITIONS: Record<
  CustomerDeletionState,
  readonly CustomerDeletionState[]
> = {
  requested: ["access_revoked", "requires_attention", "failed"],
  access_revoked: ["processing", "requires_attention", "failed"],
  processing: ["storage_cleanup_pending", "requires_attention", "failed"],
  storage_cleanup_pending: ["database_cleanup_pending", "requires_attention", "failed"],
  database_cleanup_pending: [
    "backup_expiration_pending",
    "verification_pending",
    "requires_attention",
    "failed",
  ],
  backup_expiration_pending: ["verification_pending", "requires_attention", "failed"],
  verification_pending: ["completed", "requires_attention", "failed"],
  completed: [],
  failed: ["processing"],
  requires_attention: ["processing", "failed"],
};

export const TERMINAL_DELETION_STATES: readonly CustomerDeletionState[] = ["completed", "failed"];

export class DeletionTransitionError extends Error {
  readonly from: CustomerDeletionState;
  readonly to: CustomerDeletionState;

  constructor(from: CustomerDeletionState, to: CustomerDeletionState) {
    super(`Invalid customer deletion transition from ${from} to ${to}.`);
    this.name = "DeletionTransitionError";
    this.from = from;
    this.to = to;
  }
}

export function canTransitionDeletionState(
  from: CustomerDeletionState,
  to: CustomerDeletionState,
): boolean {
  return CUSTOMER_DELETION_TRANSITIONS[from].includes(to);
}

export function assertDeletionTransition(
  from: CustomerDeletionState,
  to: CustomerDeletionState,
): void {
  if (!canTransitionDeletionState(from, to)) {
    throw new DeletionTransitionError(from, to);
  }
}

export function isTerminalDeletionState(state: CustomerDeletionState): boolean {
  return TERMINAL_DELETION_STATES.includes(state);
}

export function computeDeletionDeadline(requestedAt: string | Date): string {
  const requested = requestedAt instanceof Date ? requestedAt : new Date(requestedAt);

  if (!Number.isFinite(requested.getTime())) {
    throw new Error("Deletion requestedAt must be a valid timestamp.");
  }

  return new Date(requested.getTime() + DELETION_DEADLINE_MS).toISOString();
}

export function assertDeletionDeadline(requestedAt: string, deadlineAt: string): void {
  const requested = Date.parse(requestedAt);
  const deadline = Date.parse(deadlineAt);

  if (!Number.isFinite(requested) || !Number.isFinite(deadline)) {
    throw new Error("Deletion timestamps must be valid ISO timestamps.");
  }

  if (deadline <= requested) {
    throw new Error("Deletion deadlineAt must be after requestedAt.");
  }

  if (deadline - requested > DELETION_DEADLINE_MS) {
    throw new Error("Deletion deadlineAt must not exceed the seven-calendar-day maximum.");
  }
}

export function isDeletionOverdue(deadlineAt: string, now: Date = new Date()): boolean {
  return Date.parse(deadlineAt) <= now.getTime();
}

export function computeRetryDelayMs(attempt: number, policy: DeletionRetryPolicy): number {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new Error("Deletion retry attempt must be a positive integer.");
  }

  if (
    !Number.isInteger(policy.baseDelayMs) ||
    policy.baseDelayMs < 1 ||
    !Number.isInteger(policy.maxDelayMs) ||
    policy.maxDelayMs < policy.baseDelayMs
  ) {
    throw new Error("Deletion retry policy requires positive, ordered delay bounds.");
  }

  const exponential = policy.baseDelayMs * 2 ** Math.min(attempt - 1, 30);

  return Math.min(exponential, policy.maxDelayMs);
}

export function computeNextAttemptAt(
  now: Date,
  attempt: number,
  policy: DeletionRetryPolicy,
): string {
  return new Date(now.getTime() + computeRetryDelayMs(attempt, policy)).toISOString();
}

/**
 * Any existing deletion request blocks new customer access, including
 * `requires_attention` and `failed` requests where data still exists.
 */
export function isCustomerAccessBlocked(state: CustomerDeletionState | undefined): boolean {
  return state !== undefined;
}

export function deletionIdempotencyKey(customerId: CustomerId): string {
  return `customer-deletion:${customerId}`;
}

/**
 * Supabase managed backups are not selectively deletable per customer. Even a
 * seven-day retention window is provider-controlled and cannot be verified by
 * this application. This function never upgrades a conditional result to a
 * guarantee.
 */
export function evaluateBackupDeletionGuarantee(
  policy: BackupRetentionPolicy,
  requestedAt: string,
  deadlineAt: string,
): BackupDeletionGuarantee {
  const requested = Date.parse(requestedAt);
  const deadline = Date.parse(deadlineAt);

  if (!Number.isFinite(requested) || !Number.isFinite(deadline)) {
    throw new Error("Backup guarantee inputs require valid ISO timestamps.");
  }

  const dailyRetention = policy.dailyBackupRetentionDays;
  const pitrRetention = policy.pitrEnabled ? (policy.pitrRetentionDays ?? 0) : 0;

  if (
    !Number.isInteger(dailyRetention) ||
    dailyRetention < 0 ||
    !Number.isInteger(pitrRetention) ||
    pitrRetention < 0
  ) {
    throw new Error("Backup retention days must be non-negative integers.");
  }

  const effectiveRetentionDays = Math.max(dailyRetention, pitrRetention);
  const reasons: string[] = [];

  if (policy.storageVersioning !== "disabled") {
    reasons.push("storage_object_versioning_may_retain_prior_versions");
  }

  if (effectiveRetentionDays > DELETION_DEADLINE_DAYS) {
    reasons.push("backup_retention_exceeds_seven_days");
  }

  if (policy.storageVersioning !== "disabled" || effectiveRetentionDays > DELETION_DEADLINE_DAYS) {
    return {
      status: "not_guaranteed",
      reasons,
      effectiveRetentionDays,
    };
  }

  const earliestPhysicalExpiryAt = new Date(
    requested + effectiveRetentionDays * 24 * 60 * 60 * 1000,
  ).toISOString();

  if (policy.managedBackupSelectiveDelete) {
    return {
      status: "guaranteed",
      reasons,
      effectiveRetentionDays,
      earliestPhysicalExpiryAt,
    };
  }

  reasons.push("managed_backup_expiry_is_provider_controlled");

  if (Date.parse(earliestPhysicalExpiryAt) > deadline) {
    reasons.push("provider_backup_expiry_falls_after_deadline");

    return {
      status: "not_guaranteed",
      reasons,
      effectiveRetentionDays,
      earliestPhysicalExpiryAt,
    };
  }

  return {
    status: "conditional",
    reasons,
    effectiveRetentionDays,
    earliestPhysicalExpiryAt,
  };
}

export function validateCustomerDeletionRequest(input: unknown): CustomerDeletionRequest {
  const record = requireRecord(input, "Customer deletion request");
  const requestedAt = requireIsoDate(record.requestedAt, "Deletion requestedAt");
  const deadlineAt = requireIsoDate(record.deadlineAt, "Deletion deadlineAt");
  assertDeletionDeadline(requestedAt, deadlineAt);

  const request: CustomerDeletionRequest = {
    requestId: asDeletionRequestId(requireString(record.requestId, "Deletion request ID")),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    initiatedBy: requireEnum(
      record.initiatedBy,
      ["customer", "system"] as const,
      "Deletion initiatedBy",
    ),
    state: requireEnum(record.state, CUSTOMER_DELETION_STATES, "Deletion state"),
    requestedAt,
    deadlineAt,
    verificationStatus: requireEnum(
      record.verificationStatus,
      DELETION_VERIFICATION_STATUSES,
      "Deletion verification status",
    ),
    backupStatus: requireEnum(
      record.backupStatus,
      DELETION_BACKUP_STATUSES,
      "Deletion backup status",
    ),
  };

  if (record.initiatingTenantId !== undefined) {
    request.initiatingTenantId = asTenantId(requireString(record.initiatingTenantId, "Tenant ID"));
  }

  if (record.initiatingShopId !== undefined) {
    request.initiatingShopId = asShopId(requireString(record.initiatingShopId, "Shop ID"));
  }

  if (record.deadlineBreachedAt !== undefined) {
    request.deadlineBreachedAt = requireIsoDate(
      record.deadlineBreachedAt,
      "Deletion deadlineBreachedAt",
    );
  }

  if (record.completedAt !== undefined) {
    request.completedAt = requireIsoDate(record.completedAt, "Deletion completedAt");
  }

  if (record.failureCode !== undefined) {
    request.failureCode = requireString(record.failureCode, "Deletion failure code");
  }

  return request;
}

export function validateCustomerDeletionJob(input: unknown): CustomerDeletionJob {
  const record = requireRecord(input, "Customer deletion job");
  const job: CustomerDeletionJob = {
    jobId: asDeletionJobId(requireString(record.jobId, "Deletion job ID")),
    requestId: asDeletionRequestId(requireString(record.requestId, "Deletion request ID")),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    state: requireEnum(record.state, CUSTOMER_DELETION_STATES, "Deletion job state"),
    attempt: requirePositiveInteger(record.attempt, "Deletion attempt"),
    maxAttempts: requirePositiveInteger(record.maxAttempts, "Deletion maxAttempts"),
    nextAttemptAt: requireIsoDate(record.nextAttemptAt, "Deletion nextAttemptAt"),
    createdAt: requireIsoDate(record.createdAt, "Deletion job createdAt"),
    updatedAt: requireIsoDate(record.updatedAt, "Deletion job updatedAt"),
  };

  if (record.leaseOwner !== undefined) {
    job.leaseOwner = requireString(record.leaseOwner, "Deletion lease owner");
  }

  if (record.leaseExpiresAt !== undefined) {
    job.leaseExpiresAt = requireIsoDate(record.leaseExpiresAt, "Deletion lease expiry");
  }

  if (record.lastErrorCode !== undefined) {
    job.lastErrorCode = requireString(record.lastErrorCode, "Deletion last error code");
  }

  return job;
}

export function validateCustomerDeletionStep(input: unknown): CustomerDeletionStep {
  const record = requireRecord(input, "Customer deletion step");
  const step: CustomerDeletionStep = {
    requestId: asDeletionRequestId(requireString(record.requestId, "Deletion request ID")),
    step: requireEnum(record.step, DELETION_STEP_NAMES, "Deletion step"),
    status: requireEnum(record.status, DELETION_STEP_STATUSES, "Deletion step status"),
    attempt: requirePositiveInteger(record.attempt, "Deletion step attempt"),
    updatedAt: requireIsoDate(record.updatedAt, "Deletion step updatedAt"),
  };

  if (record.lastErrorCode !== undefined) {
    step.lastErrorCode = requireString(record.lastErrorCode, "Deletion step error code");
  }

  return step;
}

export function validateCustomerDeletionTombstone(input: unknown): CustomerDeletionTombstone {
  const record = requireRecord(input, "Customer deletion tombstone");

  return {
    requestId: asDeletionRequestId(requireString(record.requestId, "Deletion request ID")),
    customerReferenceHash: requireHex64(
      record.customerReferenceHash,
      "Deletion customer reference hash",
    ),
    completedAt: requireIsoDate(record.completedAt, "Deletion completedAt"),
    verificationStatus: requireEnum(
      record.verificationStatus,
      DELETION_VERIFICATION_STATUSES,
      "Deletion verification status",
    ),
    backupStatus: requireEnum(
      record.backupStatus,
      DELETION_BACKUP_STATUSES,
      "Deletion backup status",
    ),
    deadlineBreached: requireBoolean(record.deadlineBreached, "Deletion deadlineBreached"),
  };
}
