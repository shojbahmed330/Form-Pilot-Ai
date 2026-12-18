import { describe, expect, it, vi } from "vitest";
import { SupabaseAutomationJobRepository } from "./supabase-repository.js";
import { OrchestratorError } from "./types.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";
const memberId = "55555555-5555-4555-8555-555555555555";
const serviceKey = "synthetic-service-role-key-1234567890";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const row = {
  id: jobId,
  tenant_id: tenantId,
  customer_id: customerId,
  application_id: applicationId,
  operator_member_id: memberId,
  status: "instruction_received",
  instruction_text: "Apply for Karim at Example University",
  instruction_hash: "a".repeat(64),
  idempotency_key: "automation-idem-0001",
  plan_json: {
    instructionText: "Apply for Karim at Example University",
    clarificationQuestions: [],
    readyForPlanning: true,
  },
  integration_id: null,
  integration_revision_id: null,
  requirement_set_id: null,
  gap_report_id: null,
  document_request_id: null,
  snapshot_id: null,
  snapshot_hash: null,
  receipt_reference: null,
  attempt: 0,
  max_attempts: 5,
  cost_budget_cents: 500,
  cost_spent_cents: 0,
  approval_required: false,
  approval_granted_at: null,
  approval_granted_by_member_id: null,
  pause_reason: null,
  resume_status: null,
  error_code: null,
  cancel_requested_at: null,
  lease_id: null,
  lease_owner: null,
  lease_expires_at: null,
  next_run_at: "2026-12-18T10:00:00.000Z",
  created_at: "2026-12-18T10:00:00.000Z",
  updated_at: "2026-12-18T10:00:00.000Z",
  started_at: null,
  finished_at: null,
};

const plan = {
  instructionText: "Apply for Karim at Example University",
  clarificationQuestions: [],
  readyForPlanning: true,
};

describe("SupabaseAutomationJobRepository", () => {
  it("returns existing job on idempotent create and rejects conflicting fingerprint", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse([row]));
    const repository = new SupabaseAutomationJobRepository({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const existing = await repository.createJob({
      tenantId,
      customerId,
      applicationId,
      operatorMemberId: memberId,
      instructionText: row.instruction_text,
      instructionHash: row.instruction_hash,
      idempotencyKey: row.idempotency_key,
      plan,
      status: "instruction_received",
      pauseReason: null,
    });

    expect(existing).toMatchObject({
      created: false,
      job: {
        id: jobId,
        tenantId,
        status: "instruction_received",
        approvalRequired: false,
      },
    });

    await expect(
      repository.createJob({
        tenantId,
        customerId,
        applicationId,
        operatorMemberId: memberId,
        instructionText: "Different instruction",
        instructionHash: "b".repeat(64),
        idempotencyKey: row.idempotency_key,
        plan,
        status: "instruction_received",
        pauseReason: null,
      }),
    ).rejects.toMatchObject({ code: "idempotency_conflict" });
  });

  it("creates an application when needed and calls the service create RPC", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });

      if (url.includes("/rest/v1/automation_jobs?") && init?.method !== "POST") {
        return jsonResponse([]);
      }
      if (url.includes("/rest/v1/applications")) {
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toMatchObject({
          customer_id: customerId,
          tenant_id: tenantId,
          status: "draft",
        });
        return jsonResponse([{ id: applicationId }]);
      }
      if (url.includes("/rest/v1/rpc/automation_job_create_service")) {
        expect(init?.method).toBe("POST");
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        expect(body).toMatchObject({
          p_tenant_id: tenantId,
          p_customer_id: customerId,
          p_application_id: applicationId,
          p_operator_member_id: memberId,
          p_idempotency_key: "automation-idem-0001",
        });
        return jsonResponse({ ...row, created: true });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const repository = new SupabaseAutomationJobRepository({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await repository.createJob({
      tenantId,
      customerId,
      operatorMemberId: memberId,
      instructionText: row.instruction_text,
      instructionHash: row.instruction_hash,
      idempotencyKey: row.idempotency_key,
      plan: {
        ...plan,
        institutionName: "Example University",
        programName: "CSE",
      },
      status: "instruction_received",
      pauseReason: null,
    });

    expect(result.created).toBe(true);
    expect(result.job.applicationId).toBe(applicationId);
    expect(
      calls.some((call) => call.url.includes("/rest/v1/rpc/automation_job_create_service")),
    ).toBe(true);
    for (const call of calls) {
      expect(call.url).not.toContain(serviceKey);
    }
  });

  it("lists jobs, saves transitions, and appends/reads stages and events with tenant scoping", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });

      if (init?.method === "PATCH") {
        expect(url).toContain(`tenant_id=eq.${tenantId}`);
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        expect(body).toMatchObject({
          status: "planning",
          approval_required: true,
          approval_granted_by_member_id: memberId,
        });
        return jsonResponse([{ ...row, status: "planning", approval_required: true }]);
      }
      if (url.includes("/rest/v1/automation_jobs?")) {
        return jsonResponse([row]);
      }
      if (url.includes("/rest/v1/automation_job_stages?") && init?.method === undefined) {
        return jsonResponse([
          {
            job_id: jobId,
            tenant_id: tenantId,
            stage: "planning",
            status: "succeeded",
            attempt: 1,
            input_refs: {},
            output_refs: { applicationId },
            error_code: null,
            started_at: "2026-12-18T10:01:00.000Z",
            finished_at: "2026-12-18T10:01:00.000Z",
            created_at: "2026-12-18T10:01:00.000Z",
          },
        ]);
      }
      if (url.includes("/rest/v1/automation_job_events?") && init?.method === undefined) {
        return jsonResponse([
          {
            job_id: jobId,
            tenant_id: tenantId,
            stage: null,
            event: "job_created",
            actor_type: "staff",
            actor_member_id: memberId,
            metadata: { status: "instruction_received" },
            created_at: "2026-12-18T10:00:00.000Z",
          },
        ]);
      }
      if (
        (url.includes("/rest/v1/automation_job_stages") ||
          url.includes("/rest/v1/automation_job_events")) &&
        init?.method === "POST"
      ) {
        return jsonResponse([{}]);
      }
      throw new Error(`Unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    const repository = new SupabaseAutomationJobRepository({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const jobs = await repository.listJobs(tenantId, { customerId });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.id).toBe(jobId);

    const job = jobs[0]!;
    await repository.saveJob({
      ...job,
      status: "planning",
      approvalRequired: true,
      approvalGrantedByMemberId: memberId,
    });

    await repository.appendStage({
      jobId,
      tenantId,
      stage: "planning",
      status: "succeeded",
      attempt: 1,
      inputRefs: {},
      outputRefs: { applicationId },
      errorCode: null,
      startedAt: "2026-12-18T10:01:00.000Z",
      finishedAt: "2026-12-18T10:01:00.000Z",
      createdAt: "2026-12-18T10:01:00.000Z",
    });
    await repository.appendEvent({
      jobId,
      tenantId,
      stage: null,
      event: "job_created",
      actorType: "staff",
      actorMemberId: memberId,
      metadata: { status: "instruction_received" },
      createdAt: "2026-12-18T10:00:00.000Z",
    });

    const stages = await repository.listStages(tenantId, jobId);
    const events = await repository.listEvents(tenantId, jobId);
    expect(stages[0]).toMatchObject({ stage: "planning", status: "succeeded" });
    expect(events[0]).toMatchObject({ event: "job_created", actorType: "staff" });

    for (const call of calls) {
      expect(call.url).not.toContain(serviceKey);
    }
  });

  it("maps database write failures to safe orchestrator errors", async () => {
    const repository = new SupabaseAutomationJobRepository({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: (async () => new Response("conflict", { status: 409 })) as typeof fetch,
    });

    const job = {
      id: jobId,
      tenantId,
      customerId,
      applicationId,
      operatorMemberId: memberId,
      status: "planning" as const,
      instructionText: row.instruction_text,
      instructionHash: row.instruction_hash,
      idempotencyKey: row.idempotency_key,
      plan,
      integrationId: null,
      integrationRevisionId: null,
      requirementSetId: null,
      gapReportId: null,
      documentRequestId: null,
      snapshotId: null,
      snapshotHash: null,
      receiptReference: null,
      attempt: 0,
      maxAttempts: 5,
      costBudgetCents: 500,
      costSpentCents: 0,
      approvalRequired: false,
      approvalGrantedAt: null,
      approvalGrantedByMemberId: null,
      pauseReason: null,
      resumeStatus: null,
      errorCode: null,
      cancelRequestedAt: null,
      leaseId: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      nextRunAt: "2026-12-18T10:00:00.000Z",
      createdAt: "2026-12-18T10:00:00.000Z",
      updatedAt: "2026-12-18T10:00:00.000Z",
      startedAt: null,
      finishedAt: null,
    };

    await expect(repository.saveJob(job)).rejects.toBeInstanceOf(OrchestratorError);
    await expect(repository.saveJob(job)).rejects.toMatchObject({ code: "idempotency_conflict" });
  });
});
