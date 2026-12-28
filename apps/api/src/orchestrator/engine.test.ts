import { describe, expect, it, vi } from "vitest";
import type { StaffPrincipal } from "../auth/principal.js";
import { InMemoryAutomationRepository } from "../testing/in-memory-automation-repository.js";
import { createMockOrchestratorAdapters } from "../testing/mock-orchestrator-adapters.js";
import { AutomationOrchestratorService } from "./engine.js";
import { OrchestratorError, OrchestratorStageError } from "./types.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const otherCustomerId = "33333333-3333-4333-8333-333333333333";
const principal: StaffPrincipal = {
  type: "staff",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  tenantId,
  role: "owner",
};
const reviewer: StaffPrincipal = { ...principal, role: "reviewer" };
const instruction = "Apply for Karim Rahman to CSE department at XYZ University by 2027-01-15";

function setup(
  adapterOptions: Parameters<typeof createMockOrchestratorAdapters>[0] = {},
  engineOptions: {
    now?: () => Date;
    retryBaseMs?: number;
    retryMaxMs?: number;
  } = {},
) {
  const now = engineOptions.now ?? (() => new Date("2026-12-16T10:00:00.000Z"));
  let nextId = 0;
  const repository = new InMemoryAutomationRepository({
    now,
    idFactory: () => {
      nextId += 1;
      return `job-${nextId}`;
    },
  });
  const fixture = createMockOrchestratorAdapters({
    customerMatches: [{ customerId, displayName: "Karim Rahman" }],
    ...adapterOptions,
  });
  const sleep = vi.fn(async () => undefined);
  const service = new AutomationOrchestratorService({
    repository,
    adapters: fixture.adapters,
    now,
    retryBaseMs: engineOptions.retryBaseMs ?? 250,
    retryMaxMs: engineOptions.retryMaxMs ?? 4000,
    sleep,
  });

  return { service, repository, fixture, sleep };
}

async function createFullJob(service: AutomationOrchestratorService, key = "idem-key-0001") {
  return service.createJob(principal, {
    customerId,
    instruction,
    idempotencyKey: key,
  });
}

describe("AutomationOrchestratorService instruction preview and intake", () => {
  it("previews a structured plan, resolves the customer, and asks clarifications when ambiguous", async () => {
    const { service, fixture } = setup();

    const preview = await service.previewInstruction(principal, instruction);

    expect(preview.readyForPlanning).toBe(true);
    expect(preview.clarificationQuestions).toEqual([]);
    expect(preview.plan).toMatchObject({
      customerName: "Karim Rahman",
      programName: "CSE department",
      institutionName: "XYZ University",
      deadline: "2027-01-15",
      customerId,
    });
    expect(fixture.calls.resolveByName).toEqual([{ tenantId, name: "Karim Rahman" }]);

    const missing = await service.previewInstruction(principal, "Apply for Karim");
    expect(missing.readyForPlanning).toBe(false);
    expect(missing.clarificationQuestions).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/institution|destination/i),
        expect.stringMatching(/program|position|post/i),
        expect.stringMatching(/deadline/i),
      ]),
    );

    const ambiguous = setup({
      customerMatches: [
        { customerId, displayName: "Karim Rahman" },
        { customerId: otherCustomerId, displayName: "Karim Other" },
      ],
    });
    const ambiguousPreview = await ambiguous.service.previewInstruction(principal, instruction);
    expect(ambiguousPreview.readyForPlanning).toBe(false);
    expect(ambiguousPreview.clarificationQuestions.join(" ")).toMatch(/multiple|more than one/i);
  });

  it("creates idempotent jobs, rejects conflicts, reviewer roles, and unauthorized customers", async () => {
    const { service, repository, fixture } = setup();

    const first = await service.createJob(principal, {
      customerId,
      instruction,
      idempotencyKey: "idem-key-0001",
    });

    expect(first.created).toBe(true);
    expect(first.job).toMatchObject({
      tenantId,
      customerId,
      operatorMemberId: principal.userId,
      status: "instruction_received",
      instructionText: instruction,
      idempotencyKey: "idem-key-0001",
    });
    expect(first.job.plan).toMatchObject({ customerId, customerName: "Karim Rahman" });
    expect(fixture.calls.authorizeCustomer).toEqual([
      { tenantId, staffUserId: principal.userId, role: "owner", customerId },
    ]);

    const repeat = await service.createJob(principal, {
      customerId,
      instruction,
      idempotencyKey: "idem-key-0001",
    });
    expect(repeat.created).toBe(false);
    expect(repeat.job.id).toBe(first.job.id);
    expect(await repository.listJobs(tenantId)).toHaveLength(1);

    await expect(
      service.createJob(principal, {
        customerId,
        instruction: "Apply for Another Person to Law at Other University by 2027-02-01",
        idempotencyKey: "idem-key-0001",
      }),
    ).rejects.toMatchObject({ code: "idempotency_conflict" });

    await expect(
      service.createJob(reviewer, {
        customerId,
        instruction,
        idempotencyKey: "idem-key-0002",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const denied = setup({ customerAuthorized: false });
    await expect(
      denied.service.createJob(principal, {
        customerId,
        instruction,
        idempotencyKey: "idem-key-0003",
      }),
    ).rejects.toMatchObject({ code: "customer_not_authorized" });
  });

  it("creates a clarification job when instruction fields are missing", async () => {
    const { service } = setup({
      customerMatches: [{ customerId, displayName: "Karim" }],
    });

    const created = await service.createJob(principal, {
      customerId,
      instruction: "Apply for Karim",
      idempotencyKey: "clarify-key-0001",
    });

    expect(created.job.status).toBe("awaiting_clarification");
    expect(created.job.pauseReason).toBe("clarification_required");
    expect(created.job.plan?.clarificationQuestions.length).toBeGreaterThan(0);
  });
});

describe("AutomationOrchestratorService end-to-end mock flow", () => {
  it("pauses for missing documents, resumes from a document-request signal, and submits with evidence", async () => {
    const { service, repository, fixture } = setup({ hasMissingDocuments: true });

    const created = await createFullJob(service);
    const firstAdvance = await service.advanceJob(principal, created.job.id);

    expect(firstAdvance.status).toBe("awaiting_documents");
    expect(firstAdvance).toMatchObject({
      integrationId: "11111111-1111-4111-8111-111111111111",
      integrationRevisionId: "22222222-2222-4222-8222-222222222222",
      requirementSetId: "33333333-3333-4333-8333-333333333333",
      gapReportId: "44444444-4444-4444-8444-444444444444",
      documentRequestId: "55555555-5555-4555-8555-555555555555",
    });
    expect(fixture.calls.discovery).toHaveLength(1);
    expect(fixture.calls.requirements).toHaveLength(1);
    expect(fixture.calls.gap).toHaveLength(1);
    expect(fixture.calls.documentRequests).toHaveLength(1);
    expect(fixture.calls.aiFill).toHaveLength(0);
    expect(fixture.calls.submission).toHaveLength(0);
    expect(fixture.calls.notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ audience: "customer", kind: "documents_required" }),
        expect.objectContaining({ audience: "operator", kind: "documents_required" }),
      ]),
    );

    const waitAgain = await service.advanceJob(principal, created.job.id);
    expect(waitAgain.status).toBe("awaiting_documents");
    expect(fixture.calls.discovery).toHaveLength(1);

    await service.enqueueApplicationResume({
      tenantId,
      customerId,
      applicationId: created.job.applicationId,
      requestId: "55555555-5555-4555-8555-555555555555",
      reason: "document_request_ready",
    });

    const resumedJob = (await service.getJob(principal, created.job.id)).job;
    expect(resumedJob.status).toBe("documents_ready");

    const completed = await service.advanceJob(principal, created.job.id);

    expect(completed.status).toBe("submitted");
    expect(completed).toMatchObject({
      snapshotId: "66666666-6666-4666-8666-666666666666",
      snapshotHash: "a".repeat(64),
      receiptReference: "RECEIPT-001",
    });
    expect(fixture.calls.aiFill).toHaveLength(1);
    expect(fixture.calls.snapshot).toHaveLength(1);
    expect(fixture.calls.submission).toHaveLength(1);
    expect(fixture.calls.submission[0]).toMatchObject({
      tenantId,
      customerId,
      applicationId: created.job.applicationId,
      jobId: created.job.id,
      snapshotId: "66666666-6666-4666-8666-666666666666",
      snapshotHash: "a".repeat(64),
      integrationId: "11111111-1111-4111-8111-111111111111",
    });
    expect(fixture.calls.notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ audience: "customer", kind: "application_submitted" }),
        expect.objectContaining({ audience: "operator", kind: "application_submitted" }),
      ]),
    );

    const timeline = await service.getJob(principal, created.job.id);
    expect(timeline.stages.map((stage) => stage.stage)).toEqual(
      expect.arrayContaining([
        "planning",
        "site_discovery",
        "requirements",
        "gap_analysis",
        "document_request",
        "documents",
        "filling",
        "snapshot",
        "submission",
        "evidence",
      ]),
    );
    expect(timeline.events.map((event) => event.event)).toEqual(
      expect.arrayContaining(["job_created", "status_changed", "document_request_created"]),
    );
    expect(timeline.events.some((event) => event.metadata.status === "submitted")).toBe(true);
    expect(await repository.listJobs(tenantId)).toHaveLength(1);
  });

  it("parks filling in ai_processing for the background worker and resumes after completion", async () => {
    const { service, repository, fixture } = setup({
      requiresApproval: false,
      hasMissingDocuments: false,
    });
    const originalPrepare = fixture.adapters.aiFill.prepare.bind(fixture.adapters.aiFill);
    fixture.adapters.aiFill.prepare = async (input) => {
      fixture.calls.aiFill.push(input);
      return { fields: [], needsInput: [], pending: { jobId: "ai-job-1" } };
    };
    const created = await createFullJob(service, "idem-ai-bg-0001");

    const waiting = await service.advanceJob(principal, created.job.id);

    expect(waiting.status).toBe("ai_processing");
    expect(fixture.calls.aiFill).toHaveLength(1);
    expect(fixture.calls.aiFill[0]).toMatchObject({ jobId: created.job.id });
    expect(fixture.calls.snapshot).toHaveLength(0);
    const timeline = await service.getJob(principal, created.job.id);
    expect(timeline.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: "ai_processing_queued",
          metadata: { ai_job_id: "ai-job-1" },
        }),
      ]),
    );

    fixture.adapters.aiFill.prepare = originalPrepare;
    await repository.saveJob({ ...waiting, status: "ready_for_submission" });
    await service.resumeAfterBackgroundAi({ tenantId, jobId: created.job.id });

    const resumed = (await service.getJob(principal, created.job.id)).job;
    expect(resumed.status).toBe("submitted");
    expect(fixture.calls.snapshot).toHaveLength(1);
  });

  it("leaves a live queued submission in submitting and records the queued attempt", async () => {
    const { service, fixture } = setup({
      requiresApproval: false,
      hasMissingDocuments: false,
      submissionStatus: "queued",
      submissionAttemptId: "99999999-9999-4999-8999-999999999999",
    });
    const created = await createFullJob(service);
    const queued = await service.advanceJob(principal, created.job.id);

    expect(queued.status).toBe("submitting");
    expect(fixture.calls.submission).toHaveLength(1);
    const timeline = await service.getJob(principal, created.job.id);
    expect(timeline.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: "submission_queued",
          metadata: { attempt_id: "99999999-9999-4999-8999-999999999999" },
        }),
      ]),
    );
    expect(timeline.stages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: "submission",
          outputRefs: {
            submissionStatus: "queued",
            attemptId: "99999999-9999-4999-8999-999999999999",
          },
        }),
      ]),
    );
  });

  it("reconciles ready document requests and auto-resumes the job through submission", async () => {
    const { service, repository, fixture } = setup({ hasMissingDocuments: true });
    const created = await createFullJob(service, "idem-key-doc-ready-0001");
    const waiting = await service.advanceJob(principal, created.job.id);

    expect(waiting.status).toBe("awaiting_documents");
    expect(waiting.documentRequestId).not.toBeNull();
    expect(await service.resumeReadyDocumentRequests()).toBe(0);

    repository.markDocumentRequestReady(waiting.documentRequestId!);
    expect(await service.resumeReadyDocumentRequests()).toBe(1);

    const completed = (await service.getJob(principal, created.job.id)).job;
    expect(completed.status).toBe("submitted");
    expect(fixture.calls.aiFill).toHaveLength(1);
    expect(fixture.calls.snapshot).toHaveLength(1);
    expect(fixture.calls.submission).toHaveLength(1);
  });

  it("continues a job already moved to documents_ready by the ready-request trigger", async () => {
    const { service, repository, fixture } = setup({ hasMissingDocuments: true });
    const created = await createFullJob(service, "idem-key-doc-ready-0002");
    const waiting = await service.advanceJob(principal, created.job.id);
    expect(waiting.status).toBe("awaiting_documents");

    // Simulate the DB trigger moving the job when the request became ready.
    await repository.saveJob({
      ...waiting,
      status: "documents_ready",
      nextRunAt: "2026-12-16T10:00:00.000Z",
    });
    repository.markDocumentRequestReady(waiting.documentRequestId!);

    expect(await service.resumeReadyDocumentRequests()).toBe(1);
    expect((await service.getJob(principal, created.job.id)).job.status).toBe("submitted");
    expect(fixture.calls.aiFill).toHaveLength(1);
  });

  it("does not consume the execution attempt budget on first-try successful stages", async () => {
    const { service } = setup({ requiresApproval: true, hasMissingDocuments: false });
    const created = await createFullJob(service, "idem-key-budget-0001");

    const awaiting = await service.advanceJob(principal, created.job.id);

    expect(awaiting.status).toBe("awaiting_approval");
    // One attempt covers the first-try stages; later stages must not keep
    // incrementing the budget before the browser worker claims submission.
    expect(awaiting.attempt).toBe(1);
    expect(awaiting.attempt).toBeLessThan(awaiting.maxAttempts);
  });

  it("honors the optional approval gate and drives submission only after approval", async () => {
    const { service, fixture } = setup({ requiresApproval: true, hasMissingDocuments: false });
    const created = await createFullJob(service);
    const awaiting = await service.advanceJob(principal, created.job.id);

    expect(awaiting.status).toBe("awaiting_approval");
    expect(awaiting.approvalRequired).toBe(true);
    expect(fixture.calls.snapshot).toHaveLength(1);
    expect(fixture.calls.submission).toHaveLength(0);
    expect(fixture.calls.notifications).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "approval_required" })]),
    );

    const completed = await service.approveJob(principal, created.job.id);

    expect(completed.status).toBe("submitted");
    expect(completed.approvalGrantedAt).not.toBeNull();
    expect(completed.approvalGrantedByMemberId).toBe(principal.userId);
    expect(fixture.calls.submission).toHaveLength(1);
    expect(fixture.calls.submission[0]).toMatchObject({ snapshotId: awaiting.snapshotId });
  });
});

describe("AutomationOrchestratorService retries, budgets, and operator controls", () => {
  it("retries retryable stage errors with bounded backoff and succeeds", async () => {
    const { service, fixture, sleep } = setup({
      hasMissingDocuments: false,
      fail: {
        discovery: {
          times: 1,
          error: new OrchestratorStageError("discovery_unavailable", "Discovery failed.", {
            retryable: true,
          }),
        },
      },
    });
    const created = await createFullJob(service);

    const completed = await service.advanceJob(principal, created.job.id);

    expect(completed.status).toBe("submitted");
    expect(fixture.calls.discovery).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(250);

    const timeline = await service.getJob(principal, created.job.id);
    expect(timeline.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: "stage_retry",
          metadata: expect.objectContaining({ stage: "site_discovery", attempt: 1 }),
        }),
      ]),
    );
    expect(timeline.stages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: "site_discovery", status: "failed" }),
        expect.objectContaining({ stage: "site_discovery", status: "succeeded" }),
      ]),
    );
  });

  it("fails after attempt exhaustion, surfaces operator notification, and allows bounded operator retry", async () => {
    const { service, fixture } = setup({
      hasMissingDocuments: false,
      fail: {
        discovery: {
          times: 2,
          error: new OrchestratorStageError("discovery_unavailable", "Discovery failed.", {
            retryable: true,
          }),
        },
      },
    });
    const created = await service.createJob(principal, {
      customerId,
      instruction,
      idempotencyKey: "idem-key-0002",
      maxAttempts: 2,
    });
    const failed = await service.advanceJob(principal, created.job.id);

    expect(failed.status).toBe("failed");
    expect(failed.errorCode).toBe("discovery_unavailable");
    expect(fixture.calls.discovery).toHaveLength(2);
    expect(fixture.calls.notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ audience: "operator", kind: "job_failed" }),
      ]),
    );

    const noOp = await service.advanceJob(principal, created.job.id);
    expect(noOp.status).toBe("failed");
    expect(fixture.calls.discovery).toHaveLength(2);

    const retried = await service.retryJob(principal, created.job.id);
    expect(retried.status).toBe("planning");
    expect(retried.errorCode).toBeNull();
    expect(retried.attempt).toBe(0);

    const completed = await service.advanceJob(principal, created.job.id);
    expect(completed.status).toBe("submitted");
    expect(fixture.calls.discovery).toHaveLength(3);
  });

  it("enforces cost budgets and fails closed with an operator notification", async () => {
    const { service, fixture } = setup({
      hasMissingDocuments: false,
      costs: { discovery: 700 },
    });
    const created = await service.createJob(principal, {
      customerId,
      instruction,
      idempotencyKey: "budget-key-0001",
      costBudgetCents: 500,
    });

    const failed = await service.advanceJob(principal, created.job.id);

    expect(failed.status).toBe("failed");
    expect(failed.errorCode).toBe("budget_exceeded");
    expect(fixture.calls.requirements).toHaveLength(0);
    expect(fixture.calls.notifications).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "job_failed" })]),
    );
  });

  it("supports pause, resume, cancel, and denies non-operator roles", async () => {
    const { service, fixture } = setup({ hasMissingDocuments: true });
    const created = await createFullJob(service, "idem-key-0003");
    await service.advanceJob(principal, created.job.id);

    const paused = await service.pauseJob(principal, created.job.id, "Operator review");
    expect(paused.status).toBe("paused");
    expect(paused.resumeStatus).toBe("awaiting_documents");
    expect(paused.pauseReason).toBe("Operator review");

    const resumed = await service.resumeJob(principal, created.job.id);
    expect(resumed.status).toBe("awaiting_documents");
    expect(resumed.resumeStatus).toBeNull();

    const cancelled = await service.cancelJob(principal, created.job.id, "Operator cancelled");
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.finishedAt).not.toBeNull();

    const noOp = await service.advanceJob(principal, created.job.id);
    expect(noOp.status).toBe("cancelled");
    expect(fixture.calls.submission).toHaveLength(0);

    await expect(service.cancelJob(principal, created.job.id)).rejects.toMatchObject({
      code: "invalid_transition",
    });
    await expect(service.advanceJob(reviewer, created.job.id)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(service.getJob(reviewer, created.job.id)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("returns short instruction validation and idempotency errors with safe codes", async () => {
    const { service } = setup({ customerAuthorized: false });

    await expect(
      service.createJob(principal, {
        customerId: "not-a-uuid",
        instruction,
        idempotencyKey: "idem-key-0004",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(service.previewInstruction(principal, "   ")).rejects.toBeInstanceOf(
      OrchestratorError,
    );
  });
});
