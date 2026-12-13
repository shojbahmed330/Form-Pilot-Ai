import type {
  CustomerDeletionJob,
  CustomerDeletionRequest,
  CustomerDeletionStep,
  CustomerDeletionTombstone,
  DeletionBackupStatus,
  DeletionRetryPolicy,
  DeletionStepName,
  DeletionStepStatus,
  DeletionVerificationStatus,
  StorageVersioningStatus,
} from "@formpilot/shared/customer-deletion";
import type { CustomerId, DeletionRequestId } from "@formpilot/shared/domain-ids";

export type DeletionClock = {
  now(): Date;
};

export type CreateDeletionRequestInput = {
  request: CustomerDeletionRequest;
  job: CustomerDeletionJob;
  steps: CustomerDeletionStep[];
  idempotencyKey: string;
};

export type CreateDeletionRequestResult = {
  request: CustomerDeletionRequest;
  job: CustomerDeletionJob;
  created: boolean;
};

export type DeletionRequestPatch = {
  state?: CustomerDeletionRequest["state"];
  verificationStatus?: DeletionVerificationStatus;
  backupStatus?: DeletionBackupStatus;
  completedAt?: string;
  failureCode?: string;
  deadlineBreachedAt?: string;
};

export type StorageTargetStatus = "pending" | "deleted" | "absent" | "failed";

export type StorageTarget = {
  targetId: string;
  requestId: DeletionRequestId;
  bucket: string;
  objectPath: string;
  status: StorageTargetStatus;
  attempt: number;
  lastErrorCode?: string;
};

export type StorageTargetSeed = {
  bucket: string;
  objectPath: string;
};

export type DeletionAuditEvent = {
  requestId: DeletionRequestId;
  customerReferenceHash: string;
  event: string;
  occurredAt: string;
  step?: DeletionStepName;
  detailCode?: string;
};

export type StepPatch = {
  status: DeletionStepStatus;
  attempt?: number;
  lastErrorCode?: string;
  updatedAt?: string;
};

/**
 * Durable orchestration state. Implementations must enforce one job per request
 * and lease-based concurrency; this interface is not a queue.
 */
export interface DeletionStore {
  createRequest(input: CreateDeletionRequestInput): Promise<CreateDeletionRequestResult>;
  findRequestByCustomer(customerId: CustomerId): Promise<CustomerDeletionRequest | undefined>;
  getRequest(requestId: DeletionRequestId): Promise<CustomerDeletionRequest | undefined>;
  updateRequest(
    requestId: DeletionRequestId,
    patch: DeletionRequestPatch,
  ): Promise<CustomerDeletionRequest>;
  getJob(requestId: DeletionRequestId): Promise<CustomerDeletionJob | undefined>;
  claimNextJob(input: {
    workerId: string;
    now: Date;
    leaseMs: number;
  }): Promise<CustomerDeletionJob | undefined>;
  renewJobLease(input: {
    jobId: CustomerDeletionJob["jobId"];
    workerId: string;
    now: Date;
    leaseMs: number;
  }): Promise<boolean>;
  releaseJob(input: {
    jobId: CustomerDeletionJob["jobId"];
    workerId: string;
    now: Date;
    attempt: number;
    nextAttemptAt: string;
    state: CustomerDeletionRequest["state"];
    lastErrorCode?: string;
    completedAt?: string;
  }): Promise<void>;
  getSteps(requestId: DeletionRequestId): Promise<CustomerDeletionStep[]>;
  setStep(
    requestId: DeletionRequestId,
    step: DeletionStepName,
    patch: StepPatch,
  ): Promise<CustomerDeletionStep>;
  upsertStorageTargets(
    requestId: DeletionRequestId,
    seeds: readonly StorageTargetSeed[],
  ): Promise<StorageTarget[]>;
  listStorageTargets(
    requestId: DeletionRequestId,
    statuses?: readonly StorageTargetStatus[],
  ): Promise<StorageTarget[]>;
  markStorageTarget(input: {
    targetId: string;
    status: StorageTargetStatus;
    attempt: number;
    lastErrorCode?: string;
  }): Promise<void>;
  recordAudit(event: DeletionAuditEvent): Promise<void>;
  listActiveRequests(): Promise<CustomerDeletionRequest[]>;
  markDeadlineBreached(requestId: DeletionRequestId, at: string): Promise<void>;
  finalizeRequest(input: {
    requestId: DeletionRequestId;
    completedAt: string;
    customerReferenceHash: string;
    verificationStatus: DeletionVerificationStatus;
    backupStatus: DeletionBackupStatus;
    deadlineBreached: boolean;
  }): Promise<CustomerDeletionTombstone>;
  getTombstone(requestId: DeletionRequestId): Promise<CustomerDeletionTombstone | undefined>;
  reinstallDeletionBlock(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    requestedAt: string;
    deadlineAt: string;
    idempotencyKey: string;
  }): Promise<{ created: boolean }>;
}

export type PurgeCounts = {
  profileFields: number;
  profileVersions: number;
  grants: number;
  links: number;
  identities: number;
  documents: number;
};

export type ResidualDataReport = PurgeCounts & {
  total: number;
};

/**
 * Trusted database boundary. Every method must be scoped to one permanent
 * customer; no caller-supplied tenant can widen the deletion scope.
 */
export interface CustomerDataStore {
  revokeShopAccess(customerId: CustomerId): Promise<{
    revokedGrants: number;
    closedLinks: number;
  }>;
  listAuthUserIds(customerId: CustomerId): Promise<string[]>;
  listStorageBuckets(customerId: CustomerId): Promise<string[]>;
  listStorageTargets(customerId: CustomerId): Promise<StorageTargetSeed[]>;
  purgeCustomerData(customerId: CustomerId): Promise<PurgeCounts>;
  verifyNoCustomerData(customerId: CustomerId): Promise<ResidualDataReport>;
}

export type AuthDeletionResult = "deleted" | "already_absent";

export interface AuthDeletionPort {
  deleteUser(authUserId: string): Promise<AuthDeletionResult>;
  isUserAbsent(authUserId: string): Promise<boolean>;
}

export type StorageEntryKind = "object" | "folder";

export type StorageEntry = {
  path: string;
  kind: StorageEntryKind;
};

export type StorageListPage = {
  entries: StorageEntry[];
  nextCursor?: string;
};

export type StorageRemoveResult = {
  path: string;
  status: "deleted" | "absent" | "failed";
  errorCode?: string;
};

/**
 * Storage operations must use the Storage HTTP API, never direct SQL writes to
 * `storage.objects`. A plain object delete only adds a delete marker when
 * versioning is enabled, so version state is checked separately.
 */
export interface StorageDeletionPort {
  getBucketVersioning(bucket: string): Promise<StorageVersioningStatus>;
  list(input: {
    bucket: string;
    prefix: string;
    cursor?: string;
    limit: number;
  }): Promise<StorageListPage>;
  remove(input: { bucket: string; paths: readonly string[] }): Promise<StorageRemoveResult[]>;
  exists(input: { bucket: string; path: string }): Promise<boolean>;
}

export interface AccessBlockPort {
  activate(input: { customerId: CustomerId; requestId: DeletionRequestId }): Promise<void>;
  isBlocked(customerId: CustomerId): Promise<boolean>;
}

export type DeletionLedgerEntry = {
  customerId: CustomerId;
  requestId: DeletionRequestId;
  requestedAt: string;
  deadlineAt: string;
  state: "recorded" | "purged";
  recordedAt: string;
  purgedAt?: string;
};

/**
 * Append-only deletion record stored outside the database that may be restored.
 * It keeps only the permanent customer identifier and deletion timestamps.
 */
export interface DeletionLedger {
  record(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    requestedAt: string;
    deadlineAt: string;
  }): Promise<DeletionLedgerEntry>;
  markPurged(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    purgedAt: string;
  }): Promise<void>;
  get(customerId: CustomerId): Promise<DeletionLedgerEntry | undefined>;
  list(): Promise<DeletionLedgerEntry[]>;
}

export type DeletionAlert = {
  code: string;
  severity: "warning" | "critical";
  message: string;
  occurredAt: string;
  requestId?: DeletionRequestId;
  detailCode?: string;
};

export interface DeletionAlertSink {
  raise(alert: DeletionAlert): Promise<void>;
}

export interface CachePurgePort {
  purgeCustomer(customerId: CustomerId): Promise<{ purgedKeys: number }>;
}

export interface CustomerKeyDestructionPort {
  destroyCustomerKey(customerId: CustomerId): Promise<"destroyed" | "absent">;
  hasCustomerKey(customerId: CustomerId): Promise<boolean>;
}

/**
 * Keyed hashing keeps the completion tombstone from storing a raw customer
 * identifier. The HMAC key must live outside the database being restored.
 */
export interface CustomerReferenceHasher {
  hash(customerId: CustomerId): string;
}

export type DeletionPolicy = {
  retry: DeletionRetryPolicy;
  maxAttempts: number;
  leaseMs: number;
  storagePrefix: (customerId: CustomerId) => string;
  backup: {
    dailyBackupRetentionDays: number;
    pitrEnabled: boolean;
    pitrRetentionDays?: number;
    managedBackupSelectiveDelete: boolean;
  };
  requireAuthAbsence: boolean;
};

export type DeletionRunnerDependencies = {
  store: DeletionStore;
  customerData: CustomerDataStore;
  auth: AuthDeletionPort;
  storage: StorageDeletionPort;
  accessBlock: AccessBlockPort;
  cache: CachePurgePort;
  keys: CustomerKeyDestructionPort;
  hasher: CustomerReferenceHasher;
  ledger: DeletionLedger;
  alerts: DeletionAlertSink;
  logger: {
    info(event: string, fields?: Record<string, unknown>): void;
    warn(event: string, fields?: Record<string, unknown>): void;
    error(event: string, fields?: Record<string, unknown>): void;
  };
  clock: DeletionClock;
  workerId: string;
  policy: DeletionPolicy;
};

export type DeletionRunOutcome =
  | { status: "idle" }
  | {
      status: "completed";
      requestId: DeletionRequestId;
      deadlineBreached: boolean;
      backupStatus: DeletionBackupStatus;
    }
  | {
      status: "retry_scheduled";
      requestId: DeletionRequestId;
      step: DeletionStepName;
      errorCode: string;
      nextAttemptAt: string;
    }
  | {
      status: "requires_attention";
      requestId: DeletionRequestId;
      step: DeletionStepName;
      errorCode: string;
    }
  | { status: "lease_lost"; requestId: DeletionRequestId };
