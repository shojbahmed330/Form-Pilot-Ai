import { canTransitionAutomationJob } from "@formpilot/shared/orchestrator";
import {
  OrchestratorError,
  type AutomationEventRecord,
  type AutomationJob,
  type AutomationJobRepository,
  type AutomationStageRecord,
  type CreateAutomationJobRecord,
  type DocumentResumeCandidate,
} from "../orchestrator/types.js";

export type InMemoryAutomationRepositoryOptions = {
  now?: () => Date;
  idFactory?: () => string;
};

/**
 * Test-only in-memory repository. Not durable and not a production queue.
 */
export class InMemoryAutomationRepository implements AutomationJobRepository {
  private readonly now: () => Date;
  private readonly idFactory: () => string;
  private readonly jobs = new Map<string, AutomationJob>();
  private readonly stages = new Map<string, AutomationStageRecord[]>();
  private readonly events = new Map<string, AutomationEventRecord[]>();
  private readonly readyDocumentRequests = new Set<string>();

  constructor(options: InMemoryAutomationRepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.idFactory = options.idFactory ?? (() => crypto.randomUUID());
  }

  async createJob(
    input: CreateAutomationJobRecord,
  ): Promise<{ job: AutomationJob; created: boolean }> {
    for (const existing of this.jobs.values()) {
      if (
        existing.tenantId !== input.tenantId ||
        existing.idempotencyKey !== input.idempotencyKey
      ) {
        continue;
      }

      const sameFingerprint =
        existing.customerId === input.customerId &&
        existing.instructionHash === input.instructionHash &&
        (input.applicationId === undefined || existing.applicationId === input.applicationId);

      if (!sameFingerprint) {
        throw new OrchestratorError(
          "idempotency_conflict",
          "Idempotency key was reused for a different automation request.",
        );
      }

      return { job: structuredClone(existing), created: false };
    }

    const now = this.now().toISOString();
    const job: AutomationJob = {
      id: this.idFactory(),
      tenantId: input.tenantId,
      customerId: input.customerId,
      applicationId: input.applicationId ?? this.idFactory(),
      operatorMemberId: input.operatorMemberId,
      status: input.status,
      instructionText: input.instructionText,
      instructionHash: input.instructionHash,
      idempotencyKey: input.idempotencyKey,
      plan: structuredClone(input.plan),
      integrationId: null,
      integrationRevisionId: null,
      requirementSetId: null,
      gapReportId: null,
      documentRequestId: null,
      snapshotId: null,
      snapshotHash: null,
      receiptReference: null,
      attempt: 0,
      maxAttempts: input.maxAttempts ?? 5,
      costBudgetCents: input.costBudgetCents ?? 500,
      costSpentCents: 0,
      approvalRequired: false,
      approvalGrantedAt: null,
      approvalGrantedByMemberId: null,
      pauseReason: input.pauseReason,
      resumeStatus: null,
      errorCode: null,
      cancelRequestedAt: null,
      leaseId: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      nextRunAt: now,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
    };

    this.jobs.set(job.id, job);
    this.appendRecordEvent({
      jobId: job.id,
      tenantId: job.tenantId,
      stage: null,
      event: "job_created",
      actorType: "staff",
      actorMemberId: job.operatorMemberId,
      metadata: {
        application_id: job.applicationId,
        customer_id: job.customerId,
        status: job.status,
      },
      createdAt: now,
    });

    return { job: structuredClone(job), created: true };
  }

  async findJob(tenantId: string, jobId: string): Promise<AutomationJob | undefined> {
    const job = this.jobs.get(jobId);

    if (job === undefined || job.tenantId !== tenantId) {
      return undefined;
    }

    return structuredClone(job);
  }

  async findJobByDocumentRequest(
    tenantId: string,
    requestId: string,
    input: { customerId: string; applicationId: string },
  ): Promise<AutomationJob | undefined> {
    for (const job of this.jobs.values()) {
      if (
        job.tenantId === tenantId &&
        job.documentRequestId === requestId &&
        job.customerId === input.customerId &&
        job.applicationId === input.applicationId &&
        job.status === "awaiting_documents"
      ) {
        return structuredClone(job);
      }
    }

    return undefined;
  }

  async listJobs(
    tenantId: string,
    filters: { applicationId?: string; customerId?: string } = {},
  ): Promise<AutomationJob[]> {
    return [...this.jobs.values()]
      .filter(
        (job) =>
          job.tenantId === tenantId &&
          (filters.applicationId === undefined || job.applicationId === filters.applicationId) &&
          (filters.customerId === undefined || job.customerId === filters.customerId),
      )
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((job) => structuredClone(job));
  }

  markDocumentRequestReady(requestId: string): void {
    this.readyDocumentRequests.add(requestId);
  }

  async listReadyDocumentResumeCandidates(): Promise<DocumentResumeCandidate[]> {
    return [...this.jobs.values()]
      .filter(
        (job) =>
          (job.status === "awaiting_documents" || job.status === "documents_ready") &&
          job.documentRequestId !== null &&
          this.readyDocumentRequests.has(job.documentRequestId),
      )
      .map((job) => ({
        jobId: job.id,
        tenantId: job.tenantId,
        customerId: job.customerId,
        applicationId: job.applicationId,
        requestId: job.documentRequestId!,
        status: job.status as "awaiting_documents" | "documents_ready",
      }));
  }

  async saveJob(job: AutomationJob): Promise<void> {
    const existing = this.jobs.get(job.id);

    if (existing === undefined || existing.tenantId !== job.tenantId) {
      throw new OrchestratorError("job_not_found", "Automation job was not found.");
    }

    if (
      existing.status !== job.status &&
      !canTransitionAutomationJob(existing.status, job.status)
    ) {
      throw new OrchestratorError(
        "invalid_transition",
        `Invalid automation job transition from ${existing.status} to ${job.status}.`,
      );
    }

    const updated = structuredClone(job);
    this.jobs.set(job.id, updated);

    if (existing.status !== updated.status) {
      this.appendRecordEvent({
        jobId: updated.id,
        tenantId: updated.tenantId,
        stage: null,
        event: "status_changed",
        actorType: "system",
        actorMemberId: null,
        metadata: {
          application_id: updated.applicationId,
          customer_id: updated.customerId,
          status: updated.status,
          previous_status: existing.status,
          error_code: updated.errorCode,
          pause_reason: updated.pauseReason,
        },
        createdAt: updated.updatedAt,
      });
    }
  }

  async appendStage(stage: AutomationStageRecord): Promise<void> {
    const current = this.stages.get(stage.jobId) ?? [];
    current.push(structuredClone(stage));
    this.stages.set(stage.jobId, current);
  }

  async appendEvent(event: AutomationEventRecord): Promise<void> {
    this.appendRecordEvent(event);
  }

  async listStages(tenantId: string, jobId: string): Promise<AutomationStageRecord[]> {
    const job = this.jobs.get(jobId);

    if (job === undefined || job.tenantId !== tenantId) {
      return [];
    }

    return structuredClone(this.stages.get(jobId) ?? []);
  }

  async listEvents(tenantId: string, jobId: string): Promise<AutomationEventRecord[]> {
    const job = this.jobs.get(jobId);

    if (job === undefined || job.tenantId !== tenantId) {
      return [];
    }

    return structuredClone(this.events.get(jobId) ?? []);
  }

  private appendRecordEvent(event: AutomationEventRecord): void {
    const current = this.events.get(event.jobId) ?? [];
    current.push(structuredClone(event));
    this.events.set(event.jobId, current);
  }
}
