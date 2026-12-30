import { createHash } from "node:crypto";
import { validateIntegrationSpec, type IntegrationSpec } from "@formpilot/shared/integrations";
import { isUuid } from "@formpilot/shared/ids";
import type {
  AuthenticatedJobContextData,
  JobClaim,
  Lease,
  WorkerIdentity,
} from "@formpilot/shared/jobs";
import type { JobApproval, JobTokenClaims } from "@formpilot/shared/job-token";
import { encodeStoragePath } from "../documents/supabase-rest.js";
import type { JobTokenIssuer } from "./job-token-issuer.js";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";
import { BrowserRelayService } from "../handoffs/relay-service.js";
import { AiWorkerService, type AiCompletionHandler } from "./ai-service.js";

export type WorkerApiServiceOptions = {
  supabase: SupabaseServerConfig;
  issuer: JobTokenIssuer;
  now?: () => Date;
  loadObject?: (input: {
    bucket: string;
    path: string;
  }) => Promise<{ bytes: Uint8Array; contentType?: string }>;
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

export type WorkerJobBundle = {
  integrationRevisionId: string;
  integrationSpec: IntegrationSpec;
  idempotencyKey: string;
  fields: Array<{ fieldKey: string; value: string }>;
  documents: Array<{ documentVersionId: string; storageRef: string }>;
};

export type WorkerSubmissionAuthorizationInput = {
  tenantId: string;
  customerId: string;
  applicationId: string;
  jobId: string;
  snapshotId: string;
  snapshotHash: string;
  integrationId: string;
  integrationRevisionId: string;
  idempotencyKey: string;
};

export type WorkerSubmissionAuthorizationDecision =
  | { allowed: true; attemptId: string; resume: boolean }
  | { allowed: false; reason: string };

export type WorkerHandoffInput = {
  tenantId: string;
  customerId: string;
  applicationId: string;
  jobId: string;
  handoffType: string;
  mode: "assisted_kiosk" | "remote_handoff";
  reason: string;
  instructions?: string;
  expiresAt: string;
};

export type WorkerDocumentContent = {
  bytes: Buffer;
  mimeType:
    | "application/pdf"
    | "image/jpeg"
    | "image/png"
    | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
};

type SnapshotFieldRecord = {
  fieldKey?: unknown;
  field_key?: unknown;
  value?: unknown;
  field_value?: unknown;
  kind?: unknown;
  documentVersionId?: unknown;
  requirementKey?: unknown;
};

const SAFE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const DEFAULT_LEASE_MS = 120_000;

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

/**
 * The job-token v2 contract pairs each approvalId with an approvalRequestId.
 * The current approval tables record approvals directly (no separate
 * approval_requests table), so derive a stable RFC 4122-shaped request UUID
 * from the immutable approval row id. Claim and context derive the same value.
 */
function derivedApprovalRequestId(approvalId: string): string {
  const bytes = createHash("sha256")
    .update(`formpilot:approval-request:${approvalId}`, "utf8")
    .digest()
    .subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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
  private readonly loadObjectImpl?: (input: {
    bucket: string;
    path: string;
  }) => Promise<{ bytes: Uint8Array; contentType?: string }>;
  readonly ai: AiWorkerService;
  readonly relay: BrowserRelayService;

  constructor(options: WorkerApiServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.issuer = options.issuer;
    this.now = options.now ?? (() => new Date());
    if (options.loadObject !== undefined) {
      this.loadObjectImpl = options.loadObject;
    }
    this.ai = new AiWorkerService({
      supabase: options.supabase,
      issuer: options.issuer,
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.loadObject === undefined ? {} : { loadObject: options.loadObject }),
    });
    this.relay = new BrowserRelayService({
      supabase: options.supabase,
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  }

  setAiCompletionHandler(handler: AiCompletionHandler | undefined): void {
    this.ai.setCompletionHandler(handler);
  }

  async claim(
    worker: WorkerIdentity,
    options: { organizationId?: string } = {},
  ): Promise<{ claim: JobClaim; jobToken: string } | null> {
    if (worker.pool === "ai") {
      return this.ai.claim(worker);
    }
    if (worker.pool !== "browser") {
      return null;
    }

    const organizationId = options.organizationId;
    if (organizationId !== undefined && !isUuid(organizationId)) {
      throw new ApiError("forbidden", "Worker token scope is invalid.");
    }

    let raw: unknown;
    try {
      raw = await this.client.json<unknown>(
        organizationId === undefined
          ? "/rest/v1/rpc/worker_browser_job_claim"
          : "/rest/v1/rpc/worker_browser_job_claim_for_org",
        {
          method: "POST",
          body: JSON.stringify(
            organizationId === undefined
              ? {
                  p_worker_id: worker.workerId,
                  p_lease_ms: DEFAULT_LEASE_MS,
                }
              : {
                  p_worker_id: worker.workerId,
                  p_lease_ms: DEFAULT_LEASE_MS,
                  p_organization_id: organizationId,
                },
          ),
        },
      );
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

    let approvals: JobApproval[];
    try {
      approvals = await this.loadSubmitApprovals({
        applicationId: row.application_id,
        customerId: row.customer_id,
        snapshotId: row.snapshot_id,
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === "conflict") {
        await this.releaseLease(row.id, row.lease_id, "failed", "approval_missing");
        return null;
      }
      throw error;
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
      approvals,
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
      approvals,
    };

    return { claim, jobToken: issued.token };
  }

  private async loadSubmitApprovals(input: {
    applicationId: string;
    customerId: string;
    snapshotId: string;
  }): Promise<JobApproval[]> {
    let internalRows: Array<{ id?: unknown }>;
    let customerRows: Array<{ id?: unknown }>;
    try {
      [internalRows, customerRows] = await Promise.all([
        this.client.json<Array<{ id?: unknown }>>(
          `/rest/v1/application_reviews?${query({
            application_id: `eq.${input.applicationId}`,
            customer_id: `eq.${input.customerId}`,
            decision: "eq.approved",
            select: "id",
            order: "created_at.desc",
            limit: "1",
          })}`,
        ),
        this.client.json<Array<{ id?: unknown }>>(
          `/rest/v1/application_customer_approvals?${query({
            application_id: `eq.${input.applicationId}`,
            customer_id: `eq.${input.customerId}`,
            snapshot_id: `eq.${input.snapshotId}`,
            decision: "eq.approved",
            select: "id",
            order: "created_at.desc",
            limit: "1",
          })}`,
        ),
      ]);
    } catch {
      throw new ApiError("dependency_unavailable", "Worker job approvals are unavailable.");
    }

    const internalApprovalId = internalRows[0]?.id;
    const customerApprovalId = customerRows[0]?.id;

    if (
      typeof internalApprovalId !== "string" ||
      !isUuid(internalApprovalId) ||
      typeof customerApprovalId !== "string" ||
      !isUuid(customerApprovalId) ||
      internalApprovalId === customerApprovalId
    ) {
      throw new ApiError("conflict", "Worker job approvals are missing or invalid.");
    }

    const internalRequestId = derivedApprovalRequestId(internalApprovalId);
    const customerRequestId = derivedApprovalRequestId(customerApprovalId);

    if (internalRequestId === customerRequestId) {
      throw new ApiError("conflict", "Worker job approvals are missing or invalid.");
    }

    return [
      {
        approvalId: internalApprovalId,
        approvalRequestId: internalRequestId,
        role: "internal_review",
      },
      {
        approvalId: customerApprovalId,
        approvalRequestId: customerRequestId,
        role: "customer",
      },
    ];
  }

  async loadContext(
    input: {
      jobId: string;
      tenantId: string;
      workerId: string;
      instanceId: string;
      leaseId: string;
    },
    allowedOrganizationId?: string,
  ): Promise<AuthenticatedJobContextData> {
    if (
      !isUuid(input.jobId) ||
      !isUuid(input.tenantId) ||
      !isUuid(input.leaseId) ||
      input.workerId.trim().length === 0 ||
      input.instanceId.trim().length === 0
    ) {
      throw new ApiError("validation_error", "Worker context request is invalid.");
    }
    if (allowedOrganizationId !== undefined && input.tenantId !== allowedOrganizationId) {
      throw new ApiError("forbidden", "Worker token is not authorized for this job.");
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

    const approvals = await this.loadSubmitApprovals({
      applicationId: row.application_id,
      customerId: row.customer_id,
      snapshotId: row.snapshot_id,
    });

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
      approvals,
    };
  }

  async heartbeat(leaseInput: Lease, allowedOrganizationId?: string): Promise<Lease> {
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
    if (allowedOrganizationId !== undefined && row.tenant_id !== allowedOrganizationId) {
      throw new ApiError("forbidden", "Worker token is not authorized for this job.");
    }

    return { ...lease, attempt: row.attempt, expiresAt: row.lease_expires_at };
  }

  async complete(leaseInput: Lease, allowedOrganizationId?: string): Promise<void> {
    const lease = parseLease(leaseInput);
    const row = await this.requireLeasedJob(lease, allowedOrganizationId);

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

  async fail(leaseInput: Lease, reason: string, allowedOrganizationId?: string): Promise<void> {
    const lease = parseLease(leaseInput);
    const safeReason = safeErrorCode(reason, "worker_failed");
    await this.requireLeasedJob(lease, allowedOrganizationId);
    await this.releaseLease(lease.jobId, lease.leaseId, "failed", safeReason);
    await this.recordAttemptResultSafe(lease.jobId, "failed", safeReason);
  }

  async cancel(leaseInput: Lease, allowedOrganizationId?: string): Promise<void> {
    const lease = parseLease(leaseInput);
    const row = await this.requireLeasedJob(lease, allowedOrganizationId);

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

  async revokeJob(
    jobId: string,
    reason: string,
    allowedOrganizationId?: string,
  ): Promise<{ authorizationVersion: number }> {
    if (!isUuid(jobId)) {
      throw new ApiError("validation_error", "Job ID is invalid.");
    }
    if (allowedOrganizationId !== undefined) {
      let rows: Array<{ tenant_id?: unknown }>;
      try {
        rows = await this.client.json(
          `/rest/v1/automation_jobs?${query({
            id: `eq.${jobId}`,
            select: "tenant_id",
            limit: "1",
          })}`,
        );
      } catch {
        throw new ApiError("dependency_unavailable", "Worker job state is unavailable.");
      }
      const tenantId = rows[0]?.tenant_id;
      if (typeof tenantId !== "string") {
        throw new ApiError("not_found", "Worker job was not found.");
      }
      if (tenantId !== allowedOrganizationId) {
        throw new ApiError("forbidden", "Worker token is not authorized for this job.");
      }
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

  async loadBrowserBundle(
    claims: JobTokenClaims,
    input: {
      tenantId: string;
      customerId: string;
      applicationId: string;
      jobId: string;
      snapshotId: string;
      snapshotHash: string;
      integrationId: string;
    },
  ): Promise<WorkerJobBundle> {
    this.assertSubmissionClaims(claims, input);

    let jobRows: Array<{
      id: string;
      tenant_id: string;
      customer_id: string;
      application_id: string;
      idempotency_key: string;
      integration_id: string | null;
      integration_revision_id: string | null;
      snapshot_id: string | null;
      snapshot_hash: string | null;
    }>;
    try {
      jobRows = await this.client.json(
        `/rest/v1/automation_jobs?${query({
          id: `eq.${input.jobId}`,
          tenant_id: `eq.${input.tenantId}`,
          customer_id: `eq.${input.customerId}`,
          application_id: `eq.${input.applicationId}`,
          select:
            "id,tenant_id,customer_id,application_id,idempotency_key,integration_id,integration_revision_id,snapshot_id,snapshot_hash",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Worker job bundle is unavailable.");
    }
    const job = jobRows[0];
    if (
      job === undefined ||
      job.integration_id !== input.integrationId ||
      job.integration_revision_id === null ||
      job.snapshot_id !== input.snapshotId ||
      job.snapshot_hash !== input.snapshotHash
    ) {
      throw new ApiError("conflict", "Worker job bundle references are stale.");
    }

    let snapshots: Array<{ id: string; fields: unknown }>;
    try {
      snapshots = await this.client.json(
        `/rest/v1/application_snapshots?${query({
          id: `eq.${input.snapshotId}`,
          application_id: `eq.${input.applicationId}`,
          customer_id: `eq.${input.customerId}`,
          select: "id,fields",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Approved snapshot is unavailable.");
    }
    const snapshot = snapshots[0];
    if (snapshot === undefined || !Array.isArray(snapshot.fields)) {
      throw new ApiError("conflict", "Approved snapshot is missing or invalid.");
    }

    let revisions: Array<{ id: string; status: string; spec_json: unknown }>;
    try {
      revisions = await this.client.json(
        `/rest/v1/site_integration_revisions?${query({
          id: `eq.${job.integration_revision_id}`,
          integration_id: `eq.${input.integrationId}`,
          select: "id,status,spec_json",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Approved integration revision is unavailable.");
    }
    const revision = revisions[0];
    if (revision === undefined || revision.status !== "approved") {
      throw new ApiError("conflict", "Approved integration revision is unavailable.");
    }

    let spec: IntegrationSpec;
    try {
      spec = validateIntegrationSpec(revision.spec_json);
    } catch {
      throw new ApiError("conflict", "Approved integration spec is invalid.");
    }

    const fields: Array<{ fieldKey: string; value: string }> = [];
    const documents: Array<{ documentVersionId: string; storageRef: string }> = [];

    for (const rawEntry of snapshot.fields as unknown[]) {
      if (rawEntry === null || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
        continue;
      }
      const entry = rawEntry as SnapshotFieldRecord;
      if (entry.kind === "document") {
        if (typeof entry.documentVersionId === "string" && isUuid(entry.documentVersionId)) {
          documents.push({
            documentVersionId: entry.documentVersionId,
            storageRef: `worker-api://documents/${entry.documentVersionId}`,
          });
        }
        continue;
      }

      // Orchestrator snapshots use camelCase entries; staff manual-review
      // snapshots use snake_case (field_key/field_value). Accept both shapes.
      const semanticKey =
        typeof entry.fieldKey === "string"
          ? entry.fieldKey
          : typeof entry.field_key === "string"
            ? entry.field_key
            : undefined;
      const value =
        typeof entry.value === "string"
          ? entry.value
          : typeof entry.field_value === "string"
            ? entry.field_value
            : undefined;
      if (semanticKey === undefined || value === undefined || value.trim().length === 0) {
        continue;
      }
      const mapped = spec.fieldMap.find((candidate) => candidate.semanticKey === semanticKey);
      fields.push({ fieldKey: mapped?.externalKey ?? semanticKey, value });
    }

    let idempotencyKey = `${input.jobId}:${input.snapshotId}`;
    try {
      const attempts = await this.client.json<Array<{ idempotency_key: string }>>(
        `/rest/v1/submission_attempts?${query({
          job_id: `eq.${input.jobId}`,
          snapshot_id: `eq.${input.snapshotId}`,
          integration_id: `eq.${input.integrationId}`,
          select: "idempotency_key",
          order: "created_at.desc",
          limit: "1",
        })}`,
      );
      const existingKey = attempts[0]?.idempotency_key;
      if (typeof existingKey === "string" && existingKey.length > 0) {
        idempotencyKey = existingKey;
      }
    } catch {
      // Fall back to the deterministic orchestrator key below.
    }

    return {
      integrationRevisionId: revision.id,
      integrationSpec: spec,
      idempotencyKey,
      fields,
      documents,
    };
  }

  async authorizeSubmission(
    claims: JobTokenClaims,
    input: WorkerSubmissionAuthorizationInput,
  ): Promise<WorkerSubmissionAuthorizationDecision> {
    this.assertSubmissionClaims(claims, input);

    let revisions: Array<{ integration_revision_id: string | null }>;
    try {
      revisions = await this.client.json(
        `/rest/v1/automation_jobs?${query({
          id: `eq.${input.jobId}`,
          select: "integration_revision_id",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Job integration state is unavailable.");
    }
    const integrationRevisionId = revisions[0]?.integration_revision_id ?? null;
    if (integrationRevisionId !== input.integrationRevisionId) {
      throw new ApiError("conflict", "Integration revision is stale.");
    }

    let approvalId: string | null = null;
    try {
      const approvals = await this.client.json<Array<{ id: string }>>(
        `/rest/v1/application_customer_approvals?${query({
          application_id: `eq.${input.applicationId}`,
          customer_id: `eq.${input.customerId}`,
          snapshot_id: `eq.${input.snapshotId}`,
          decision: "eq.approved",
          select: "id",
          order: "created_at.desc",
          limit: "1",
        })}`,
      );
      approvalId = approvals[0]?.id ?? null;

      const standing = await this.client.json<Array<{ id: string }>>(
        `/rest/v1/application_submit_authorizations?${query({
          tenant_id: `eq.${input.tenantId}`,
          customer_id: `eq.${input.customerId}`,
          application_id: `eq.${input.applicationId}`,
          integration_id: `eq.${input.integrationId}`,
          policy_mode: "eq.standing_authorization",
          status: "eq.active",
          revoked_at: "is.null",
          expires_at: `gt.${this.now().toISOString()}`,
          select: "id",
          limit: "1",
        })}`,
      );
      const policyMode = standing.length > 0 ? "standing_authorization" : "exact_snapshot_approval";

      const authorization = await this.client.json<Record<string, unknown>>(
        "/rest/v1/rpc/submission_attempt_authorize_with_policy",
        {
          method: "POST",
          body: JSON.stringify({
            p_tenant_id: input.tenantId,
            p_customer_id: input.customerId,
            p_application_id: input.applicationId,
            p_job_id: input.jobId,
            p_snapshot_id: input.snapshotId,
            p_snapshot_hash: input.snapshotHash,
            p_integration_id: input.integrationId,
            p_integration_revision_id: input.integrationRevisionId,
            p_idempotency_key: input.idempotencyKey,
            p_policy_mode: policyMode,
            p_approval_id: approvalId,
          }),
        },
      );

      if (authorization.allowed !== true) {
        return {
          allowed: false,
          reason: safeErrorCode(authorization.reason, "not_authorized"),
        };
      }
      const attemptId = authorization.attempt_id;
      if (typeof attemptId !== "string" || !isUuid(attemptId)) {
        throw new ApiError(
          "dependency_unavailable",
          "Submission authorization response was invalid.",
        );
      }
      return {
        allowed: true,
        attemptId,
        resume: authorization.resume === true,
      };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("dependency_unavailable", "Submission authorization is unavailable.");
    }
  }

  async markSubmissionExternalStarted(claims: JobTokenClaims, attemptId: string): Promise<void> {
    await this.requireAttemptForJob(claims, attemptId);
    try {
      await this.client.json("/rest/v1/rpc/submission_attempt_mark_external_started", {
        method: "POST",
        body: JSON.stringify({ p_attempt_id: attemptId }),
      });
    } catch {
      throw new ApiError("conflict", "Submission attempt could not be marked started.");
    }
  }

  async recordSubmissionResult(
    claims: JobTokenClaims,
    input: {
      attemptId: string;
      status: "submitted" | "failed" | "cancelled" | "needs_review";
      receiptReference?: string;
      evidence: Record<string, unknown>;
      errorCode?: string;
    },
  ): Promise<void> {
    await this.requireAttemptForJob(claims, input.attemptId);
    try {
      await this.client.json("/rest/v1/rpc/submission_attempt_record_result", {
        method: "POST",
        body: JSON.stringify({
          p_attempt_id: input.attemptId,
          p_status: input.status,
          p_receipt_reference: input.receiptReference ?? null,
          p_evidence_hashes: input.evidence,
          p_error_code: input.errorCode ?? null,
        }),
      });
    } catch {
      throw new ApiError("conflict", "Submission result could not be recorded.");
    }
  }

  async createHandoff(
    claims: JobTokenClaims,
    input: WorkerHandoffInput,
  ): Promise<{ handoffId: string; status: string; expiresAt: string }> {
    if (
      claims.scope !== "submission.execute" ||
      claims.worker_pool !== "browser" ||
      claims.sub !== input.jobId ||
      claims.tenant_id !== input.tenantId ||
      claims.customer_id !== input.customerId ||
      claims.application_id !== input.applicationId
    ) {
      throw new ApiError("forbidden", "Job token does not authorize this handoff.");
    }
    let raw: Record<string, unknown>;
    try {
      raw = await this.client.json<Record<string, unknown>>("/rest/v1/rpc/human_handoff_create", {
        method: "POST",
        body: JSON.stringify({
          p_tenant_id: input.tenantId,
          p_customer_id: input.customerId,
          p_application_id: input.applicationId,
          p_job_id: input.jobId,
          p_handoff_type: input.handoffType,
          p_reason: input.reason,
          p_mode: input.mode,
          p_instructions: input.instructions ?? null,
          p_expires_at: input.expiresAt,
        }),
      });
    } catch {
      throw new ApiError("conflict", "Human handoff could not be created.");
    }
    if (
      typeof raw.id !== "string" ||
      typeof raw.status !== "string" ||
      typeof raw.expires_at !== "string"
    ) {
      throw new ApiError("dependency_unavailable", "Human handoff response was invalid.");
    }
    return { handoffId: raw.id, status: raw.status, expiresAt: raw.expires_at };
  }

  async loadAuthorizedDocument(
    claims: JobTokenClaims,
    documentVersionId: string,
  ): Promise<WorkerDocumentContent> {
    if (
      claims.scope !== "submission.execute" ||
      claims.worker_pool !== "browser" ||
      !isUuid(documentVersionId)
    ) {
      throw new ApiError("forbidden", "Job token does not authorize document access.");
    }

    let jobs: Array<{ snapshot_id: string | null }>;
    try {
      jobs = await this.client.json(
        `/rest/v1/automation_jobs?${query({
          id: `eq.${claims.sub}`,
          select: "snapshot_id",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Job snapshot state is unavailable.");
    }
    const snapshotId = jobs[0]?.snapshot_id;
    if (typeof snapshotId !== "string" || !isUuid(snapshotId)) {
      throw new ApiError("forbidden", "Job snapshot is unavailable.");
    }

    let snapshots: Array<{ fields: unknown }>;
    try {
      snapshots = await this.client.json(
        `/rest/v1/application_snapshots?${query({
          id: `eq.${snapshotId}`,
          application_id: `eq.${claims.application_id}`,
          customer_id: `eq.${claims.customer_id}`,
          select: "fields",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Snapshot is unavailable.");
    }
    const fields = snapshots[0]?.fields;
    if (
      !Array.isArray(fields) ||
      !fields.some(
        (entry) =>
          entry !== null &&
          typeof entry === "object" &&
          !Array.isArray(entry) &&
          (entry as SnapshotFieldRecord).kind === "document" &&
          (entry as SnapshotFieldRecord).documentVersionId === documentVersionId,
      )
    ) {
      throw new ApiError("forbidden", "Document is not bound to this approved snapshot.");
    }

    let versions: Array<{
      id: string;
      scan_status: string;
      mime_type: string;
      clean_storage_bucket: string | null;
      clean_storage_path: string | null;
    }>;
    try {
      versions = await this.client.json(
        `/rest/v1/customer_document_versions?${query({
          id: `eq.${documentVersionId}`,
          customer_id: `eq.${claims.customer_id}`,
          select: "id,scan_status,mime_type,clean_storage_bucket,clean_storage_path",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Document metadata is unavailable.");
    }
    const version = versions[0];
    if (
      version === undefined ||
      version.scan_status !== "clean" ||
      version.clean_storage_bucket === null ||
      version.clean_storage_path === null ||
      version.clean_storage_bucket.trim().length === 0 ||
      version.clean_storage_path.trim().length === 0 ||
      (version.mime_type !== "application/pdf" &&
        version.mime_type !== "image/jpeg" &&
        version.mime_type !== "image/png" &&
        version.mime_type !==
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    ) {
      throw new ApiError("forbidden", "Document is not available for upload.");
    }

    let buffer: Buffer;
    if (this.loadObjectImpl !== undefined) {
      try {
        const loaded = await this.loadObjectImpl({
          bucket: version.clean_storage_bucket,
          path: version.clean_storage_path,
        });
        buffer = Buffer.from(loaded.bytes);
      } catch {
        throw new ApiError("dependency_unavailable", "Document bytes are unavailable.");
      }
    } else {
      let response: Response;
      try {
        response = await this.client.request(
          `/storage/v1/object/${encodeURIComponent(version.clean_storage_bucket)}/${encodeStoragePath(
            version.clean_storage_path,
          )}`,
          { method: "GET", headers: { Accept: "*/*" } },
        );
      } catch {
        throw new ApiError("dependency_unavailable", "Document bytes are unavailable.");
      }
      buffer = Buffer.from(await response.arrayBuffer());
    }
    if (buffer.length === 0 || buffer.length > 52_428_800) {
      throw new ApiError("conflict", "Document bytes are outside allowed limits.");
    }
    return { bytes: buffer, mimeType: version.mime_type };
  }

  private assertSubmissionClaims(
    claims: JobTokenClaims,
    input: {
      tenantId: string;
      customerId: string;
      applicationId: string;
      jobId: string;
      snapshotId: string;
      snapshotHash: string;
      integrationId: string;
    },
  ): void {
    if (
      claims.scope !== "submission.execute" ||
      claims.worker_pool !== "browser" ||
      claims.sub !== input.jobId ||
      claims.tenant_id !== input.tenantId ||
      claims.customer_id !== input.customerId ||
      claims.application_id !== input.applicationId ||
      claims.snapshot_id !== input.snapshotId ||
      claims.snapshot_hash !== input.snapshotHash ||
      claims.integration_id !== input.integrationId
    ) {
      throw new ApiError("forbidden", "Job token does not authorize this job bundle.");
    }
  }

  private async requireAttemptForJob(claims: JobTokenClaims, attemptId: string): Promise<void> {
    if (
      claims.scope !== "submission.execute" ||
      claims.worker_pool !== "browser" ||
      !isUuid(attemptId)
    ) {
      throw new ApiError("forbidden", "Job token does not authorize this submission attempt.");
    }
    let attempts: Array<{ id: string; job_id: string }>;
    try {
      attempts = await this.client.json(
        `/rest/v1/submission_attempts?${query({
          id: `eq.${attemptId}`,
          job_id: `eq.${claims.sub}`,
          tenant_id: `eq.${claims.tenant_id}`,
          customer_id: `eq.${claims.customer_id}`,
          select: "id,job_id",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Submission attempt state is unavailable.");
    }
    if (attempts[0]?.job_id !== claims.sub) {
      throw new ApiError("forbidden", "Submission attempt does not belong to this job.");
    }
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

  private async requireLeasedJob(lease: Lease, allowedOrganizationId?: string): Promise<JobRow> {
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
    if (allowedOrganizationId !== undefined && row.tenant_id !== allowedOrganizationId) {
      throw new ApiError("forbidden", "Worker token is not authorized for this job.");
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
