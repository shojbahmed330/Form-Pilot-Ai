import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { SessionResolver } from "../auth/session.js";
import type { StaffPrincipal } from "../auth/principal.js";
import { InMemoryAutomationRepository } from "../testing/in-memory-automation-repository.js";
import { createMockOrchestratorAdapters } from "../testing/mock-orchestrator-adapters.js";
import { AutomationOrchestratorService } from "./engine.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const principal: StaffPrincipal = {
  type: "staff",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  tenantId,
  role: "owner",
};
const instruction = "Apply for Karim Rahman to CSE department at XYZ University by 2027-01-15";

function setup() {
  const now = () => new Date("2026-12-16T10:00:00.000Z");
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
    hasMissingDocuments: true,
  });
  const service = new AutomationOrchestratorService({
    repository,
    adapters: fixture.adapters,
    now,
    sleep: async () => undefined,
  });
  const sessionResolver = vi.fn<SessionResolver>(async () => principal);
  const app = buildApp({
    logger: false,
    sessionResolver,
    orchestrator: service,
  });

  return { app, service, sessionResolver, fixture };
}

describe("automation orchestrator routes", () => {
  it("previews instructions and returns validation errors for malformed input", async () => {
    const { app } = setup();

    const response = await app.inject({
      method: "POST",
      url: "/v1/automation/plan",
      payload: { instruction },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      readyForPlanning: true,
      clarificationQuestions: [],
      plan: {
        customerName: "Karim Rahman",
        institutionName: "XYZ University",
        programName: "CSE department",
        deadline: "2027-01-15",
        customerId,
      },
    });

    const invalid = await app.inject({
      method: "POST",
      url: "/v1/automation/plan",
      payload: { instruction: "   " },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ error: { code: "validation_error" } });

    await app.close();
  });

  it("creates jobs idempotently, exposes timeline, advances, and cancels", async () => {
    const { app } = setup();

    const created = await app.inject({
      method: "POST",
      url: "/v1/automation/jobs",
      payload: {
        customerId,
        instruction,
        idempotencyKey: "route-idem-0001",
      },
    });

    expect(created.statusCode).toBe(201);
    const createdBody = created.json() as {
      created: boolean;
      job: { id: string; status: string; applicationId: string };
    };
    expect(createdBody.created).toBe(true);
    expect(createdBody.job.status).toBe("instruction_received");
    const jobId = createdBody.job.id;

    const repeat = await app.inject({
      method: "POST",
      url: "/v1/automation/jobs",
      payload: {
        customerId,
        instruction,
        idempotencyKey: "route-idem-0001",
      },
    });
    expect((repeat.json() as { created: boolean }).created).toBe(false);

    const conflict = await app.inject({
      method: "POST",
      url: "/v1/automation/jobs",
      payload: {
        customerId,
        instruction: "Apply for Another Person to Law at Other University by 2027-02-01",
        idempotencyKey: "route-idem-0001",
      },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({ error: { code: "conflict" } });

    const advanced = await app.inject({
      method: "POST",
      url: `/v1/automation/jobs/${jobId}/advance`,
    });
    expect(advanced.statusCode).toBe(200);
    expect(advanced.json()).toMatchObject({ job: { id: jobId, status: "awaiting_documents" } });

    const timeline = await app.inject({
      method: "GET",
      url: `/v1/automation/jobs/${jobId}`,
    });
    expect(timeline.statusCode).toBe(200);
    expect(timeline.json()).toMatchObject({
      job: { id: jobId, status: "awaiting_documents" },
      stages: expect.any(Array),
      events: expect.any(Array),
    });

    const list = await app.inject({ method: "GET", url: "/v1/automation/jobs" });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { jobs: unknown[] }).jobs).toHaveLength(1);

    const cancelled = await app.inject({
      method: "POST",
      url: `/v1/automation/jobs/${jobId}/cancel`,
      payload: { reason: "Operator cancelled" },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ job: { status: "cancelled" } });

    const missing = await app.inject({
      method: "GET",
      url: "/v1/automation/jobs/missing-job",
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: "not_found" } });

    await app.close();
  });

  it("supports pause, resume, and approval-gated submit actions", async () => {
    const { app, sessionResolver, service } = setup();

    const created = await app.inject({
      method: "POST",
      url: "/v1/automation/jobs",
      payload: {
        customerId,
        instruction,
        idempotencyKey: "route-idem-0002",
      },
    });
    const jobId = (created.json() as { job: { id: string } }).job.id;

    await app.inject({ method: "POST", url: `/v1/automation/jobs/${jobId}/advance` });

    const paused = await app.inject({
      method: "POST",
      url: `/v1/automation/jobs/${jobId}/pause`,
      payload: { reason: "Waiting for operator review" },
    });
    expect(paused.statusCode).toBe(200);
    expect(paused.json()).toMatchObject({ job: { status: "paused" } });

    const resumed = await app.inject({
      method: "POST",
      url: `/v1/automation/jobs/${jobId}/resume`,
    });
    expect(resumed.statusCode).toBe(200);
    expect(resumed.json()).toMatchObject({ job: { status: "awaiting_documents" } });

    // Approval-gated job using a separate service fixture.
    const approvalFixture = createMockOrchestratorAdapters({
      customerMatches: [{ customerId, displayName: "Karim Rahman" }],
      hasMissingDocuments: false,
      requiresApproval: true,
    });
    const approvalService = new AutomationOrchestratorService({
      repository: new InMemoryAutomationRepository({
        now: () => new Date("2026-12-16T10:00:00.000Z"),
        idFactory: () => "approval-job-1",
      }),
      adapters: approvalFixture.adapters,
      sleep: async () => undefined,
    });
    expect(service).toBeDefined();
    sessionResolver.mockResolvedValue(principal);
    const approvalApp = buildApp({
      logger: false,
      sessionResolver,
      orchestrator: approvalService,
    });
    const approvalCreated = await approvalApp.inject({
      method: "POST",
      url: "/v1/automation/jobs",
      payload: {
        customerId,
        instruction,
        idempotencyKey: "route-idem-approval-1",
      },
    });
    const approvalJobId = (approvalCreated.json() as { job: { id: string } }).job.id;
    await approvalApp.inject({
      method: "POST",
      url: `/v1/automation/jobs/${approvalJobId}/advance`,
    });
    const approved = await approvalApp.inject({
      method: "POST",
      url: `/v1/automation/jobs/${approvalJobId}/approve`,
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({ job: { status: "submitted" } });

    await approvalApp.close();
    await app.close();
  });

  it("rejects unauthenticated, non-staff, and reviewer requests", async () => {
    const { app, sessionResolver } = setup();

    sessionResolver.mockResolvedValueOnce(null);
    const unauthenticated = await app.inject({
      method: "POST",
      url: "/v1/automation/plan",
      payload: { instruction },
    });
    expect(unauthenticated.statusCode).toBe(401);

    sessionResolver.mockResolvedValueOnce({
      type: "customer",
      userId: "customer-user",
      tenantId,
      customerId,
    });
    const customer = await app.inject({
      method: "POST",
      url: "/v1/automation/plan",
      payload: { instruction },
    });
    expect(customer.statusCode).toBe(403);

    sessionResolver.mockResolvedValue({ ...principal, role: "reviewer" });
    const reviewer = await app.inject({
      method: "POST",
      url: "/v1/automation/plan",
      payload: { instruction },
    });
    expect(reviewer.statusCode).toBe(403);

    await app.close();
  });
});
