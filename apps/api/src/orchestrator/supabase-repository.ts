import { isUuid } from "@formpilot/shared/ids";
import type { AutomationJobStageName, AutomationJobStatus } from "@formpilot/shared/orchestrator";
import {
  SupabaseRestClient,
  SupabaseRequestError,
  type SupabaseServerConfig,
} from "../documents/supabase-rest.js";
import {
  OrchestratorError,
  type AutomationEventRecord,
  type AutomationJob,
  type AutomationJobRepository,
  type AutomationPlan,
  type AutomationStageRecord,
  type CreateAutomationJobRecord,
  type DocumentResumeCandidate,
} from "./types.js";

type AutomationJobRow = {
  id: string;
  tenant_id: string;
  customer_id: string;
  application_id: string;
  operator_member_id: string | null;
  status: string;
  instruction_text: string;
  instruction_hash: string;
  idempotency_key: string;
  plan_json: unknown;
  integration_id: string | null;
  integration_revision_id: string | null;
  requirement_set_id: string | null;
  gap_report_id: string | null;
  document_request_id: string | null;
  snapshot_id: string | null;
  snapshot_hash: string | null;
  receipt_reference: string | null;
  attempt: number;
  max_attempts: number;
  cost_budget_cents: number;
  cost_spent_cents: number;
  approval_required: boolean | null;
  approval_granted_at: string | null;
  approval_granted_by_member_id: string | null;
  pause_reason: string | null;
  resume_status: string | null;
  error_code: string | null;
  cancel_requested_at: string | null;
  lease_id: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  next_run_at: string;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
};

type ApplicationRow = {
  id: string;
};

type StageRow = {
  job_id: string;
  tenant_id: string;
  stage: string;
  status: string;
  attempt: number;
  input_refs: unknown;
  output_refs: unknown;
  error_code: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
};

type EventRow = {
  job_id: string;
  tenant_id: string;
  stage: string | null;
  event: string;
  actor_type: string;
  actor_member_id: string | null;
  metadata: unknown;
  created_at: string;
};

const SAFE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordOrEmpty(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function planFromRow(value: unknown): AutomationPlan | null {
  if (!isRecord(value)) {
    return null;
  }

  return value as unknown as AutomationPlan;
}

function parseStatus(value: string): AutomationJobStatus {
  return value as AutomationJobStatus;
}

function parseStage(value: string): AutomationJobStageName {
  return value as AutomationJobStageName;
}

function parseActor(value: string): AutomationEventRecord["actorType"] {
  return value === "staff" || value === "customer" || value === "worker" ? value : "system";
}

function parseStageStatus(value: string): AutomationStageRecord["status"] {
  return value === "failed" ? "failed" : "succeeded";
}

function mapJobRow(row: AutomationJobRow): AutomationJob {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    customerId: row.customer_id,
    applicationId: row.application_id,
    operatorMemberId: row.operator_member_id ?? "",
    status: parseStatus(row.status),
    instructionText: row.instruction_text,
    instructionHash: row.instruction_hash,
    idempotencyKey: row.idempotency_key,
    plan: planFromRow(row.plan_json),
    integrationId: row.integration_id,
    integrationRevisionId: row.integration_revision_id,
    requirementSetId: row.requirement_set_id,
    gapReportId: row.gap_report_id,
    documentRequestId: row.document_request_id,
    snapshotId: row.snapshot_id,
    snapshotHash: row.snapshot_hash,
    receiptReference: row.receipt_reference,
    attempt: row.attempt,
    maxAttempts: row.max_attempts,
    costBudgetCents: row.cost_budget_cents,
    costSpentCents: row.cost_spent_cents,
    approvalRequired: row.approval_required ?? false,
    approvalGrantedAt: row.approval_granted_at,
    approvalGrantedByMemberId: row.approval_granted_by_member_id,
    pauseReason: row.pause_reason,
    resumeStatus: row.resume_status === null ? null : parseStatus(row.resume_status),
    errorCode: row.error_code,
    cancelRequestedAt: row.cancel_requested_at,
    leaseId: row.lease_id,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    nextRunAt: row.next_run_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

function mapJobPatch(job: AutomationJob): Record<string, unknown> {
  return {
    plan_json: job.plan,
    integration_id: job.integrationId,
    integration_revision_id: job.integrationRevisionId,
    requirement_set_id: job.requirementSetId,
    gap_report_id: job.gapReportId,
    document_request_id: job.documentRequestId,
    snapshot_id: job.snapshotId,
    snapshot_hash: job.snapshotHash,
    receipt_reference: job.receiptReference,
    attempt: job.attempt,
    cost_spent_cents: job.costSpentCents,
    approval_required: job.approvalRequired,
    approval_granted_at: job.approvalGrantedAt,
    approval_granted_by_member_id: isUuid(job.approvalGrantedByMemberId)
      ? job.approvalGrantedByMemberId
      : null,
    pause_reason: job.pauseReason,
    resume_status: job.resumeStatus,
    error_code: job.errorCode,
    cancel_requested_at: job.cancelRequestedAt,
    lease_id: job.leaseId,
    lease_owner: job.leaseOwner,
    lease_expires_at: job.leaseExpiresAt,
    next_run_at: job.nextRunAt,
    started_at: job.startedAt,
    finished_at: job.finishedAt,
    status: job.status,
    updated_at: job.updatedAt,
  };
}

function mapStageRow(row: StageRow): AutomationStageRecord {
  const startedAt = row.started_at ?? row.created_at;
  return {
    jobId: row.job_id,
    tenantId: row.tenant_id,
    stage: parseStage(row.stage),
    status: parseStageStatus(row.status),
    attempt: row.attempt,
    inputRefs: recordOrEmpty(row.input_refs),
    outputRefs: recordOrEmpty(row.output_refs),
    errorCode: row.error_code,
    startedAt,
    finishedAt: row.finished_at ?? startedAt,
    createdAt: row.created_at,
  };
}

function mapEventRow(row: EventRow): AutomationEventRecord {
  return {
    jobId: row.job_id,
    tenantId: row.tenant_id,
    stage: row.stage === null ? null : parseStage(row.stage),
    event: row.event,
    actorType: parseActor(row.actor_type),
    actorMemberId: row.actor_member_id,
    metadata: recordOrEmpty(row.metadata),
    createdAt: row.created_at,
  };
}

function mapWriteError(error: unknown): never {
  if (error instanceof OrchestratorError) {
    throw error;
  }

  if (error instanceof SupabaseRequestError) {
    if (error.status === 404) {
      throw new OrchestratorError("job_not_found", "Automation job was not found.");
    }

    if (error.status === 409) {
      throw new OrchestratorError(
        "idempotency_conflict",
        "Idempotency key was reused for a different automation request.",
      );
    }

    if (error.status === 400 || error.status === 422) {
      throw new OrchestratorError(
        "invalid_transition",
        "Automation job update was rejected by the durable state guard.",
      );
    }
  }

  throw new OrchestratorError("invalid_transition", "Automation job persistence failed.");
}

/**
 * Durable Supabase/PostgREST repository for the API orchestrator runtime. All
 * writes go through the server-side service-role REST client; RLS remains
 * enabled and the database guard triggers enforce allowed state transitions,
 * immutable stages/events, and tool-independent audit events. Test-only
 * in-memory repositories must never be wired into the server runtime.
 */
export class SupabaseAutomationJobRepository implements AutomationJobRepository {
  private readonly client: SupabaseRestClient;

  constructor(config: SupabaseServerConfig) {
    this.client = new SupabaseRestClient(config);
  }

  async createJob(
    input: CreateAutomationJobRecord,
  ): Promise<{ job: AutomationJob; created: boolean }> {
    const existing = await this.selectOne(
      `/rest/v1/automation_jobs?${query({
        select: "*",
        tenant_id: `eq.${input.tenantId}`,
        idempotency_key: `eq.${input.idempotencyKey}`,
        limit: "1",
      })}`,
    );

    if (existing !== undefined) {
      const sameFingerprint =
        existing.customer_id === input.customerId &&
        existing.instruction_hash === input.instructionHash &&
        (input.applicationId === undefined || existing.application_id === input.applicationId);

      if (!sameFingerprint) {
        throw new OrchestratorError(
          "idempotency_conflict",
          "Idempotency key was reused for a different automation request.",
        );
      }

      return { job: mapJobRow(existing), created: false };
    }

    let applicationId = input.applicationId;

    if (applicationId === undefined) {
      const plan = input.plan;
      const title = `${plan.programName?.trim() || "Autopilot application"}${
        plan.institutionName?.trim() ? ` - ${plan.institutionName.trim()}` : ""
      }`.slice(0, 200);
      const destination = (plan.institutionName?.trim() || "Destination pending").slice(0, 200);
      const created = await this.insertOne<ApplicationRow>("/rest/v1/applications", {
        customer_id: input.customerId,
        tenant_id: input.tenantId,
        title,
        destination_name: destination,
        status: "draft",
      });
      applicationId = created.id;
    } else if (!isUuid(applicationId)) {
      throw new OrchestratorError("invalid_input", "Application ID must be a UUID.");
    }

    const operatorMemberId = isUuid(input.operatorMemberId) ? input.operatorMemberId : null;
    const createdRow = await this.rpcJson<AutomationJobRow & { created?: boolean }>(
      "/rest/v1/rpc/automation_job_create_service",
      {
        p_tenant_id: input.tenantId,
        p_customer_id: input.customerId,
        p_application_id: applicationId,
        p_operator_member_id: operatorMemberId,
        p_status: input.status,
        p_instruction_text: input.instructionText,
        p_instruction_hash: input.instructionHash,
        p_idempotency_key: input.idempotencyKey,
        p_plan_json: input.plan,
        p_pause_reason: input.pauseReason,
        ...(input.maxAttempts === undefined ? {} : { p_max_attempts: input.maxAttempts }),
        ...(input.costBudgetCents === undefined
          ? {}
          : { p_cost_budget_cents: input.costBudgetCents }),
      },
    );

    if (!isRecord(createdRow) || typeof createdRow.id !== "string") {
      throw new OrchestratorError(
        "invalid_transition",
        "Automation job creation response invalid.",
      );
    }

    return {
      job: mapJobRow(createdRow as AutomationJobRow),
      created: createdRow.created !== false,
    };
  }

  async findJob(tenantId: string, jobId: string): Promise<AutomationJob | undefined> {
    const row = await this.selectOne(
      `/rest/v1/automation_jobs?${query({
        select: "*",
        id: `eq.${jobId}`,
        tenant_id: `eq.${tenantId}`,
        limit: "1",
      })}`,
    );
    return row === undefined ? undefined : mapJobRow(row);
  }

  async findJobByDocumentRequest(
    tenantId: string,
    requestId: string,
    input: { customerId: string; applicationId: string },
  ): Promise<AutomationJob | undefined> {
    const row = await this.selectOne(
      `/rest/v1/automation_jobs?${query({
        select: "*",
        tenant_id: `eq.${tenantId}`,
        document_request_id: `eq.${requestId}`,
        customer_id: `eq.${input.customerId}`,
        application_id: `eq.${input.applicationId}`,
        status: "eq.awaiting_documents",
        limit: "1",
      })}`,
    );
    return row === undefined ? undefined : mapJobRow(row);
  }

  async listJobs(
    tenantId: string,
    filters: { applicationId?: string; customerId?: string } = {},
  ): Promise<AutomationJob[]> {
    const rows = await this.client.json<AutomationJobRow[]>(
      `/rest/v1/automation_jobs?${query({
        select: "*",
        tenant_id: `eq.${tenantId}`,
        ...(filters.applicationId === undefined
          ? {}
          : { application_id: `eq.${filters.applicationId}` }),
        ...(filters.customerId === undefined ? {} : { customer_id: `eq.${filters.customerId}` }),
        order: "created_at.desc",
      })}`,
    );
    return Array.isArray(rows) ? rows.map(mapJobRow) : [];
  }

  async listReadyDocumentResumeCandidates(): Promise<DocumentResumeCandidate[]> {
    const rows = await this.client.json<
      {
        id: string;
        status: string;
        tenant_id: string;
        customer_id: string;
        application_id: string;
        document_request_id: string | null;
      }[]
    >(
      `/rest/v1/automation_jobs?${query({
        // The DB trigger moves awaiting_documents -> documents_ready when a
        // request becomes ready; both states need reconciliation to continue.
        status: "in.(awaiting_documents,documents_ready)",
        document_request_id: "not.is.null",
        select: "id,status,tenant_id,customer_id,application_id,document_request_id",
        limit: "100",
      })}`,
    );
    const candidates = (Array.isArray(rows) ? rows : []).filter(
      (
        row,
      ): row is {
        id: string;
        status: "awaiting_documents" | "documents_ready";
        tenant_id: string;
        customer_id: string;
        application_id: string;
        document_request_id: string;
      } =>
        (row.status === "awaiting_documents" || row.status === "documents_ready") &&
        typeof row.document_request_id === "string" &&
        isUuid(row.document_request_id) &&
        isUuid(row.id),
    );
    if (candidates.length === 0) return [];

    const requestIds = [...new Set(candidates.map((row) => row.document_request_id))];
    const readyRows = await this.client.json<{ id: string }[]>(
      `/rest/v1/document_requests?${query({
        id: `in.(${requestIds.join(",")})`,
        status: "eq.ready",
        select: "id",
        limit: "100",
      })}`,
    );
    const readyIds = new Set(
      (Array.isArray(readyRows) ? readyRows : [])
        .map((row) => row.id)
        .filter((id): id is string => typeof id === "string"),
    );

    return candidates
      .filter((row) => readyIds.has(row.document_request_id))
      .map((row) => ({
        jobId: row.id,
        tenantId: row.tenant_id,
        customerId: row.customer_id,
        applicationId: row.application_id,
        requestId: row.document_request_id,
        status: row.status,
      }));
  }

  async saveJob(job: AutomationJob): Promise<void> {
    try {
      const rows = await this.client.json<AutomationJobRow[]>(
        `/rest/v1/automation_jobs?${query({
          id: `eq.${job.id}`,
          tenant_id: `eq.${job.tenantId}`,
        })}`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify(mapJobPatch(job)),
        },
      );

      if (!Array.isArray(rows) || rows.length !== 1) {
        throw new OrchestratorError("job_not_found", "Automation job was not found.");
      }
    } catch (error) {
      mapWriteError(error);
    }
  }

  async appendStage(stage: AutomationStageRecord): Promise<void> {
    try {
      await this.insertOne("/rest/v1/automation_job_stages", {
        job_id: stage.jobId,
        tenant_id: stage.tenantId,
        stage: stage.stage,
        status: stage.status,
        attempt: stage.attempt,
        input_refs: stage.inputRefs,
        output_refs: stage.outputRefs,
        error_code:
          stage.errorCode !== null && SAFE_CODE_PATTERN.test(stage.errorCode)
            ? stage.errorCode
            : null,
        started_at: stage.startedAt,
        finished_at: stage.finishedAt,
        created_at: stage.createdAt,
      });
    } catch (error) {
      mapWriteError(error);
    }
  }

  async appendEvent(event: AutomationEventRecord): Promise<void> {
    try {
      const actorType: AutomationEventRecord["actorType"] =
        event.actorType === "staff" || event.actorType === "customer" ? event.actorType : "system";
      await this.insertOne("/rest/v1/automation_job_events", {
        job_id: event.jobId,
        tenant_id: event.tenantId,
        stage: event.stage,
        event: event.event,
        actor_type: actorType,
        actor_member_id: isUuid(event.actorMemberId) ? event.actorMemberId : null,
        metadata: event.metadata,
        created_at: event.createdAt,
      });
    } catch (error) {
      mapWriteError(error);
    }
  }

  async listStages(tenantId: string, jobId: string): Promise<AutomationStageRecord[]> {
    const rows = await this.client.json<StageRow[]>(
      `/rest/v1/automation_job_stages?${query({
        select: "*",
        job_id: `eq.${jobId}`,
        tenant_id: `eq.${tenantId}`,
        order: "created_at.asc",
      })}`,
    );
    return Array.isArray(rows) ? rows.map(mapStageRow) : [];
  }

  async listEvents(tenantId: string, jobId: string): Promise<AutomationEventRecord[]> {
    const rows = await this.client.json<EventRow[]>(
      `/rest/v1/automation_job_events?${query({
        select: "*",
        job_id: `eq.${jobId}`,
        tenant_id: `eq.${tenantId}`,
        order: "created_at.asc",
      })}`,
    );
    return Array.isArray(rows) ? rows.map(mapEventRow) : [];
  }

  private async selectOne(urlPath: string): Promise<AutomationJobRow | undefined> {
    const rows = await this.client.json<AutomationJobRow[]>(urlPath);
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : undefined;
  }

  private async insertOne<T>(urlPath: string, body: Record<string, unknown>): Promise<T> {
    const rows = await this.client.json<T[]>(urlPath, {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(body),
    });

    if (!Array.isArray(rows) || rows.length !== 1) {
      throw new OrchestratorError("invalid_transition", "Supabase insert returned no row.");
    }

    return rows[0] as T;
  }

  private async rpcJson<T>(urlPath: string, body: Record<string, unknown>): Promise<T> {
    return this.client.json<T>(urlPath, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }
}
