import {
  assertDeletionTransition,
  type CustomerDeletionJob,
  type CustomerDeletionRequest,
  type CustomerDeletionStep,
  type CustomerDeletionTombstone,
  type DeletionStepName,
  type DeletionStepStatus,
  type DeletionVerificationStatus,
  type DeletionBackupStatus,
} from "@formpilot/shared/customer-deletion";
import {
  asShopId,
  asTenantId,
  type CustomerId,
  type DeletionJobId,
  type DeletionRequestId,
} from "@formpilot/shared/domain-ids";
import type {
  CreateDeletionRequestInput,
  CreateDeletionRequestResult,
  DeletionAuditEvent,
  DeletionRequestPatch,
  DeletionStore,
  StepPatch,
  StorageTarget,
  StorageTargetSeed,
  StorageTargetStatus,
} from "./types.js";

export type SupabaseDeletionStoreConfig = {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class DeletionStoreError extends Error {
  readonly status: number;
  readonly operation: string;

  constructor(status: number, operation: string) {
    super(`Deletion store ${operation} failed with status ${status}.`);
    this.name = "DeletionStoreError";
    this.status = status;
    this.operation = operation;
  }
}

/**
 * Durable deletion store backed by the local Supabase PostgREST API and the
 * trusted deletion RPCs. It is server-only and never uses a client key.
 */
export class SupabaseDeletionStore implements DeletionStore {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: SupabaseDeletionStoreConfig) {
    this.baseUrl = normalizeSupabaseUrl(config.url);
    this.serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async createRequest(input: CreateDeletionRequestInput): Promise<CreateDeletionRequestResult> {
    const result = await this.rpc<{ created: boolean; request_id: string }>(
      "customer_deletion_create_request",
      {
        p_request_id: input.request.requestId,
        p_job_id: input.job.jobId,
        p_customer_id: input.request.customerId,
        p_initiating_tenant_id: input.request.initiatingTenantId ?? null,
        p_initiating_shop_id: input.request.initiatingShopId ?? null,
        p_requested_at: input.request.requestedAt,
      },
    );
    const request = await this.getRequest(asRequestId(result.request_id));

    if (request === undefined) {
      throw new Error("Deletion request was created but could not be loaded.");
    }

    const job = await this.getJob(request.requestId);

    if (job === undefined) {
      throw new Error("Deletion request was created without a job.");
    }

    return { request, job, created: result.created };
  }

  async findRequestByCustomer(
    customerId: CustomerId,
  ): Promise<CustomerDeletionRequest | undefined> {
    const rows = await this.select<RequestRow>("customer_deletion_requests", {
      customer_id: `eq.${customerId}`,
      select: "*",
      limit: "1",
    });

    return rows[0] === undefined ? undefined : mapRequest(rows[0]);
  }

  async getRequest(requestId: DeletionRequestId): Promise<CustomerDeletionRequest | undefined> {
    const rows = await this.select<RequestRow>("customer_deletion_requests", {
      id: `eq.${requestId}`,
      select: "*",
      limit: "1",
    });

    return rows[0] === undefined ? undefined : mapRequest(rows[0]);
  }

  async updateRequest(
    requestId: DeletionRequestId,
    patch: DeletionRequestPatch,
  ): Promise<CustomerDeletionRequest> {
    if (patch.state !== undefined) {
      const current = await this.getRequest(requestId);

      if (current === undefined) {
        throw new Error("Deletion request not found.");
      }

      if (patch.state !== current.state) {
        assertDeletionTransition(current.state, patch.state);
      }
    }

    const body: Record<string, unknown> = {};

    if (patch.state !== undefined) body.state = patch.state;
    if (patch.verificationStatus !== undefined) body.verification_status = patch.verificationStatus;
    if (patch.backupStatus !== undefined) body.backup_status = patch.backupStatus;
    if (patch.completedAt !== undefined) body.completed_at = patch.completedAt;
    if (patch.failureCode !== undefined) body.failure_code = patch.failureCode;
    if (patch.deadlineBreachedAt !== undefined)
      body.deadline_breached_at = patch.deadlineBreachedAt;

    if (Object.keys(body).length === 0) {
      const current = await this.getRequest(requestId);

      if (current === undefined) {
        throw new Error("Deletion request not found.");
      }

      return current;
    }

    const rows = await this.update<RequestRow>(
      "customer_deletion_requests",
      {
        id: `eq.${requestId}`,
      },
      body,
    );

    const row = rows[0];

    if (row === undefined) {
      throw new Error("Deletion request not found.");
    }

    return mapRequest(row);
  }

  async getJob(requestId: DeletionRequestId): Promise<CustomerDeletionJob | undefined> {
    const rows = await this.select<JobRow>("customer_deletion_jobs", {
      request_id: `eq.${requestId}`,
      select: "*",
      limit: "1",
    });

    return rows[0] === undefined ? undefined : mapJob(rows[0]);
  }

  async claimNextJob(input: {
    workerId: string;
    now: Date;
    leaseMs: number;
  }): Promise<CustomerDeletionJob | undefined> {
    const row = await this.rpc<JobRow | null>("customer_deletion_claim_job", {
      p_worker_id: input.workerId,
      p_lease_ms: input.leaseMs,
    });

    return row === null ? undefined : mapJob(row);
  }

  async renewJobLease(input: {
    jobId: DeletionJobId;
    workerId: string;
    now: Date;
    leaseMs: number;
  }): Promise<boolean> {
    return this.rpc<boolean>("customer_deletion_renew_lease", {
      p_job_id: input.jobId,
      p_worker_id: input.workerId,
      p_lease_ms: input.leaseMs,
    });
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
    await this.rpc<void>("customer_deletion_release_job", {
      p_job_id: input.jobId,
      p_worker_id: input.workerId,
      p_attempt: input.attempt,
      p_next_attempt_at: input.nextAttemptAt,
      p_state: input.state,
      p_error_code: input.lastErrorCode ?? null,
    });
  }

  async getSteps(requestId: DeletionRequestId): Promise<CustomerDeletionStep[]> {
    const rows = await this.select<StepRow>("customer_deletion_steps", {
      request_id: `eq.${requestId}`,
      select: "*",
    });

    return rows.map(mapStep);
  }

  async setStep(
    requestId: DeletionRequestId,
    step: DeletionStepName,
    patch: StepPatch,
  ): Promise<CustomerDeletionStep> {
    await this.rpc<void>("customer_deletion_set_step", {
      p_request_id: requestId,
      p_step: step,
      p_status: patch.status,
      p_attempt: patch.attempt ?? 1,
      p_error_code: patch.lastErrorCode ?? null,
    });
    const rows = await this.select<StepRow>("customer_deletion_steps", {
      request_id: `eq.${requestId}`,
      step: `eq.${step}`,
      select: "*",
      limit: "1",
    });
    const row = rows[0];

    if (row === undefined) {
      throw new Error("Deletion step not found after update.");
    }

    return mapStep(row);
  }

  async upsertStorageTargets(
    requestId: DeletionRequestId,
    seeds: readonly StorageTargetSeed[],
  ): Promise<StorageTarget[]> {
    if (seeds.length > 0) {
      await this.rpc<void>("customer_deletion_upsert_storage_targets", {
        p_request_id: requestId,
        p_targets: seeds.map((seed) => ({
          bucket: seed.bucket,
          object_path: seed.objectPath,
        })),
      });
    }

    return this.listStorageTargets(requestId);
  }

  async listStorageTargets(
    requestId: DeletionRequestId,
    statuses?: readonly StorageTargetStatus[],
  ): Promise<StorageTarget[]> {
    const query: Record<string, string> = {
      request_id: `eq.${requestId}`,
      select: "*",
    };

    if (statuses !== undefined && statuses.length > 0) {
      query.status = `in.(${statuses.join(",")})`;
    }

    const rows = await this.select<TargetRow>("customer_deletion_storage_targets", query);

    return rows.map(mapTarget);
  }

  async markStorageTarget(input: {
    targetId: string;
    status: StorageTargetStatus;
    attempt: number;
    lastErrorCode?: string;
  }): Promise<void> {
    const rows = await this.update<TargetRow>(
      "customer_deletion_storage_targets",
      {
        id: `eq.${input.targetId}`,
      },
      {
        status: input.status,
        attempt: input.attempt,
        last_error_code: input.lastErrorCode ?? null,
      },
    );

    if (rows[0] === undefined) {
      throw new Error("Storage target not found.");
    }
  }

  async recordAudit(event: DeletionAuditEvent): Promise<void> {
    await this.insert("customer_deletion_audit", {
      request_id: event.requestId,
      customer_reference_hash: event.customerReferenceHash,
      event: event.event,
      step: event.step ?? null,
      detail_code: event.detailCode ?? null,
      occurred_at: event.occurredAt,
    });
  }

  async listActiveRequests(): Promise<CustomerDeletionRequest[]> {
    const rows = await this.select<RequestRow>("customer_deletion_requests", {
      select: "*",
      customer_id: "not.is.null",
    });

    return rows.map(mapRequest);
  }

  async markDeadlineBreached(requestId: DeletionRequestId, at: string): Promise<void> {
    await this.rpc<void>("customer_deletion_mark_deadline_breached", {
      p_request_id: requestId,
    });
    void at;
  }

  async finalizeRequest(input: {
    requestId: DeletionRequestId;
    completedAt: string;
    customerReferenceHash: string;
    verificationStatus: DeletionVerificationStatus;
    backupStatus: DeletionBackupStatus;
    deadlineBreached: boolean;
  }): Promise<CustomerDeletionTombstone> {
    const result = await this.rpc<FinalizeRow>("customer_deletion_finalize", {
      p_request_id: input.requestId,
      p_customer_reference_hash: input.customerReferenceHash,
      p_completed_at: input.completedAt,
      p_backup_status: input.backupStatus,
    });

    return {
      requestId: input.requestId,
      customerReferenceHash: input.customerReferenceHash,
      completedAt: result.completed_at,
      verificationStatus: result.verification_status,
      backupStatus: result.backup_status,
      deadlineBreached: result.deadline_breached,
    };
  }

  async getTombstone(requestId: DeletionRequestId): Promise<CustomerDeletionTombstone | undefined> {
    const rows = await this.select<TombstoneRow>("customer_deletion_tombstones", {
      request_id: `eq.${requestId}`,
      select: "*",
      limit: "1",
    });
    const row = rows[0];

    if (row === undefined) {
      return undefined;
    }

    return {
      requestId: asRequestId(row.request_id),
      customerReferenceHash: row.customer_reference_hash,
      completedAt: row.completed_at,
      verificationStatus: row.verification_status,
      backupStatus: row.backup_status,
      deadlineBreached: row.deadline_breached,
    };
  }

  async reinstallDeletionBlock(input: {
    customerId: CustomerId;
    requestId: DeletionRequestId;
    requestedAt: string;
    deadlineAt: string;
    idempotencyKey: string;
  }): Promise<{ created: boolean }> {
    const created = await this.rpc<boolean>("customer_deletion_reinstall_block", {
      p_request_id: input.requestId,
      p_customer_id: input.customerId,
      p_requested_at: input.requestedAt,
      p_deadline_at: input.deadlineAt,
    });
    void input.idempotencyKey;

    return { created };
  }

  private async select<T>(table: string, query: Record<string, string>): Promise<T[]> {
    const search = new URLSearchParams(query);
    const response = await this.request(`/rest/v1/${table}?${search.toString()}`, {
      method: "GET",
    });

    return (await response.json()) as T[];
  }

  private async update<T>(
    table: string,
    query: Record<string, string>,
    body: Record<string, unknown>,
  ): Promise<T[]> {
    const search = new URLSearchParams(query);
    const response = await this.request(`/rest/v1/${table}?${search.toString()}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(body),
    });

    return (await response.json()) as T[];
  }

  private async insert(table: string, body: Record<string, unknown>): Promise<void> {
    await this.request(`/rest/v1/${table}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(body),
    });
  }

  private async rpc<T>(functionName: string, args: Record<string, unknown>): Promise<T> {
    const response = await this.request(`/rest/v1/rpc/${functionName}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const text = await response.text();

    if (text.trim().length === 0) {
      return undefined as T;
    }

    return JSON.parse(text) as T;
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("apikey", this.serviceRoleKey);
    headers.set("Authorization", `Bearer ${this.serviceRoleKey}`);
    headers.set("Accept", "application/json");

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new DeletionStoreError(response.status, path.split("?")[0] ?? "request");
    }

    return response;
  }
}

type RequestRow = {
  id: string;
  customer_id: string | null;
  initiated_by: "customer" | "system";
  initiating_tenant_id: string | null;
  initiating_shop_id: string | null;
  state: CustomerDeletionRequest["state"];
  requested_at: string;
  deadline_at: string;
  deadline_breached_at: string | null;
  completed_at: string | null;
  failure_code: string | null;
  verification_status: DeletionVerificationStatus;
  backup_status: DeletionBackupStatus;
};

type JobRow = {
  id: string;
  request_id: string;
  customer_id: string;
  state: CustomerDeletionRequest["state"];
  attempt: number;
  max_attempts: number;
  next_attempt_at: string;
  lease_owner: string | null;
  lease_expires_at: string | null;
  last_error_code: string | null;
  created_at: string;
  updated_at: string;
};

type StepRow = {
  request_id: string;
  step: DeletionStepName;
  status: DeletionStepStatus;
  attempt: number;
  last_error_code: string | null;
  updated_at: string;
};

type TargetRow = {
  id: string;
  request_id: string;
  bucket: string;
  object_path: string;
  status: StorageTargetStatus;
  attempt: number;
  last_error_code: string | null;
};

type TombstoneRow = {
  request_id: string;
  customer_reference_hash: string;
  completed_at: string;
  verification_status: DeletionVerificationStatus;
  backup_status: DeletionBackupStatus;
  deadline_breached: boolean;
};

type FinalizeRow = {
  completed_at: string;
  verification_status: DeletionVerificationStatus;
  backup_status: DeletionBackupStatus;
  deadline_breached: boolean;
};

function mapRequest(row: RequestRow): CustomerDeletionRequest {
  if (row.customer_id === null) {
    throw new Error("Active deletion request has no customer ID.");
  }

  const request: CustomerDeletionRequest = {
    requestId: asRequestId(row.id),
    customerId: row.customer_id as CustomerId,
    initiatedBy: row.initiated_by,
    state: row.state,
    requestedAt: row.requested_at,
    deadlineAt: row.deadline_at,
    verificationStatus: row.verification_status,
    backupStatus: row.backup_status,
  };

  if (row.initiating_tenant_id !== null) {
    request.initiatingTenantId = asTenantId(row.initiating_tenant_id);
  }

  if (row.initiating_shop_id !== null) {
    request.initiatingShopId = asShopId(row.initiating_shop_id);
  }

  if (row.deadline_breached_at !== null) {
    request.deadlineBreachedAt = row.deadline_breached_at;
  }

  if (row.completed_at !== null) {
    request.completedAt = row.completed_at;
  }

  if (row.failure_code !== null) {
    request.failureCode = row.failure_code;
  }

  return request;
}

function mapJob(row: JobRow): CustomerDeletionJob {
  const job: CustomerDeletionJob = {
    jobId: row.id as DeletionJobId,
    requestId: asRequestId(row.request_id),
    customerId: row.customer_id as CustomerId,
    state: row.state,
    attempt: row.attempt,
    maxAttempts: row.max_attempts,
    nextAttemptAt: row.next_attempt_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  if (row.lease_owner !== null) job.leaseOwner = row.lease_owner;
  if (row.lease_expires_at !== null) job.leaseExpiresAt = row.lease_expires_at;
  if (row.last_error_code !== null) job.lastErrorCode = row.last_error_code;

  return job;
}

function mapStep(row: StepRow): CustomerDeletionStep {
  const step: CustomerDeletionStep = {
    requestId: asRequestId(row.request_id),
    step: row.step,
    status: row.status,
    attempt: row.attempt,
    updatedAt: row.updated_at,
  };

  if (row.last_error_code !== null) step.lastErrorCode = row.last_error_code;

  return step;
}

function mapTarget(row: TargetRow): StorageTarget {
  const target: StorageTarget = {
    targetId: row.id,
    requestId: asRequestId(row.request_id),
    bucket: row.bucket,
    objectPath: row.object_path,
    status: row.status,
    attempt: row.attempt,
  };

  if (row.last_error_code !== null) target.lastErrorCode = row.last_error_code;

  return target;
}

function asRequestId(value: string): DeletionRequestId {
  return value as DeletionRequestId;
}

function normalizeSupabaseUrl(value: string): string {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error("Supabase URL must be a valid URL.");
  }

  const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";

  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
    throw new Error("Supabase URL must use HTTPS, except for localhost development.");
  }

  return url.toString().replace(/\/+$/, "");
}

function requireServiceRoleKey(value: string): string {
  const trimmed = value.trim();

  if (trimmed.length < 20) {
    throw new Error("A Supabase service-role key is required for server-side deletion.");
  }

  if (/\s/.test(trimmed)) {
    throw new Error("Supabase service-role key must not contain whitespace.");
  }

  return trimmed;
}
