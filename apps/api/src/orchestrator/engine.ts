import { createHash } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import {
  AUTOMATION_ACTIVE_STATUSES,
  assertAutomationJobTransition,
  canTransitionAutomationJob,
  parseOperatorInstruction,
  validateAutomationIdempotencyKey,
  type AutomationJobStageName,
  type AutomationJobStatus,
  type OperatorInstructionDraft,
} from "@formpilot/shared/orchestrator";
import { requireStaff } from "../auth/guards.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { OrchestratorError, OrchestratorStageError } from "./types.js";
import type {
  AutomationAdapters,
  AutomationEventRecord,
  AutomationJob,
  AutomationJobRepository,
  AutomationPlan,
  AutomationStageRecord,
  CustomerMatch,
} from "./types.js";

export type AutomationOrchestratorServiceOptions = {
  repository: AutomationJobRepository;
  adapters: AutomationAdapters;
  now?: () => Date;
  retryBaseMs?: number;
  retryMaxMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

export type InstructionPreview = {
  plan: AutomationPlan;
  clarificationQuestions: string[];
  readyForPlanning: boolean;
  customerMatches?: CustomerMatch[];
};

export type CreateAutomationJobInput = {
  customerId: string;
  instruction: string;
  idempotencyKey: string;
  applicationId?: string;
  maxAttempts?: number;
  costBudgetCents?: number;
};

export type AutomationJobTimeline = {
  job: AutomationJob;
  stages: AutomationStageRecord[];
  events: AutomationEventRecord[];
};

const SAFE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const AUTOMATION_ROLES: readonly StaffPrincipal["role"][] = ["owner", "admin", "operator"];

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function retryDelay(attempt: number, baseMs: number, maxMs: number): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 20));
  return Math.min(maxMs, baseMs * 2 ** exponent);
}

function normalizeStageError(error: unknown): { code: string; retryable: boolean } {
  if (error instanceof OrchestratorStageError) {
    return {
      code: SAFE_CODE_PATTERN.test(error.code) ? error.code : "stage_failed",
      retryable: error.retryable,
    };
  }

  return { code: "stage_failed", retryable: true };
}

function buildPlan(
  draft: OperatorInstructionDraft,
  customerId: string | undefined,
  clarificationQuestions: string[],
): AutomationPlan {
  const plan: AutomationPlan = {
    instructionText: draft.instructionText,
    clarificationQuestions,
    readyForPlanning: clarificationQuestions.length === 0,
  };

  if (draft.customerName !== undefined) plan.customerName = draft.customerName;
  if (draft.institutionName !== undefined) plan.institutionName = draft.institutionName;
  if (draft.programName !== undefined) plan.programName = draft.programName;
  if (draft.deadline !== undefined) plan.deadline = draft.deadline;
  if (draft.siteUrl !== undefined) plan.siteUrl = draft.siteUrl;
  if (customerId !== undefined) plan.customerId = customerId;

  return plan;
}

export class AutomationOrchestratorService {
  private readonly repository: AutomationJobRepository;
  private readonly adapters: AutomationAdapters;
  private readonly now: () => Date;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: AutomationOrchestratorServiceOptions) {
    this.repository = options.repository;
    this.adapters = options.adapters;
    this.now = options.now ?? (() => new Date());
    this.retryBaseMs = options.retryBaseMs ?? 250;
    this.retryMaxMs = options.retryMaxMs ?? 5_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

    if (this.retryBaseMs < 0 || this.retryMaxMs < this.retryBaseMs) {
      throw new Error("Invalid automation retry delay configuration.");
    }
  }

  async previewInstruction(
    principal: Principal | null,
    instruction: unknown,
    options: { customerId?: string } = {},
  ): Promise<InstructionPreview> {
    const staff = this.requireAutomationStaff(principal);
    const draft = this.parseInstruction(instruction);
    const questions = [...draft.clarificationQuestions];
    let customerId: string | undefined;
    let customerMatches: CustomerMatch[] | undefined;

    if (options.customerId !== undefined) {
      customerId = this.requireCustomerId(options.customerId);
      await this.authorizeCustomer(staff, customerId);
    } else if (draft.customerName !== undefined && this.adapters.customerResolver !== undefined) {
      const matches = await this.adapters.customerResolver.resolveByName({
        tenantId: staff.tenantId,
        name: draft.customerName,
      });

      customerMatches = matches;

      if (matches.length === 1) {
        customerId = matches[0]?.customerId;
      } else if (matches.length === 0) {
        questions.push("No customer matched that name; select the customer explicitly.");
      } else {
        questions.push("Multiple customers matched that name; select the correct customer.");
      }
    }

    const plan = buildPlan(draft, customerId, questions);

    return {
      plan,
      clarificationQuestions: questions,
      readyForPlanning: questions.length === 0,
      ...(customerMatches === undefined ? {} : { customerMatches }),
    };
  }

  async createJob(
    principal: Principal | null,
    input: CreateAutomationJobInput,
  ): Promise<{ job: AutomationJob; created: boolean }> {
    const staff = this.requireAutomationStaff(principal);
    const customerId = this.requireCustomerId(input.customerId);
    await this.authorizeCustomer(staff, customerId);

    const draft = this.parseInstruction(input.instruction);
    const idempotencyKey = this.parseIdempotencyKey(input.idempotencyKey);

    if (
      input.maxAttempts !== undefined &&
      (!Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 20)
    ) {
      throw new OrchestratorError(
        "invalid_input",
        "Automation maxAttempts must be an integer between 1 and 20.",
      );
    }

    if (
      input.costBudgetCents !== undefined &&
      (!Number.isInteger(input.costBudgetCents) || input.costBudgetCents < 0)
    ) {
      throw new OrchestratorError(
        "invalid_input",
        "Automation costBudgetCents must be a non-negative integer.",
      );
    }

    const plan = buildPlan(draft, customerId, draft.clarificationQuestions);
    const status = plan.readyForPlanning ? "instruction_received" : "awaiting_clarification";

    return this.repository.createJob({
      tenantId: staff.tenantId,
      customerId,
      operatorMemberId: staff.memberId ?? staff.userId,
      instructionText: draft.instructionText,
      instructionHash: sha256Hex(draft.instructionText),
      idempotencyKey,
      plan,
      status,
      pauseReason: status === "awaiting_clarification" ? "clarification_required" : null,
      ...(input.applicationId === undefined ? {} : { applicationId: input.applicationId }),
      ...(input.maxAttempts === undefined ? {} : { maxAttempts: input.maxAttempts }),
      ...(input.costBudgetCents === undefined ? {} : { costBudgetCents: input.costBudgetCents }),
    });
  }

  async getJob(principal: Principal | null, jobId: string): Promise<AutomationJobTimeline> {
    const staff = this.requireAutomationStaff(principal);
    const job = await this.requireJob(staff, jobId);
    await this.authorizeCustomer(staff, job.customerId);

    return {
      job,
      stages: await this.repository.listStages(staff.tenantId, job.id),
      events: await this.repository.listEvents(staff.tenantId, job.id),
    };
  }

  async listJobs(
    principal: Principal | null,
    filters: { applicationId?: string; customerId?: string } = {},
  ): Promise<AutomationJob[]> {
    const staff = this.requireAutomationStaff(principal);
    return this.repository.listJobs(staff.tenantId, filters);
  }

  async advanceJob(principal: Principal | null, jobId: string): Promise<AutomationJob> {
    const staff = this.requireAutomationStaff(principal);
    const job = await this.requireJob(staff, jobId);
    await this.authorizeCustomer(staff, job.customerId);
    return this.runAdvance(job);
  }

  async pauseJob(
    principal: Principal | null,
    jobId: string,
    reason: string,
  ): Promise<AutomationJob> {
    const staff = this.requireAutomationStaff(principal);
    const job = await this.requireJob(staff, jobId);
    await this.authorizeCustomer(staff, job.customerId);
    const pauseReason = this.requireReason(reason);

    if (job.status === "paused") {
      return job;
    }

    if (!canTransitionAutomationJob(job.status, "paused")) {
      throw new OrchestratorError(
        "invalid_transition",
        "Automation job cannot be paused from its current status.",
      );
    }

    return this.transitionJob(job, "paused", {
      patch: {
        resumeStatus: job.status,
        pauseReason,
      },
      event: {
        event: "job_paused",
        metadata: { pause_reason: pauseReason, resume_status: job.status },
      },
    });
  }

  async resumeJob(principal: Principal | null, jobId: string): Promise<AutomationJob> {
    const staff = this.requireAutomationStaff(principal);
    const job = await this.requireJob(staff, jobId);
    await this.authorizeCustomer(staff, job.customerId);

    let nextStatus: AutomationJobStatus | null = null;

    if (job.status === "paused") {
      nextStatus = job.resumeStatus;
    } else if (job.status === "awaiting_human_handoff") {
      nextStatus = "filling";
    } else {
      throw new OrchestratorError(
        "invalid_transition",
        "Automation job is not paused or waiting for human handoff.",
      );
    }

    if (nextStatus === null || !canTransitionAutomationJob(job.status, nextStatus)) {
      throw new OrchestratorError("invalid_transition", "Automation job cannot be resumed.");
    }

    const nowIso = this.now().toISOString();

    return this.transitionJob(job, nextStatus, {
      patch: {
        resumeStatus: null,
        pauseReason: null,
        nextRunAt: nowIso,
      },
      event: {
        event: "job_resumed",
        metadata: { from_status: job.status, status: nextStatus },
      },
    });
  }

  async retryJob(principal: Principal | null, jobId: string): Promise<AutomationJob> {
    const staff = this.requireAutomationStaff(principal);
    const job = await this.requireJob(staff, jobId);
    await this.authorizeCustomer(staff, job.customerId);

    if (job.status !== "failed" && job.status !== "needs_review") {
      throw new OrchestratorError(
        "invalid_transition",
        "Only failed or needs_review automation jobs can be retried.",
      );
    }

    const nowIso = this.now().toISOString();

    return this.transitionJob(job, "planning", {
      patch: {
        attempt: 0,
        errorCode: null,
        pauseReason: null,
        resumeStatus: null,
        finishedAt: null,
        nextRunAt: nowIso,
      },
      event: {
        event: "job_retried",
        metadata: { previous_status: job.status },
      },
    });
  }

  async cancelJob(
    principal: Principal | null,
    jobId: string,
    reason?: string,
  ): Promise<AutomationJob> {
    const staff = this.requireAutomationStaff(principal);
    const job = await this.requireJob(staff, jobId);
    await this.authorizeCustomer(staff, job.customerId);

    if (!canTransitionAutomationJob(job.status, "cancelled")) {
      throw new OrchestratorError(
        "invalid_transition",
        "Automation job cannot be cancelled from its current status.",
      );
    }

    const cancelReason =
      reason === undefined || reason.trim().length === 0
        ? "cancelled_by_operator"
        : this.requireReason(reason);
    const nowIso = this.now().toISOString();

    return this.transitionJob(job, "cancelled", {
      patch: {
        cancelRequestedAt: nowIso,
        pauseReason: cancelReason,
        resumeStatus: null,
      },
      event: {
        event: "job_cancelled",
        metadata: { reason: cancelReason },
      },
    });
  }

  async approveJob(principal: Principal | null, jobId: string): Promise<AutomationJob> {
    const staff = this.requireAutomationStaff(principal);
    const job = await this.requireJob(staff, jobId);
    await this.authorizeCustomer(staff, job.customerId);

    if (job.status !== "awaiting_approval" || !job.approvalRequired) {
      throw new OrchestratorError(
        "approval_not_required",
        "Automation job is not awaiting approval.",
      );
    }

    const nowIso = this.now().toISOString();
    const approved = await this.transitionJob(job, "submitting", {
      patch: {
        approvalGrantedAt: nowIso,
        approvalGrantedByMemberId: staff.memberId ?? staff.userId,
        pauseReason: null,
      },
      stage: "approval",
      outputRefs: {
        snapshotId: job.snapshotId,
        snapshotHash: job.snapshotHash,
      },
      event: {
        event: "approval_granted",
        metadata: { snapshot_id: job.snapshotId, snapshot_hash: job.snapshotHash },
      },
    });

    return this.runAdvance(approved);
  }

  /**
   * Continues a background AI-processing job after the dedicated worker has
   * completed extraction/mapping and advanced the job to a resumable status.
   */
  async resumeAfterBackgroundAi(input: { tenantId: string; jobId: string }): Promise<void> {
    const job = await this.repository.findJob(input.tenantId, input.jobId);
    if (job === undefined) return;
    if (job.status !== "ready_for_submission" && job.status !== "awaiting_clarification") {
      return;
    }
    await this.runAdvance(job);
  }

  async enqueueApplicationResume(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    requestId: string;
    reason: "document_request_ready";
  }): Promise<AutomationJob> {
    const job = await this.repository.findJobByDocumentRequest(input.tenantId, input.requestId, {
      customerId: input.customerId,
      applicationId: input.applicationId,
    });

    if (job === undefined) {
      throw new OrchestratorError(
        "job_not_found",
        "Waiting automation job for the document request was not found.",
      );
    }

    const nowIso = this.now().toISOString();

    return this.transitionJob(job, "documents_ready", {
      stage: "documents",
      inputRefs: { documentRequestId: input.requestId },
      outputRefs: { documentRequestId: input.requestId },
      patch: { nextRunAt: nowIso, pauseReason: null },
      event: {
        event: "document_request_ready",
        metadata: {
          request_id: input.requestId,
          reason: input.reason,
        },
      },
    });
  }

  /**
   * Reconciliation loop called by the API server: when a document request has
   * become ready (clean scan) and its automation job is still waiting, resume
   * the job and continue the normal pipeline (documents_ready -> filling -> AI).
   */
  async resumeReadyDocumentRequests(): Promise<number> {
    if (this.repository.listReadyDocumentResumeCandidates === undefined) return 0;

    let candidates;
    try {
      candidates = await this.repository.listReadyDocumentResumeCandidates();
    } catch {
      return 0;
    }

    let resumed = 0;
    for (const candidate of candidates) {
      try {
        if (candidate.status === "documents_ready") {
          // The DB trigger already moved the job to documents_ready when the
          // request became ready; continue the pipeline from here.
          const job = await this.repository.findJob(candidate.tenantId, candidate.jobId);
          if (job === undefined || job.status !== "documents_ready") continue;
          await this.runAdvance(job);
        } else {
          const ready = await this.enqueueApplicationResume({
            tenantId: candidate.tenantId,
            customerId: candidate.customerId,
            applicationId: candidate.applicationId,
            requestId: candidate.requestId,
            reason: "document_request_ready",
          });
          await this.runAdvance(ready);
        }
        resumed += 1;
      } catch {
        // Best effort reconciliation; the next tick retries while still awaiting.
      }
    }
    return resumed;
  }

  private requireAutomationStaff(principal: Principal | null): StaffPrincipal {
    const staff = requireStaff(principal);

    if (!AUTOMATION_ROLES.includes(staff.role)) {
      throw new OrchestratorError(
        "forbidden",
        "Only Owners, Admins, and Operators can use the autopilot workspace.",
      );
    }

    return staff;
  }

  private parseInstruction(input: unknown): OperatorInstructionDraft {
    try {
      return parseOperatorInstruction(input);
    } catch (error) {
      throw new OrchestratorError(
        "invalid_input",
        error instanceof Error ? error.message : "Operator instruction is invalid.",
      );
    }
  }

  private parseIdempotencyKey(value: unknown): string {
    try {
      return validateAutomationIdempotencyKey(value);
    } catch (error) {
      throw new OrchestratorError(
        "invalid_input",
        error instanceof Error ? error.message : "Automation idempotency key is invalid.",
      );
    }
  }

  private requireCustomerId(value: unknown): string {
    if (typeof value !== "string" || !isUuid(value)) {
      throw new OrchestratorError("invalid_input", "Customer ID must be a UUID.");
    }

    return value;
  }

  private requireReason(value: unknown): string {
    if (typeof value !== "string") {
      throw new OrchestratorError("invalid_input", "A reason is required.");
    }

    const normalized = value.trim();

    if (normalized.length === 0 || normalized.length > 500) {
      throw new OrchestratorError("invalid_input", "Reason must be between 1 and 500 characters.");
    }

    return normalized;
  }

  private async authorizeCustomer(staff: StaffPrincipal, customerId: string): Promise<void> {
    const allowed = await this.adapters.authorizeCustomer({
      tenantId: staff.tenantId,
      staffUserId: staff.userId,
      role: staff.role,
      customerId,
    });

    if (!allowed) {
      throw new OrchestratorError(
        "customer_not_authorized",
        "Staff member is not authorized for this customer.",
      );
    }
  }

  private async requireJob(staff: StaffPrincipal, jobId: string): Promise<AutomationJob> {
    if (typeof jobId !== "string" || jobId.trim().length === 0) {
      throw new OrchestratorError("invalid_input", "Automation job ID is required.");
    }

    const job = await this.repository.findJob(staff.tenantId, jobId);

    if (job === undefined) {
      throw new OrchestratorError("job_not_found", "Automation job was not found.");
    }

    return job;
  }

  private async transitionJob(
    job: AutomationJob,
    nextStatus: AutomationJobStatus,
    options: {
      patch?: Partial<AutomationJob>;
      stage?: AutomationJobStageName;
      inputRefs?: Record<string, unknown>;
      outputRefs?: Record<string, unknown>;
      event?: { event: string; metadata: Record<string, unknown> };
    } = {},
  ): Promise<AutomationJob> {
    assertAutomationJobTransition(job.status, nextStatus);
    const nowIso = this.now().toISOString();
    const next: AutomationJob = {
      ...job,
      ...(options.patch ?? {}),
      status: nextStatus,
      updatedAt: nowIso,
    };

    if (nextStatus === "submitted" || nextStatus === "failed" || nextStatus === "cancelled") {
      next.finishedAt = next.finishedAt ?? nowIso;
    }

    await this.repository.saveJob(next);

    if (options.stage !== undefined) {
      await this.repository.appendStage({
        jobId: next.id,
        tenantId: next.tenantId,
        stage: options.stage,
        status: "succeeded",
        attempt: Math.max(1, next.attempt),
        inputRefs: options.inputRefs ?? {},
        outputRefs: options.outputRefs ?? {},
        errorCode: null,
        startedAt: nowIso,
        finishedAt: nowIso,
        createdAt: nowIso,
      });
    }

    if (options.event !== undefined) {
      await this.repository.appendEvent({
        jobId: next.id,
        tenantId: next.tenantId,
        stage: options.stage ?? null,
        event: options.event.event,
        actorType: "system",
        actorMemberId: null,
        metadata: options.event.metadata,
        createdAt: nowIso,
      });
    }

    return next;
  }

  private async runStage<T>(
    job: AutomationJob,
    stage: AutomationJobStageName,
    action: () => Promise<T>,
  ): Promise<{ ok: true; job: AutomationJob; value: T } | { ok: false; job: AutomationJob }> {
    let current = job;
    let stageAttempt = 0;

    for (;;) {
      // `attempt` is the job's execution/retry budget, shared with worker
      // lease claims. A first-try successful stage must not consume it for
      // later stages, otherwise a job with the default budget fails at
      // submission before the worker can ever claim it.
      stageAttempt += 1;
      const startedIso = this.now().toISOString();
      const attempt = Math.max(current.attempt, stageAttempt);
      const attempted: AutomationJob = {
        ...current,
        attempt,
        startedAt: current.startedAt ?? startedIso,
        updatedAt: startedIso,
      };

      await this.repository.saveJob(attempted);

      try {
        const value = await action();
        return { ok: true, job: attempted, value };
      } catch (error) {
        const normalized = normalizeStageError(error);
        const finishedIso = this.now().toISOString();

        await this.repository.appendStage({
          jobId: attempted.id,
          tenantId: attempted.tenantId,
          stage,
          status: "failed",
          attempt,
          inputRefs: {},
          outputRefs: {},
          errorCode: normalized.code,
          startedAt: startedIso,
          finishedAt: finishedIso,
          createdAt: finishedIso,
        });

        if (normalized.retryable && attempted.attempt < attempted.maxAttempts) {
          const delay = retryDelay(attempted.attempt, this.retryBaseMs, this.retryMaxMs);

          await this.repository.appendEvent({
            jobId: attempted.id,
            tenantId: attempted.tenantId,
            stage,
            event: "stage_retry",
            actorType: "system",
            actorMemberId: null,
            metadata: {
              stage,
              attempt: attempted.attempt,
              retryAfterMs: delay,
              error_code: normalized.code,
            },
            createdAt: finishedIso,
          });
          await this.sleep(delay);
          current = attempted;
          continue;
        }

        const failed = await this.failJob(attempted, normalized.code);
        return { ok: false, job: failed };
      }
    }
  }

  private async applyCost(
    job: AutomationJob,
    costCents: number | undefined,
  ): Promise<{ ok: true; job: AutomationJob } | { ok: false; job: AutomationJob }> {
    if (costCents === undefined || costCents <= 0) {
      return { ok: true, job };
    }

    if (job.costSpentCents + costCents > job.costBudgetCents) {
      return { ok: false, job: await this.failJob(job, "budget_exceeded") };
    }

    return {
      ok: true,
      job: {
        ...job,
        costSpentCents: job.costSpentCents + costCents,
        updatedAt: this.now().toISOString(),
      },
    };
  }

  private async failJob(job: AutomationJob, errorCode: string): Promise<AutomationJob> {
    if (!canTransitionAutomationJob(job.status, "failed")) {
      return job;
    }

    const nowIso = this.now().toISOString();
    const failed: AutomationJob = {
      ...job,
      status: "failed",
      errorCode,
      nextRunAt: nowIso,
      leaseId: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      finishedAt: nowIso,
      updatedAt: nowIso,
    };

    await this.repository.saveJob(failed);
    await this.notify(
      failed,
      "operator",
      "job_failed",
      "Autopilot job failed",
      `The autopilot job stopped after an error (${errorCode}). Review the timeline and retry if appropriate.`,
    );
    return failed;
  }

  private async notify(
    job: AutomationJob,
    audience: "customer" | "operator" | "both",
    kind: string,
    title: string,
    body: string,
  ): Promise<void> {
    try {
      await this.adapters.notifications.notify({
        tenantId: job.tenantId,
        customerId: job.customerId,
        operatorMemberId: job.operatorMemberId,
        jobId: job.id,
        audience,
        kind,
        title,
        body,
      });
    } catch {
      await this.repository.appendEvent({
        jobId: job.id,
        tenantId: job.tenantId,
        stage: null,
        event: "notification_failed",
        actorType: "system",
        actorMemberId: null,
        metadata: { kind, audience },
        createdAt: this.now().toISOString(),
      });
    }
  }

  private async runAdvance(initial: AutomationJob): Promise<AutomationJob> {
    let job = initial;

    for (let step = 0; step < 30; step += 1) {
      if (!AUTOMATION_ACTIVE_STATUSES.includes(job.status)) {
        return job;
      }

      switch (job.status) {
        case "instruction_received": {
          job = await this.transitionJob(job, "planning", {
            stage: "instruction",
            outputRefs: { readyForPlanning: job.plan?.readyForPlanning ?? false },
          });
          continue;
        }
        case "planning": {
          job = await this.transitionJob(job, "site_discovery", {
            stage: "planning",
            outputRefs: { applicationId: job.applicationId },
          });
          continue;
        }
        case "site_discovery": {
          const result = await this.runStage(job, "site_discovery", () =>
            this.adapters.discovery.discover({
              tenantId: job.tenantId,
              customerId: job.customerId,
              applicationId: job.applicationId,
              plan:
                job.plan ??
                buildPlan(parseOperatorInstruction(job.instructionText), job.customerId, []),
            }),
          );

          if (!result.ok) {
            return result.job;
          }

          const cost = await this.applyCost(result.job, result.value.costCents);

          if (!cost.ok) {
            return cost.job;
          }

          job = await this.transitionJob(cost.job, "requirements_discovered", {
            stage: "site_discovery",
            outputRefs: {
              integrationId: result.value.integrationId,
              integrationRevisionId: result.value.integrationRevisionId,
              costCents: result.value.costCents ?? 0,
            },
            patch: {
              integrationId: result.value.integrationId,
              integrationRevisionId: result.value.integrationRevisionId,
            },
          });
          continue;
        }
        case "requirements_discovered": {
          const integrationId = job.integrationId;
          const integrationRevisionId = job.integrationRevisionId;
          const plan =
            job.plan ??
            buildPlan(parseOperatorInstruction(job.instructionText), job.customerId, []);

          if (integrationId === null || integrationRevisionId === null) {
            return this.failJob(job, "integration_missing");
          }

          const result = await this.runStage(job, "requirements", () =>
            this.adapters.requirements.createRequirementSet({
              tenantId: job.tenantId,
              customerId: job.customerId,
              applicationId: job.applicationId,
              integrationId,
              integrationRevisionId,
              plan,
            }),
          );

          if (!result.ok) {
            return result.job;
          }

          const cost = await this.applyCost(result.job, result.value.costCents);

          if (!cost.ok) {
            return cost.job;
          }

          job = await this.transitionJob(cost.job, "gap_analysis", {
            stage: "requirements",
            outputRefs: {
              requirementSetId: result.value.requirementSetId,
              costCents: result.value.costCents ?? 0,
            },
            patch: { requirementSetId: result.value.requirementSetId },
          });
          continue;
        }
        case "gap_analysis": {
          const requirementSetId = job.requirementSetId;

          if (requirementSetId === null) {
            return this.failJob(job, "requirement_set_missing");
          }

          const gapResult = await this.runStage(job, "gap_analysis", () =>
            this.adapters.gap.analyze({
              tenantId: job.tenantId,
              customerId: job.customerId,
              applicationId: job.applicationId,
              requirementSetId,
            }),
          );

          if (!gapResult.ok) {
            return gapResult.job;
          }

          const gapCost = await this.applyCost(gapResult.job, gapResult.value.costCents);

          if (!gapCost.ok) {
            return gapCost.job;
          }

          const gapFinishedIso = this.now().toISOString();
          await this.repository.appendStage({
            jobId: gapCost.job.id,
            tenantId: gapCost.job.tenantId,
            stage: "gap_analysis",
            status: "succeeded",
            attempt: Math.max(1, gapCost.job.attempt),
            inputRefs: { requirementSetId },
            outputRefs: {
              gapReportId: gapResult.value.gapReportId,
              hasMissingItems: gapResult.value.hasMissingItems,
              costCents: gapResult.value.costCents ?? 0,
            },
            errorCode: null,
            startedAt: gapFinishedIso,
            finishedAt: gapFinishedIso,
            createdAt: gapFinishedIso,
          });

          if (!gapResult.value.hasMissingItems) {
            job = await this.transitionJob(gapCost.job, "filling", {
              outputRefs: {
                gapReportId: gapResult.value.gapReportId,
                costCents: gapResult.value.costCents ?? 0,
              },
              patch: { gapReportId: gapResult.value.gapReportId },
            });
            continue;
          }

          const requestResult = await this.runStage(gapCost.job, "document_request", () =>
            this.adapters.documentRequests.createRequest({
              tenantId: job.tenantId,
              customerId: job.customerId,
              applicationId: job.applicationId,
              requirementSetId,
              gapReportId: gapResult.value.gapReportId,
            }),
          );

          if (!requestResult.ok) {
            return requestResult.job;
          }

          const requestCost = await this.applyCost(
            requestResult.job,
            requestResult.value.costCents,
          );

          if (!requestCost.ok) {
            return requestCost.job;
          }

          job = await this.transitionJob(requestCost.job, "awaiting_documents", {
            stage: "document_request",
            outputRefs: {
              gapReportId: gapResult.value.gapReportId,
              requestId: requestResult.value.requestId,
              costCents: requestResult.value.costCents ?? 0,
            },
            patch: {
              gapReportId: gapResult.value.gapReportId,
              documentRequestId: requestResult.value.requestId,
            },
            event: {
              event: "document_request_created",
              metadata: {
                request_id: requestResult.value.requestId,
                gap_report_id: gapResult.value.gapReportId,
              },
            },
          });
          await this.notify(
            job,
            "customer",
            "documents_required",
            "Documents required",
            "More information or documents are required before the application can continue.",
          );
          await this.notify(
            job,
            "operator",
            "documents_required",
            "Waiting for customer documents",
            "The autopilot job is paused until the customer completes the document request.",
          );
          return job;
        }
        case "documents_ready": {
          job = await this.transitionJob(job, "filling", {
            stage: "documents",
            outputRefs: { documentRequestId: job.documentRequestId },
          });
          continue;
        }
        case "documents_uploading": {
          job = await this.transitionJob(job, "documents_validating", {
            stage: "documents",
            outputRefs: {},
          });
          continue;
        }
        case "documents_validating": {
          job = await this.transitionJob(job, "documents_scan_pending", {
            stage: "documents",
            outputRefs: {},
          });
          return job;
        }
        case "documents_scan_pending": {
          return job;
        }
        case "filling": {
          const requirementSetId = job.requirementSetId;

          if (requirementSetId === null) {
            return this.failJob(job, "requirement_set_missing");
          }

          const fillResult = await this.runStage(job, "filling", () =>
            this.adapters.aiFill.prepare({
              tenantId: job.tenantId,
              customerId: job.customerId,
              applicationId: job.applicationId,
              jobId: job.id,
              requirementSetId,
              attempt: job.attempt + 1,
            }),
          );

          if (!fillResult.ok) {
            return fillResult.job;
          }

          if (fillResult.value.pending !== undefined) {
            job = await this.transitionJob(fillResult.job, "ai_processing", {
              event: {
                event: "ai_processing_queued",
                metadata: { ai_job_id: fillResult.value.pending.jobId },
              },
            });
            return job;
          }

          const fillCost = await this.applyCost(fillResult.job, fillResult.value.costCents);

          if (!fillCost.ok) {
            return fillCost.job;
          }

          if (fillResult.value.needsInput.length > 0) {
            job = await this.transitionJob(fillCost.job, "awaiting_clarification", {
              stage: "filling",
              outputRefs: {
                fieldsCount: fillResult.value.fields.length,
                needsInputCount: fillResult.value.needsInput.length,
              },
              patch: { pauseReason: "needs_input" },
              event: {
                event: "needs_input",
                metadata: { needs_input_count: fillResult.value.needsInput.length },
              },
            });
            await this.notify(
              job,
              "both",
              "needs_input",
              "Customer input required",
              "Some application values need confirmation before submission.",
            );
            return job;
          }

          job = await this.transitionJob(fillCost.job, "ready_for_submission", {
            stage: "filling",
            outputRefs: {
              fieldsCount: fillResult.value.fields.length,
              costCents: fillResult.value.costCents ?? 0,
            },
          });
          continue;
        }
        case "ready_for_submission": {
          const integrationId = job.integrationId;
          const integrationRevisionId = job.integrationRevisionId;
          const requirementSetId = job.requirementSetId;

          if (
            integrationId === null ||
            integrationRevisionId === null ||
            requirementSetId === null
          ) {
            return this.failJob(job, "snapshot_prerequisites_missing");
          }

          const snapshotResult = await this.runStage(job, "snapshot", () =>
            this.adapters.snapshot.createSnapshot({
              tenantId: job.tenantId,
              customerId: job.customerId,
              applicationId: job.applicationId,
              integrationId,
              integrationRevisionId,
              requirementSetId,
            }),
          );

          if (!snapshotResult.ok) {
            return snapshotResult.job;
          }

          const snapshotCost = await this.applyCost(
            snapshotResult.job,
            snapshotResult.value.costCents,
          );

          if (!snapshotCost.ok) {
            return snapshotCost.job;
          }

          if (snapshotResult.value.requiresApproval) {
            job = await this.transitionJob(snapshotCost.job, "awaiting_approval", {
              stage: "snapshot",
              outputRefs: {
                snapshotId: snapshotResult.value.snapshotId,
                snapshotHash: snapshotResult.value.snapshotHash,
              },
              patch: {
                snapshotId: snapshotResult.value.snapshotId,
                snapshotHash: snapshotResult.value.snapshotHash,
                approvalRequired: true,
              },
            });
            await this.notify(
              job,
              "both",
              "approval_required",
              "Exact snapshot approval required",
              "An approval is required before this application can be submitted.",
            );
            return job;
          }

          job = await this.transitionJob(snapshotCost.job, "submitting", {
            stage: "snapshot",
            outputRefs: {
              snapshotId: snapshotResult.value.snapshotId,
              snapshotHash: snapshotResult.value.snapshotHash,
              costCents: snapshotResult.value.costCents ?? 0,
            },
            patch: {
              snapshotId: snapshotResult.value.snapshotId,
              snapshotHash: snapshotResult.value.snapshotHash,
              approvalRequired: false,
            },
          });
          continue;
        }
        case "submitting": {
          const snapshotId = job.snapshotId;
          const snapshotHash = job.snapshotHash;
          const integrationId = job.integrationId;

          if (snapshotId === null || snapshotHash === null || integrationId === null) {
            return this.failJob(job, "snapshot_missing");
          }

          const submitResult = await this.runStage(job, "submission", () =>
            this.adapters.submission.enqueueSubmission({
              tenantId: job.tenantId,
              customerId: job.customerId,
              applicationId: job.applicationId,
              jobId: job.id,
              snapshotId,
              snapshotHash,
              integrationId,
            }),
          );

          if (!submitResult.ok) {
            return submitResult.job;
          }

          const submitCost = await this.applyCost(submitResult.job, submitResult.value.costCents);

          if (!submitCost.ok) {
            return submitCost.job;
          }

          if (submitResult.value.status === "queued") {
            const queuedIso = this.now().toISOString();
            await this.repository.appendStage({
              jobId: submitCost.job.id,
              tenantId: submitCost.job.tenantId,
              stage: "submission",
              status: "succeeded",
              attempt: Math.max(1, submitCost.job.attempt),
              inputRefs: { snapshotId, snapshotHash, integrationId },
              outputRefs: {
                submissionStatus: "queued",
                ...(submitResult.value.attemptId === undefined
                  ? {}
                  : { attemptId: submitResult.value.attemptId }),
              },
              errorCode: null,
              startedAt: queuedIso,
              finishedAt: queuedIso,
              createdAt: queuedIso,
            });
            await this.repository.appendEvent({
              jobId: submitCost.job.id,
              tenantId: submitCost.job.tenantId,
              stage: "submission",
              event: "submission_queued",
              actorType: "system",
              actorMemberId: null,
              metadata: {
                ...(submitResult.value.attemptId === undefined
                  ? {}
                  : { attempt_id: submitResult.value.attemptId }),
              },
              createdAt: queuedIso,
            });
            return submitCost.job;
          }

          if (submitResult.value.status === "needs_review") {
            job = await this.transitionJob(submitCost.job, "needs_review", {
              stage: "submission",
              outputRefs: {
                submissionStatus: "needs_review",
                receiptReference: submitResult.value.receiptReference ?? null,
              },
              event: {
                event: "submission_needs_review",
                metadata: { status: "needs_review" },
              },
            });
            await this.notify(
              job,
              "operator",
              "submission_needs_review",
              "Submission needs review",
              "The external submission outcome is uncertain and needs reconciliation.",
            );
            return job;
          }

          const receiptReference = submitResult.value.receiptReference ?? null;
          job = await this.transitionJob(submitCost.job, "submitted", {
            stage: "submission",
            outputRefs: {
              submissionStatus: "submitted",
              receiptReference,
              costCents: submitResult.value.costCents ?? 0,
            },
            patch: { receiptReference },
            event: {
              event: "application_submitted",
              metadata: { receipt_reference: receiptReference },
            },
          });
          await this.repository.appendStage({
            jobId: job.id,
            tenantId: job.tenantId,
            stage: "evidence",
            status: "succeeded",
            attempt: Math.max(1, job.attempt),
            inputRefs: { snapshotId, snapshotHash },
            outputRefs: { receiptReference, snapshotHash },
            errorCode: null,
            startedAt: job.updatedAt,
            finishedAt: job.updatedAt,
            createdAt: job.updatedAt,
          });
          await this.notify(
            job,
            "customer",
            "application_submitted",
            "Application submitted",
            "The application was submitted successfully and a receipt reference was recorded.",
          );
          await this.notify(
            job,
            "operator",
            "application_submitted",
            "Application submitted",
            "The application was submitted successfully and a receipt reference was recorded.",
          );
          return job;
        }
        case "awaiting_documents":
        case "awaiting_clarification":
        case "awaiting_human_handoff":
        case "awaiting_approval":
        case "submitted":
        case "needs_review":
        case "failed":
        case "paused":
        case "cancelled":
          return job;
        default:
          return job;
      }
    }

    return job;
  }
}
