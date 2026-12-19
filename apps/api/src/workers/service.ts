import { isUuid } from "@formpilot/shared/ids";
import type {
  AuthenticatedJobContextData,
  JobClaim,
  Lease,
  WorkerIdentity,
} from "@formpilot/shared/jobs";
import type { JobTokenIssuer } from "./job-token-issuer.js";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";

export type WorkerApiServiceOptions = {
  supabase: SupabaseServerConfig;
  issuer: JobTokenIssuer;
  now?: () => Date;
};

type JobRow = {
  id: string;
  tenant_id: string;
  customer_id: string;
  application_id: string;
  status: string;
  attempt: number;
  idempotency_key: string;
  lease_id: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  snapshot_id: string | null;
  snapshot_hash: string | null;
  integration_id: string | null;
  integration_revision_id: string | null;
};

type SubmissionAttemptRow = {
  id: string;
  status: string;
  receipt_reference: string | null;
  error_code: string | null;
};

type AuthorizationRow = {
  job_id?: unknown;
  authorization_version?: unknown;
  revoked_at?: unknown;
  revoked_reason?: unknown;
};

const SAFE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const DEFAULT_LEASE_MS = 120_000;

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeErrorCode(value: unknown, fallback: string): string {
  if (typeof value === "string" && SAFE_CODE_PATTERN.test(value.trim())) {
    return value.trim();
  }
  return fallback;
}

function parseJobRow(value: unknown): JobRow | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.tenant_id !== "string" ||
    typeof value.customer_id !== "string" ||
    typeof value.application_id !== "string" ||
    typeof value.status !== "string" ||
    typeof value.attempt !== "number" ||
    typeof value.idempotency_key !== "string"
  ) {
    return null;
  }
  return {
    id: value.id,
    tenant_id: value.tenant_id,
    customer_id: value.customer_id,
    application_id: value.application_id,
    status: value.status,
    attempt: value.attempt,
    idempotency_key: value.idempotency_key,
    lease_id: typeof value.lease_id === "string" ? value.lease_id : null,
    lease_owner: typeof value.lease_owner === "string" ? value.lease_owner : null,
    lease_expires_at: typeof value.lease_expires_at === "string" ? value.lease_expires_at : null,
    snapshot_id: typeof value.snapshot_id === "string" ? value.snapshot_id : null,
    snapshot_hash: typeof value.snapshot_hash === "string" ? value.snapshot_hash : null,
    integration_id: typeof value.integration_id === "string" ? value.integration_id : null,
    integration_revision_id:
      typeof value.integration_revision_id === "string" ? value.integration_revision_id : null,
  };
}

function parseAuthorizationVersion(value: unknown): {
  authorizationVersion: number;
  revokedAt: string | null;
  revokedReason: string | null;
} {
  if (!isRecord(value)) {
    throw new ApiError("dependency_unavailable", "Worker authorization state was invalid.");
  }
  const record = value as AuthorizationRow;
  if (
    typeof record.authorization_version !== "number" ||
    !Number.isInteger(record.authorization_version) ||
    record.authorization_version < 1
  ) {
    throw new ApiError("dependency_unavailable", "Worker authorization version was invalid.");
  }
  return {
    authorizationVersion: record.authorization_version,
    revokedAt: typeof record.revoked_at === "string" ? record.revoked_at : null,
    revokedReason: typeof record.revoked_reason === "string" ? record.revoked_reason : null,
  };
}

function parseLease(lease: unknown): Lease {
  if (!isRecord(lease)) {
    throw new ApiError("validation_error", "Worker lease is invalid.");
  }
  const record = lease as Record<string, unknown>;
  if (
    typeof record.leaseId !== "string" ||
    typeof record.jobId !== "string" ||
    typeof record.workerId !== "string" ||
    typeof record.instanceId !== "string" ||
    typeof record.attempt !== "number" ||
    typeof record.expiresAt !== "string"
  ) {
    throw new ApiError("validation_error", "Worker lease is invalid.");
  }
  return {
    leaseId: record.leaseId,
    jobId: record.jobId,
    workerId: record.workerId,
    instanceId: record.instanceId,
    attempt: record.attempt,
    expiresAt: record.expiresAt,
  };
}

export class WorkerApiService {
  private readonly client: SupabaseRestClient;
  private readonly issuer: JobTokenIssuer;
  private readonly now: () => Date;

  constructor(options: WorkerApiServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.issuer = options.issuer;
    this.now = options.now ?? (() => new Date());
  }

  async claim(worker: WorkerIdentity): Promise<{ claim: JobClaim; jobToken: string } | null> {
    if (worker.pool !== "browser") {
      // AI extraction/mapping currently runs through the trusted API
      // orchestrator with server-side provider credentials. There is no
      // API-mediated AI worker queue yet; return no claim rather than falling
      // back to direct database access.
      return null;
    }

    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/worker_browser_job_claim", {
        method: "POST",
        body: JSON.stringify({
          p_worker_id: worker.workerId,
          p_lease_ms: DEFAULT_LEASE_MS,
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Worker job claim is unavailable.");
    }

    if (raw === null) return null;
    const row = parseJobRow(raw);
    if (
      row === null ||
      row.status !== "submitting" ||
      row.lease_id === null ||
      row.lease_owner !== worker.workerId ||
      row.lease_expires_at === null ||
      row.snapshot_id === null ||
      row.snapshot_hash === null ||
      row.integration_id === null ||
      !SHA256_HEX_PATTERN.test(row.snapshot_hash) ||
      !isUuid(row.snapshot_id) ||
      !isUuid(row.integration_id)
    ) {
      throw new ApiError("dependency_unavailable", "Claimed worker job payload was invalid.");
    }

    let authRaw: unknown;
    try {
      authRaw = await this.client.json<unknown>("/rest/v1/rpc/worker_job_authorization_ensure", {
        method: "POST",
        body: JSON.stringify({ p_job_id: row.id }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Worker authorization state is unavailable.");
    }
    const auth = parseAuthorizationVersion(authRaw);

    if (auth.revokedAt !== null) {
      await this.releaseLease(row.id, row.lease_id, "failed", "authorization_revoked");
      return null;
    }

    const issued = this.issuer.sign({
      jobId: row.id,
      tenantId: row.tenant_id,
      customerId: row.customer_id,
      applicationId: row.application_id,
      jobType: "submit",
      scope: "submission.execute",
      workerPool: "browser",
      attempt: row.attempt,
      authorizationVersion: auth.authorizationVersion,
      workerId: worker.workerId,
      instanceId: worker.instanceId,
      leaseId: row.lease_id,
      snapshotId: row.snapshot_id,
      snapshotHash: row.snapshot_hash,
      integrationId: row.integration_id,
    });

    const claim: JobClaim = {
      jobId: row.id,
      tenantId: row.tenant_id,
      customerId: row.customer_id,
      applicationId: row.application_id,
      jobType: "submit",
      attempt: row.attempt,
      authorizationVersion: auth.authorizationVersion,
      workerPool: "browser",
      workerId: worker.workerId,
      instanceId: worker.instanceId,
      leaseId: row.lease_id,
      idempotencyKey: row.idempotency_key,
      expiresAt: row.lease_expires_at,
      snapshotId: row.snapshot_id,
      snapshotHash: row.snapshot_hash,
      integrationId: row.integration_id,
    };

    return { claim, jobToken: issued.token };
  }

  async loadContext(input: {
    jobId: string;
    tenantId: string;
    workerId: string;
    instanceId: string;
    leaseId: string;
  }): Promise<AuthenticatedJobContextData> {
    if (
      !isUuid(input.jobId) ||
      !isUuid(input.tenantId) ||
      !isUuid(input.leaseId) ||
      input.workerId.trim().length === 0 ||
      input.instanceId.trim().length === 0
    ) {
      throw new ApiError("validation_error", "Worker context request is invalid.");
    }

    let rows: JobRow[];
    try {
      rows = await this.client.json<JobRow[]>(
        `/rest/v1/automation_jobs?${query({
          id: `eq.${input.jobId}`,
          tenant_id: `eq.${input.tenantId}`,
          lease_id: `eq.${input.leaseId}`,
          lease_owner: `eq.${input.workerId}`,
          select:
            "id,tenant_id,customer_id,application_id,status,attempt,idempotency_key,lease_id,lease_owner,lease_expires_at,snapshot_id,snapshot_hash,integration_id,integration_revision_id",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Worker context is unavailable.");
    }

    const row = rows[0];
    if (
      row === undefined ||
      row.status !== "submitting" ||
      row.lease_expires_at === null ||
      Date.parse(row.lease_expires_at) <= this.now().getTime() ||
      row.snapshot_id === null ||
      row.snapshot_hash === null ||
      row.integration_id === null
    ) {
      throw new ApiError("conflict", "Worker job lease is invalid or expired.");
    }

    const auth = await this.ensureAuthorization(row.id);
    if (auth.revokedAt !== null) {
      throw new ApiError("forbidden", "Worker job authorization was revoked.");
    }

    return {
      jobId: row.id,
      tenantId: row.tenant_id,
      customerId: row.customer_id,
      applicationId: row.application_id,
      jobType: "submit",
      attempt: row.attempt,
      authorizationVersion: auth.authorizationVersion,
      workerPool: "browser",
      workerId: input.workerId,
      instanceId: input.instanceId,
      leaseId: input.leaseId,
      snapshotId: row.snapshot_id,
      snapshotHash: row.snapshot_hash,
      integrationId: row.integration_id,
    };
  }

  async heartbeat(leaseInput: Lease): Promise<Lease> {
    const lease = parseLease(leaseInput);
    if (!isUuid(lease.jobId) || !isUuid(lease.leaseId)) {
      throw new ApiError("validation_error", "Worker lease is invalid.");
    }

    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/worker_job_heartbeat", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: lease.jobId,
          p_lease_id: lease.leaseId,
          p_lease_ms: DEFAULT_LEASE_MS,
        }),
      });
    } catch {
      throw new ApiError("conflict", "Worker lease could not be renewed.");
    }

    const row = parseJobRow(raw);
    if (
      row === null ||
      row.lease_id !== lease.leaseId ||
      row.lease_owner !== lease.workerId ||
      row.lease_expires_at === null
    ) {
      throw new ApiError("conflict", "Worker lease could not be renewed.");
    }

    return { ...lease, attempt: row.attempt, expiresAt: row.lease_expires_at };
  }

  async complete(leaseInput: Lease): Promise<void> {
    const lease = parseLease(leaseInput);
    const row = await this.requireLeasedJob(lease);

    if (row.status !== "submitting") {
      await this.releaseLease(row.id, lease.leaseId, "completed");
      return;
    }

    let attempts: SubmissionAttemptRow[];
    try {
      attempts = await this.client.json<SubmissionAttemptRow[]>(
        `/rest/v1/submission_attempts?${query({
          job_id: `eq.${lease.jobId}`,
          select: "id,status,receipt_reference,error_code",
          order: "created_at.desc",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Submission result state is unavailable.");
    }

    const attempt = attempts[0];
    const terminal = this.terminalOutcome(attempt);

    try {
      await this.client.json("/rest/v1/rpc/automation_job_transition", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: row.id,
          p_expected_status: "submitting",
          p_next_status: terminal.nextStatus,
          p_stage: terminal.stage,
          p_patch: terminal.patch,
          p_metadata: {
            output_refs: terminal.outputRefs,
            stage_status: "succeeded",
          },
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Automation job completion transition failed.");
    }

    try {
      await this.releaseLease(row.id, lease.leaseId, "completed");
    } catch {
      // The job is already in a terminal state; a stale lease field on a
      // terminal job cannot be reclaimed (claim only selects submitting jobs).
    }
  }

  async fail(leaseInput: Lease, reason: string): Promise<void> {
    const lease = parseLease(leaseInput);
    const safeReason = safeErrorCode(reason, "worker_failed");
    await this.requireLeasedJob(lease);
    await this.releaseLease(lease.jobId, lease.leaseId, "failed", safeReason);
    await this.recordAttemptResultSafe(lease.jobId, "failed", safeReason);
  }

  async cancel(leaseInput: Lease): Promise<void> {
    const lease = parseLease(leaseInput);
    const row = await this.requireLeasedJob(lease);

    if (row.status === "submitting") {
      try {
        await this.client.json("/rest/v1/rpc/automation_job_transition", {
          method: "POST",
          body: JSON.stringify({
            p_job_id: row.id,
            p_expected_status: "submitting",
            p_next_status: "failed",
            p_stage: "submission",
            p_patch: { error_code: "worker_cancelled" },
            p_metadata: {
              output_refs: { submissionStatus: "cancelled" },
              stage_status: "failed",
              error_code: "worker_cancelled",
            },
          }),
        });
      } catch {
        throw new ApiError("conflict", "Worker job could not be cancelled.");
      }
    }

    await this.recordAttemptResultSafe(lease.jobId, "cancelled", "worker_cancelled");
    try {
      await this.releaseLease(row.id, lease.leaseId, "completed");
    } catch {
      // Terminal job; lease cleanup is best-effort.
    }
  }

  async consumeReplay(jtiHash: string, expiresAt: number): Promise<"consumed" | "duplicate"> {
    const normalized = jtiHash.trim().toLowerCase();
    if (!SHA256_HEX_PATTERN.test(normalized) || !Number.isInteger(expiresAt) || expiresAt <= 0) {
      throw new ApiError("validation_error", "Replay consumption request is invalid.");
    }

    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/worker_job_token_consume_replay", {
        method: "POST",
        body: JSON.stringify({
          p_jti_hash: normalized,
          p_expires_at: new Date(expiresAt * 1000).toISOString(),
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Replay store is unavailable.");
    }

    if (!isRecord(raw) || typeof raw.consumed !== "boolean") {
      throw new ApiError("dependency_unavailable", "Replay store response was invalid.");
    }

    return raw.consumed ? "consumed" : "duplicate";
  }

  async checkRevocation(input: {
    jtiHash: string;
    jobId: string;
    authorizationVersion: number;
    expectedAuthorizationVersion: number;
    attempt: number;
    expiresAt: number;
  }): Promise<"active" | "revoked" | "superseded"> {
    if (
      !isUuid(input.jobId) ||
      !Number.isInteger(input.authorizationVersion) ||
      input.authorizationVersion < 1 ||
      !Number.isInteger(input.expectedAuthorizationVersion) ||
      input.expectedAuthorizationVersion < 1
    ) {
      throw new ApiError("validation_error", "Revocation check request is invalid.");
    }

    if (input.authorizationVersion !== input.expectedAuthorizationVersion) {
      return "superseded";
    }

    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/worker_job_token_check_revocation", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: input.jobId,
          p_authorization_version: input.authorizationVersion,
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Revocation provider is unavailable.");
    }

    if (raw === "active" || raw === "revoked" || raw === "superseded") {
      return raw;
    }

    throw new ApiError("dependency_unavailable", "Revocation provider response was invalid.");
  }

  async revokeJob(jobId: string, reason: string): Promise<{ authorizationVersion: number }> {
    if (!isUuid(jobId)) {
      throw new ApiError("validation_error", "Job ID is invalid.");
    }
    const safeReason = safeErrorCode(reason, "revoked");

    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/worker_job_authorization_revoke", {
        method: "POST",
        body: JSON.stringify({ p_job_id: jobId, p_reason: safeReason }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Worker authorization revocation failed.");
    }

    const parsed = parseAuthorizationVersion(raw);
    return { authorizationVersion: parsed.authorizationVersion };
  }

  private async ensureAuthorization(jobId: string) {
    try {
      const raw = await this.client.json<unknown>("/rest/v1/rpc/worker_job_authorization_ensure", {
        method: "POST",
        body: JSON.stringify({ p_job_id: jobId }),
      });
      return parseAuthorizationVersion(raw);
    } catch {
      throw new ApiError("dependency_unavailable", "Worker authorization state is unavailable.");
    }
  }

  private async requireLeasedJob(lease: Lease): Promise<JobRow> {
    if (!isUuid(lease.jobId) || !isUuid(lease.leaseId)) {
      throw new ApiError("validation_error", "Worker lease is invalid.");
    }
    let rows: JobRow[];
    try {
      rows = await this.client.json<JobRow[]>(
        `/rest/v1/automation_jobs?${query({
          id: `eq.${lease.jobId}`,
          lease_id: `eq.${lease.leaseId}`,
          lease_owner: `eq.${lease.workerId}`,
          select:
            "id,tenant_id,customer_id,application_id,status,attempt,idempotency_key,lease_id,lease_owner,lease_expires_at,snapshot_id,snapshot_hash,integration_id,integration_revision_id",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Worker lease state is unavailable.");
    }
    const row = rows[0];
    if (row === undefined || row.lease_id !== lease.leaseId || row.lease_owner !== lease.workerId) {
      throw new ApiError("conflict", "Worker lease is invalid or expired.");
    }
    return row;
  }

  private terminalOutcome(attempt: SubmissionAttemptRow | undefined): {
    nextStatus: "submitted" | "needs_review" | "failed";
    stage: "submission" | "evidence";
    patch: Record<string, unknown>;
    outputRefs: Record<string, unknown>;
  } {
    if (attempt !== undefined) {
      if (attempt.status === "submitted") {
        return {
          nextStatus: "submitted",
          stage: "evidence",
          patch: {
            ...(attempt.receipt_reference === null
              ? {}
              : { receipt_reference: attempt.receipt_reference }),
          },
          outputRefs: {
            receiptReference: attempt.receipt_reference,
            attemptId: attempt.id,
          },
        };
      }
      if (attempt.status === "needs_review") {
        return {
          nextStatus: "needs_review",
          stage: "submission",
          patch: {
            ...(attempt.error_code === null ? {} : { error_code: attempt.error_code }),
          },
          outputRefs: { submissionStatus: "needs_review", attemptId: attempt.id },
        };
      }
      if (attempt.status === "failed") {
        return {
          nextStatus: "failed",
          stage: "submission",
          patch: { error_code: safeErrorCode(attempt.error_code, "submission_failed") },
          outputRefs: { submissionStatus: "failed", attemptId: attempt.id },
        };
      }
      if (attempt.status === "cancelled") {
        return {
          nextStatus: "failed",
          stage: "submission",
          patch: { error_code: "submission_cancelled" },
          outputRefs: { submissionStatus: "cancelled", attemptId: attempt.id },
        };
      }
    }

    return {
      nextStatus: "needs_review",
      stage: "submission",
      patch: { error_code: "worker_completion_unconfirmed" },
      outputRefs: {
        submissionStatus: "needs_review",
        ...(attempt === undefined ? {} : { attemptId: attempt.id }),
      },
    };
  }

  private async releaseLease(
    jobId: string,
    leaseId: string,
    outcome: "completed" | "failed",
    errorCode?: string,
  ): Promise<void> {
    try {
      await this.client.json("/rest/v1/rpc/automation_job_complete_attempt", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: jobId,
          p_lease_id: leaseId,
          p_outcome: outcome,
          p_error_code: errorCode ?? null,
          p_retry_after_ms: null,
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Worker lease release failed.");
    }
  }

  private async recordAttemptResultSafe(
    jobId: string,
    status: "failed" | "cancelled",
    errorCode: string,
  ): Promise<void> {
    try {
      const attempts = await this.client.json<SubmissionAttemptRow[]>(
        `/rest/v1/submission_attempts?${query({
          job_id: `eq.${jobId}`,
          select: "id,status,receipt_reference,error_code",
          order: "created_at.desc",
          limit: "1",
        })}`,
      );
      const attempt = attempts[0];
      if (attempt === undefined) return;
      if (status === "cancelled" && attempt.status !== "authorized") return;
      if (
        status === "failed" &&
        attempt.status !== "authorized" &&
        attempt.status !== "external_started" &&
        attempt.status !== "needs_review"
      ) {
        return;
      }
      await this.client.json("/rest/v1/rpc/submission_attempt_record_result", {
        method: "POST",
        body: JSON.stringify({
          p_attempt_id: attempt.id,
          p_status: status,
          p_receipt_reference: null,
          p_evidence_hashes: { errorCode },
          p_error_code: errorCode,
        }),
      });
    } catch {
      // Best-effort attempt cleanup; job failure is authoritative.
    }
  }
}
