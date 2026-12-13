import { randomUUID } from "node:crypto";
import {
  DELETION_STEP_ORDER,
  assertDeletionTransition,
  type CustomerDeletionJob,
  type CustomerDeletionRequest,
  type CustomerDeletionStep,
  type CustomerDeletionTombstone,
  type DeletionStepName,
  type StorageVersioningStatus,
} from "@formpilot/shared/customer-deletion";
import type { CustomerId, DeletionJobId, DeletionRequestId } from "@formpilot/shared/domain-ids";
import type {
  AccessBlockPort,
  AuthDeletionPort,
  CachePurgePort,
  CreateDeletionRequestInput,
  CreateDeletionRequestResult,
  CustomerDataStore,
  DeletionAlert,
  DeletionAlertSink,
  DeletionAuditEvent,
  DeletionClock,
  DeletionLedger,
  DeletionLedgerEntry,
  DeletionRequestPatch,
  DeletionStore,
  PurgeCounts,
  ResidualDataReport,
  StepPatch,
  StorageDeletionPort,
  StorageEntry,
  StorageListPage,
  StorageRemoveResult,
  StorageTarget,
  StorageTargetSeed,
  StorageTargetStatus,
} from "../types.js";

export class MutableClock implements DeletionClock {
  private current: Date;

  constructor(start: string | Date) {
    this.current = start instanceof Date ? new Date(start) : new Date(start);

    if (!Number.isFinite(this.current.getTime())) {
      throw new Error("Clock start must be a valid timestamp.");
    }
  }

  now(): Date {
    return new Date(this.current);
  }

  advanceMs(ms: number): void {
    if (!Number.isFinite(ms)) {
      throw new Error("Clock advance must be finite.");
    }

    this.current = new Date(this.current.getTime() + ms);
  }

  set(value: string | Date): void {
    this.current = value instanceof Date ? new Date(value) : new Date(value);
  }
}

export { HmacCustomerReferenceHasher } from "../hasher.js";

export class InMemoryDeletionLedger implements DeletionLedger {
  private readonly entries = new Map<string, DeletionLedgerEntry>();

  async record(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    requestedAt: string;
    deadlineAt: string;
  }): Promise<DeletionLedgerEntry> {
    const existing = this.entries.get(input.customerId);

    if (existing !== undefined) {
      return { ...existing };
    }

    const entry: DeletionLedgerEntry = {
      customerId: input.customerId,
      requestId: input.requestId,
      requestedAt: input.requestedAt,
      deadlineAt: input.deadlineAt,
      state: "recorded",
      recordedAt: new Date().toISOString(),
    };
    this.entries.set(input.customerId, entry);

    return { ...entry };
  }

  async markPurged(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    purgedAt: string;
  }): Promise<void> {
    const existing = this.entries.get(input.customerId);

    if (existing === undefined || existing.requestId !== input.requestId) {
      throw new Error("Deletion ledger entry was not found for purge.");
    }

    this.entries.set(input.customerId, {
      ...existing,
      state: "purged",
      purgedAt: input.purgedAt,
    });
  }

  async get(customerId: CustomerId): Promise<DeletionLedgerEntry | undefined> {
    const entry = this.entries.get(customerId);
    return entry === undefined ? undefined : { ...entry };
  }

  async list(): Promise<DeletionLedgerEntry[]> {
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }
}

export class CollectingAlertSink implements DeletionAlertSink {
  readonly alerts: DeletionAlert[] = [];

  async raise(alert: DeletionAlert): Promise<void> {
    this.alerts.push({ ...alert });
  }

  codes(): string[] {
    return this.alerts.map((alert) => alert.code);
  }
}

export class InMemoryAccessBlock implements AccessBlockPort {
  private readonly blocked = new Set<string>();

  async activate(input: { customerId: CustomerId; requestId: DeletionRequestId }): Promise<void> {
    void input.requestId;
    this.blocked.add(input.customerId);
  }

  async isBlocked(customerId: CustomerId): Promise<boolean> {
    return this.blocked.has(customerId);
  }
}

export class InMemoryCache implements CachePurgePort {
  private readonly keys = new Map<string, Set<string>>();

  add(customerId: CustomerId, key: string): void {
    const customerKeys = this.keys.get(customerId) ?? new Set<string>();
    customerKeys.add(key);
    this.keys.set(customerId, customerKeys);
  }

  async purgeCustomer(customerId: CustomerId): Promise<{ purgedKeys: number }> {
    const customerKeys = this.keys.get(customerId);
    this.keys.delete(customerId);

    return { purgedKeys: customerKeys?.size ?? 0 };
  }
}

export type SeededCustomer = {
  customerId: CustomerId;
  tenantId: string;
  shopId: string;
  profileVersionCount?: number;
  profileFieldCount?: number;
  grantPurpose?:
    | "profile.read"
    | "profile.write"
    | "documents.read"
    | "documents.write"
    | "applications.manage";
  documentObjects?: Array<{ bucket: string; objectPath: string }>;
  authUser?: boolean;
  authUserIds?: string[];
};

export class InMemoryCustomerDataStore implements CustomerDataStore {
  private readonly customers = new Map<string, SeededCustomer>();
  private readonly bucketsByCustomer = new Map<string, string[]>();

  seed(customer: SeededCustomer): void {
    this.customers.set(customer.customerId, structuredClone(customer));
  }

  setBuckets(customerId: CustomerId, buckets: string[]): void {
    this.bucketsByCustomer.set(customerId, [...buckets]);
  }

  getSeededCustomer(customerId: CustomerId): SeededCustomer | undefined {
    const customer = this.customers.get(customerId);
    return customer === undefined ? undefined : structuredClone(customer);
  }

  async revokeShopAccess(
    customerId: CustomerId,
  ): Promise<{ revokedGrants: number; closedLinks: number }> {
    const customer = this.customers.get(customerId);

    if (customer === undefined) {
      return { revokedGrants: 0, closedLinks: 0 };
    }

    const grants = customer.grantPurpose === undefined ? 0 : 1;
    const links = 1;
    delete customer.grantPurpose;

    return { revokedGrants: grants, closedLinks: links };
  }

  async listAuthUserIds(customerId: CustomerId): Promise<string[]> {
    const customer = this.customers.get(customerId);
    return [...(customer?.authUserIds ?? [])];
  }

  async listStorageBuckets(customerId: CustomerId): Promise<string[]> {
    return [...(this.bucketsByCustomer.get(customerId) ?? [])];
  }

  async listStorageTargets(customerId: CustomerId): Promise<StorageTargetSeed[]> {
    const customer = this.customers.get(customerId);

    if (customer === undefined) {
      return [];
    }

    return (customer.documentObjects ?? []).map((object) => ({
      bucket: object.bucket,
      objectPath: object.objectPath,
    }));
  }

  async purgeCustomerData(customerId: CustomerId): Promise<PurgeCounts> {
    const customer = this.customers.get(customerId);

    if (customer === undefined) {
      return emptyCounts();
    }

    const counts: PurgeCounts = {
      profileFields: (customer.profileVersionCount ?? 0) * (customer.profileFieldCount ?? 0),
      profileVersions: customer.profileVersionCount ?? 0,
      grants: customer.grantPurpose === undefined ? 0 : 1,
      links: 1,
      identities: 1,
      documents: customer.documentObjects?.length ?? 0,
    };
    this.customers.delete(customerId);

    return counts;
  }

  async verifyNoCustomerData(customerId: CustomerId): Promise<ResidualDataReport> {
    const customer = this.customers.get(customerId);

    if (customer === undefined) {
      return { ...emptyCounts(), total: 0 };
    }

    const counts: PurgeCounts = {
      profileFields: (customer.profileVersionCount ?? 0) * (customer.profileFieldCount ?? 0),
      profileVersions: customer.profileVersionCount ?? 0,
      grants: customer.grantPurpose === undefined ? 0 : 1,
      links: 1,
      identities: 1,
      documents: customer.documentObjects?.length ?? 0,
    };

    return {
      ...counts,
      total: Object.values(counts).reduce((sum, value) => sum + value, 0),
    };
  }

  snapshot(): SeededCustomer[] {
    return structuredClone([...this.customers.values()]);
  }

  restore(snapshot: readonly SeededCustomer[]): void {
    this.customers.clear();
    this.bucketsByCustomer.clear();

    for (const customer of snapshot) {
      this.customers.set(customer.customerId, structuredClone(customer));
    }
  }
}

export class InMemoryAuthDeletionPort implements AuthDeletionPort {
  private readonly users = new Set<string>();
  private failuresRemaining = 0;

  seedUser(customerId: CustomerId): void {
    this.users.add(customerId);
  }

  failNextDeletes(count: number): void {
    this.failuresRemaining = count;
  }

  async deleteUser(authUserId: string) {
    if (this.failuresRemaining > 0) {
      this.failuresRemaining -= 1;
      throw new Error("auth_admin_unavailable");
    }

    if (this.users.delete(authUserId)) {
      return "deleted" as const;
    }

    return "already_absent" as const;
  }

  async isUserAbsent(authUserId: string): Promise<boolean> {
    return !this.users.has(authUserId);
  }
}

export class InMemoryStorage implements StorageDeletionPort {
  private readonly objects = new Map<string, Map<string, string>>();
  private readonly versioning = new Map<string, StorageVersioningStatus>();
  private readonly failingPaths = new Set<string>();
  readonly removeCalls: Array<{ bucket: string; paths: string[] }> = [];

  seedObject(bucket: string, objectPath: string, content = "synthetic"): void {
    const bucketObjects = this.objects.get(bucket) ?? new Map<string, string>();
    bucketObjects.set(objectPath, content);
    this.objects.set(bucket, bucketObjects);
  }

  setVersioning(bucket: string, status: StorageVersioningStatus): void {
    this.versioning.set(bucket, status);
  }

  failPath(path: string): void {
    this.failingPaths.add(path);
  }

  clearFailures(): void {
    this.failingPaths.clear();
  }

  paths(bucket: string): string[] {
    return [...(this.objects.get(bucket)?.keys() ?? [])].sort();
  }

  async getBucketVersioning(bucket: string): Promise<StorageVersioningStatus> {
    return this.versioning.get(bucket) ?? "disabled";
  }

  async list(input: {
    bucket: string;
    prefix: string;
    cursor?: string;
    limit: number;
  }): Promise<StorageListPage> {
    const bucketObjects = this.objects.get(input.bucket) ?? new Map<string, string>();
    const folders = new Set<string>();
    const files = new Set<string>();

    for (const path of bucketObjects.keys()) {
      if (!path.startsWith(input.prefix) || path === input.prefix) {
        continue;
      }

      const remainder = path.slice(input.prefix.length);
      const separator = remainder.indexOf("/");

      if (separator === -1) {
        files.add(path);
      } else {
        folders.add(`${input.prefix}${remainder.slice(0, separator)}`);
      }
    }

    const entries: StorageEntry[] = [
      ...[...folders].map((path) => ({ path, kind: "folder" as const })),
      ...[...files].map((path) => ({ path, kind: "object" as const })),
    ].sort((left, right) => left.path.localeCompare(right.path));

    const offset = input.cursor === undefined ? 0 : Number.parseInt(input.cursor, 10);

    if (!Number.isInteger(offset) || offset < 0) {
      throw new Error("invalid_storage_cursor");
    }

    const page = entries.slice(offset, offset + input.limit);
    const nextOffset = offset + page.length;
    const result: StorageListPage = { entries: page };

    if (nextOffset < entries.length) {
      result.nextCursor = String(nextOffset);
    }

    return result;
  }

  async remove(input: {
    bucket: string;
    paths: readonly string[];
  }): Promise<StorageRemoveResult[]> {
    this.removeCalls.push({ bucket: input.bucket, paths: [...input.paths] });
    const bucketObjects = this.objects.get(input.bucket);
    const versioning = await this.getBucketVersioning(input.bucket);

    return input.paths.map((path) => {
      if (this.failingPaths.has(path)) {
        return { path, status: "failed" as const, errorCode: "storage_delete_failed" };
      }

      if (bucketObjects === undefined || !bucketObjects.has(path)) {
        return { path, status: "absent" as const };
      }

      if (versioning !== "disabled") {
        return { path, status: "deleted" as const };
      }

      bucketObjects.delete(path);
      return { path, status: "deleted" as const };
    });
  }

  async exists(input: { bucket: string; path: string }): Promise<boolean> {
    return this.objects.get(input.bucket)?.has(input.path) ?? false;
  }
}

type StoreSnapshot = {
  requests: CustomerDeletionRequest[];
  jobs: CustomerDeletionJob[];
  steps: CustomerDeletionStep[];
  targets: StorageTarget[];
  audit: DeletionAuditEvent[];
  tombstones: CustomerDeletionTombstone[];
  idempotency: Array<[string, string]>;
};

export class InMemoryDeletionStore implements DeletionStore {
  private readonly requests = new Map<string, CustomerDeletionRequest>();
  private readonly jobs = new Map<string, CustomerDeletionJob>();
  private readonly steps = new Map<string, Map<DeletionStepName, CustomerDeletionStep>>();
  private readonly targets = new Map<string, StorageTarget>();
  private readonly targetKeys = new Map<string, string>();
  private readonly customerToRequest = new Map<string, string>();
  private readonly idempotency = new Map<string, string>();
  private readonly audit: DeletionAuditEvent[] = [];
  private readonly tombstones = new Map<string, CustomerDeletionTombstone>();
  private targetCounter = 0;

  constructor(private readonly now: () => Date = () => new Date()) {}

  async createRequest(input: CreateDeletionRequestInput): Promise<CreateDeletionRequestResult> {
    const existingId =
      this.customerToRequest.get(input.request.customerId) ??
      this.idempotency.get(input.idempotencyKey);

    if (existingId !== undefined) {
      const existing = this.requests.get(existingId);
      const existingJob = this.jobs.get(existingId);

      if (existing === undefined || existingJob === undefined) {
        throw new Error("Deletion store is inconsistent.");
      }

      return { request: { ...existing }, job: { ...existingJob }, created: false };
    }

    if (this.requests.has(input.request.requestId)) {
      throw new Error("Deletion request ID already exists.");
    }

    const request: CustomerDeletionRequest = { ...input.request };
    const job: CustomerDeletionJob = { ...input.job };
    this.requests.set(request.requestId, request);
    this.jobs.set(request.requestId, job);
    this.customerToRequest.set(request.customerId, request.requestId);
    this.idempotency.set(input.idempotencyKey, request.requestId);

    const stepMap = new Map<DeletionStepName, CustomerDeletionStep>();

    for (const step of input.steps) {
      stepMap.set(step.step, { ...step });
    }

    this.steps.set(request.requestId, stepMap);

    return { request: { ...request }, job: { ...job }, created: true };
  }

  async findRequestByCustomer(
    customerId: CustomerId,
  ): Promise<CustomerDeletionRequest | undefined> {
    const requestId = this.customerToRequest.get(customerId);
    const request = requestId === undefined ? undefined : this.requests.get(requestId);
    return request === undefined ? undefined : { ...request };
  }

  async getRequest(requestId: DeletionRequestId): Promise<CustomerDeletionRequest | undefined> {
    const request = this.requests.get(requestId);
    return request === undefined ? undefined : { ...request };
  }

  async updateRequest(
    requestId: DeletionRequestId,
    patch: DeletionRequestPatch,
  ): Promise<CustomerDeletionRequest> {
    const request = this.requests.get(requestId);

    if (request === undefined) {
      throw new Error("Deletion request not found.");
    }

    if (patch.state !== undefined && patch.state !== request.state) {
      assertDeletionTransition(request.state, patch.state);
    }

    const updated: CustomerDeletionRequest = { ...request };

    if (patch.state !== undefined) {
      updated.state = patch.state;
    }

    if (patch.verificationStatus !== undefined) {
      updated.verificationStatus = patch.verificationStatus;
    }

    if (patch.backupStatus !== undefined) {
      updated.backupStatus = patch.backupStatus;
    }

    if (patch.completedAt !== undefined) {
      updated.completedAt = patch.completedAt;
    }

    if (patch.failureCode !== undefined) {
      updated.failureCode = patch.failureCode;
    }

    if (patch.deadlineBreachedAt !== undefined) {
      updated.deadlineBreachedAt = patch.deadlineBreachedAt;
    }

    this.requests.set(requestId, updated);

    const job = this.jobs.get(requestId);

    if (job !== undefined && patch.state !== undefined) {
      job.state = patch.state;
      job.updatedAt = this.now().toISOString();
    }

    return { ...updated };
  }

  async getJob(requestId: DeletionRequestId): Promise<CustomerDeletionJob | undefined> {
    const job = this.jobs.get(requestId);
    return job === undefined ? undefined : { ...job };
  }

  async claimNextJob(input: {
    workerId: string;
    now: Date;
    leaseMs: number;
  }): Promise<CustomerDeletionJob | undefined> {
    const candidates = [...this.jobs.values()]
      .filter((job) => {
        const request = this.requests.get(job.requestId);

        if (request === undefined) {
          return false;
        }

        if (
          job.state === "completed" ||
          job.state === "failed" ||
          job.state === "requires_attention"
        ) {
          return false;
        }

        if (request.state === "completed" || request.state === "failed") {
          return false;
        }

        if (request.state === "requires_attention") {
          return false;
        }

        if (Date.parse(job.nextAttemptAt) > input.now.getTime()) {
          return false;
        }

        return (
          job.leaseExpiresAt === undefined ||
          job.leaseOwner === undefined ||
          Date.parse(job.leaseExpiresAt) <= input.now.getTime()
        );
      })
      .sort((left, right) => Date.parse(left.nextAttemptAt) - Date.parse(right.nextAttemptAt));

    const job = candidates[0];

    if (job === undefined) {
      return undefined;
    }

    job.leaseOwner = input.workerId;
    job.leaseExpiresAt = new Date(input.now.getTime() + input.leaseMs).toISOString();
    job.updatedAt = input.now.toISOString();

    return { ...job };
  }

  async renewJobLease(input: {
    jobId: DeletionJobId;
    workerId: string;
    now: Date;
    leaseMs: number;
  }): Promise<boolean> {
    const job = [...this.jobs.values()].find((candidate) => candidate.jobId === input.jobId);

    if (
      job === undefined ||
      job.leaseOwner !== input.workerId ||
      job.leaseExpiresAt === undefined ||
      Date.parse(job.leaseExpiresAt) <= input.now.getTime()
    ) {
      return false;
    }

    job.leaseExpiresAt = new Date(input.now.getTime() + input.leaseMs).toISOString();
    job.updatedAt = input.now.toISOString();

    return true;
  }

  async releaseJob(input: {
    jobId: DeletionJobId;
    workerId: string;
    now: Date;
    attempt: number;
    nextAttemptAt: string;
    state: CustomerDeletionRequest["state"];
    lastErrorCode?: string;
    completedAt?: string;
  }): Promise<void> {
    const job = [...this.jobs.values()].find((candidate) => candidate.jobId === input.jobId);

    if (job === undefined) {
      return;
    }

    if (job.leaseOwner !== input.workerId) {
      return;
    }

    job.attempt = input.attempt;
    job.nextAttemptAt = input.nextAttemptAt;
    job.state = input.state;
    delete job.leaseOwner;
    delete job.leaseExpiresAt;
    job.updatedAt = input.now.toISOString();

    if (input.lastErrorCode !== undefined) {
      job.lastErrorCode = input.lastErrorCode;
    } else {
      delete job.lastErrorCode;
    }

    if (input.completedAt !== undefined) {
      const request = this.requests.get(job.requestId);

      if (request !== undefined) {
        request.completedAt = input.completedAt;
      }
    }
  }

  async getSteps(requestId: DeletionRequestId): Promise<CustomerDeletionStep[]> {
    const stepMap = this.steps.get(requestId);

    if (stepMap === undefined) {
      return [];
    }

    return DELETION_STEP_ORDER.flatMap((step) => {
      const record = stepMap.get(step);
      return record === undefined ? [] : [{ ...record }];
    });
  }

  async setStep(
    requestId: DeletionRequestId,
    step: DeletionStepName,
    patch: StepPatch,
  ): Promise<CustomerDeletionStep> {
    const stepMap = this.steps.get(requestId) ?? new Map<DeletionStepName, CustomerDeletionStep>();
    const existing = stepMap.get(step);
    const updated: CustomerDeletionStep = {
      requestId,
      step,
      status: patch.status,
      attempt: patch.attempt ?? existing?.attempt ?? 1,
      updatedAt: patch.updatedAt ?? this.now().toISOString(),
    };

    if (patch.lastErrorCode !== undefined) {
      updated.lastErrorCode = patch.lastErrorCode;
    }

    stepMap.set(step, updated);
    this.steps.set(requestId, stepMap);

    return { ...updated };
  }

  async upsertStorageTargets(
    requestId: DeletionRequestId,
    seeds: readonly StorageTargetSeed[],
  ): Promise<StorageTarget[]> {
    const result: StorageTarget[] = [];

    for (const seed of seeds) {
      const key = targetKey(requestId, seed.bucket, seed.objectPath);
      const existingId = this.targetKeys.get(key);

      if (existingId !== undefined) {
        const existing = this.targets.get(existingId);

        if (existing !== undefined) {
          result.push({ ...existing });
          continue;
        }
      }

      this.targetCounter += 1;
      const target: StorageTarget = {
        targetId: `target-${this.targetCounter}`,
        requestId,
        bucket: seed.bucket,
        objectPath: seed.objectPath,
        status: "pending",
        attempt: 0,
      };
      this.targets.set(target.targetId, target);
      this.targetKeys.set(key, target.targetId);
      result.push({ ...target });
    }

    return result;
  }

  async listStorageTargets(
    requestId: DeletionRequestId,
    statuses?: readonly StorageTargetStatus[],
  ): Promise<StorageTarget[]> {
    return [...this.targets.values()]
      .filter(
        (target) =>
          target.requestId === requestId &&
          (statuses === undefined || statuses.includes(target.status)),
      )
      .map((target) => ({ ...target }));
  }

  async markStorageTarget(input: {
    targetId: string;
    status: StorageTargetStatus;
    attempt: number;
    lastErrorCode?: string;
  }): Promise<void> {
    const target = this.targets.get(input.targetId);

    if (target === undefined) {
      throw new Error("Storage target not found.");
    }

    target.status = input.status;
    target.attempt = input.attempt;

    if (input.lastErrorCode === undefined) {
      delete target.lastErrorCode;
    } else {
      target.lastErrorCode = input.lastErrorCode;
    }
  }

  async recordAudit(event: DeletionAuditEvent): Promise<void> {
    this.audit.push({ ...event });
  }

  async listActiveRequests(): Promise<CustomerDeletionRequest[]> {
    return [...this.requests.values()].map((request) => ({ ...request }));
  }

  async markDeadlineBreached(requestId: DeletionRequestId, at: string): Promise<void> {
    const request = this.requests.get(requestId);

    if (request === undefined) {
      return;
    }

    request.deadlineBreachedAt = at;
  }

  async finalizeRequest(input: {
    requestId: DeletionRequestId;
    completedAt: string;
    customerReferenceHash: string;
    verificationStatus: CustomerDeletionRequest["verificationStatus"];
    backupStatus: CustomerDeletionRequest["backupStatus"];
    deadlineBreached: boolean;
  }): Promise<CustomerDeletionTombstone> {
    const request = this.requests.get(input.requestId);

    if (request === undefined) {
      throw new Error("Deletion request not found.");
    }

    const tombstone: CustomerDeletionTombstone = {
      requestId: input.requestId,
      customerReferenceHash: input.customerReferenceHash,
      completedAt: input.completedAt,
      verificationStatus: input.verificationStatus,
      backupStatus: input.backupStatus,
      deadlineBreached: input.deadlineBreached,
    };
    this.tombstones.set(input.requestId, tombstone);

    this.requests.delete(input.requestId);
    this.jobs.delete(input.requestId);
    this.customerToRequest.delete(request.customerId);
    this.steps.delete(input.requestId);

    for (const [targetId, target] of this.targets) {
      if (target.requestId === input.requestId) {
        this.targets.delete(targetId);
        this.targetKeys.delete(targetKey(input.requestId, target.bucket, target.objectPath));
      }
    }

    return { ...tombstone };
  }

  async getTombstone(requestId: DeletionRequestId): Promise<CustomerDeletionTombstone | undefined> {
    const tombstone = this.tombstones.get(requestId);
    return tombstone === undefined ? undefined : { ...tombstone };
  }

  async reinstallDeletionBlock(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    requestedAt: string;
    deadlineAt: string;
    idempotencyKey: string;
  }): Promise<{ created: boolean }> {
    if (this.customerToRequest.has(input.customerId)) {
      return { created: false };
    }

    const request: CustomerDeletionRequest = {
      requestId: input.requestId,
      customerId: input.customerId,
      initiatedBy: "system",
      state: "requested",
      requestedAt: input.requestedAt,
      deadlineAt: input.deadlineAt,
      verificationStatus: "pending",
      backupStatus: "pending",
    };
    const job: CustomerDeletionJob = {
      jobId: randomUUID() as DeletionJobId,
      requestId: input.requestId,
      customerId: input.customerId,
      state: "requested",
      attempt: 1,
      maxAttempts: 6,
      nextAttemptAt: input.requestedAt,
      createdAt: input.requestedAt,
      updatedAt: input.requestedAt,
    };
    const steps: CustomerDeletionStep[] = DELETION_STEP_ORDER.map((step) => ({
      requestId: input.requestId,
      step,
      status: "pending",
      attempt: 1,
      updatedAt: input.requestedAt,
    }));

    await this.createRequest({
      request,
      job,
      steps,
      idempotencyKey: input.idempotencyKey,
    });

    return { created: true };
  }

  auditEvents(): DeletionAuditEvent[] {
    return this.audit.map((event) => ({ ...event }));
  }

  snapshot(): StoreSnapshot {
    return structuredClone({
      requests: [...this.requests.values()],
      jobs: [...this.jobs.values()],
      steps: [...this.steps.values()].flatMap((stepMap) => [...stepMap.values()]),
      targets: [...this.targets.values()],
      audit: this.audit,
      tombstones: [...this.tombstones.values()],
      idempotency: [...this.idempotency.entries()],
    });
  }

  restore(snapshot: StoreSnapshot): void {
    this.requests.clear();
    this.jobs.clear();
    this.steps.clear();
    this.targets.clear();
    this.targetKeys.clear();
    this.customerToRequest.clear();
    this.idempotency.clear();
    this.audit.length = 0;
    this.tombstones.clear();

    for (const request of snapshot.requests) {
      this.requests.set(request.requestId, structuredClone(request));
      this.customerToRequest.set(request.customerId, request.requestId);
    }

    for (const job of snapshot.jobs) {
      this.jobs.set(job.requestId, structuredClone(job));
    }

    for (const step of snapshot.steps) {
      const stepMap =
        this.steps.get(step.requestId) ?? new Map<DeletionStepName, CustomerDeletionStep>();
      stepMap.set(step.step, structuredClone(step));
      this.steps.set(step.requestId, stepMap);
    }

    for (const target of snapshot.targets) {
      this.targets.set(target.targetId, structuredClone(target));
      this.targetKeys.set(
        targetKey(target.requestId, target.bucket, target.objectPath),
        target.targetId,
      );
    }

    for (const event of snapshot.audit) {
      this.audit.push(structuredClone(event));
    }

    for (const tombstone of snapshot.tombstones) {
      this.tombstones.set(tombstone.requestId, structuredClone(tombstone));
    }

    for (const [key, requestId] of snapshot.idempotency) {
      this.idempotency.set(key, requestId);
    }
  }
}

function targetKey(requestId: DeletionRequestId, bucket: string, objectPath: string): string {
  return `${requestId}\u0000${bucket}\u0000${objectPath}`;
}

function emptyCounts(): PurgeCounts {
  return {
    profileFields: 0,
    profileVersions: 0,
    grants: 0,
    links: 0,
    identities: 0,
    documents: 0,
  };
}
