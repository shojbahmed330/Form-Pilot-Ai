import { describe, expect, it } from "vitest";
import type { StaffPrincipal } from "../auth/principal.js";
import { ManualSubmissionService } from "./manual-submission.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const staff: StaffPrincipal = {
  type: "staff",
  userId: "44444444-4444-4444-8444-444444444444",
  memberId: "55555555-5555-4555-8555-555555555555",
  tenantId,
  role: "operator",
};

type Call = { method: string; url: string; body: unknown };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function setup(
  options: {
    applicationStatus?: string;
    canManage?: boolean;
    historyFails?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, url, body });

    if (url.includes("/rest/v1/applications?") && method === "GET") {
      return jsonResponse([
        {
          id: applicationId,
          customer_id: customerId,
          tenant_id: tenantId,
          status: options.applicationStatus ?? "approved",
          title: "Application",
          destination_name: "Example",
        },
      ]);
    }
    if (url.endsWith("/rest/v1/rpc/automation_staff_can_manage_customer")) {
      return jsonResponse(options.canManage ?? true);
    }
    if (url.includes("/rest/v1/applications?") && method === "PATCH") {
      return jsonResponse([{ id: applicationId, status: "submitted" }]);
    }
    if (url.endsWith("/rest/v1/application_status_history")) {
      if (options.historyFails) return new Response("failed", { status: 500 });
      return new Response(null, { status: 201 });
    }
    if (url.endsWith("/rest/v1/organization_audit_events")) {
      return new Response(null, { status: 201 });
    }
    throw new Error(`Unexpected request ${method} ${url}`);
  };
  const service = new ManualSubmissionService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey: "synthetic-service-role-key-123456",
      fetchImpl: fetchImpl as typeof fetch,
    },
    now: () => new Date("2026-12-28T10:00:00.000Z"),
  });
  return { service, calls };
}

describe("ManualSubmissionService", () => {
  it("records a staff-attested manual submission for a customer-approved application", async () => {
    const { service, calls } = setup();

    const result = await service.record(staff, {
      applicationId,
      receiptReference: "BDJ-2026-0001",
      note: "Submitted on BDJobs in browser",
    });

    expect(result).toEqual({
      applicationId,
      customerId,
      status: "submitted",
      submittedAt: "2026-12-28T10:00:00.000Z",
      receiptReference: "BDJ-2026-0001",
      note: "Submitted on BDJobs in browser",
    });
    const patch = calls.find(
      (call) => call.method === "PATCH" && call.url.includes("/rest/v1/applications?"),
    );
    expect(patch?.body).toEqual({
      status: "submitted",
      submitted_at: "2026-12-28T10:00:00.000Z",
    });
    const history = calls.find((call) => call.url.endsWith("/rest/v1/application_status_history"));
    expect(history?.body).toMatchObject({
      application_id: applicationId,
      customer_id: customerId,
      from_status: "approved",
      to_status: "submitted",
      actor_type: "staff",
    });
    expect((history?.body as { note: string }).note).toContain("BDJ-2026-0001");
    const audit = calls.find((call) => call.url.endsWith("/rest/v1/organization_audit_events"));
    expect(audit?.body).toMatchObject({
      organization_id: tenantId,
      actor_member_id: staff.memberId,
      action: "application.manual_submission_recorded",
      target_type: "application",
      target_id: applicationId,
    });
  });

  it("requires customer approval and refuses duplicate or unauthorized submissions", async () => {
    const { service } = setup();
    await expect(
      service.record(
        { ...staff, role: "reviewer" },
        {
          applicationId,
          receiptReference: "R-1",
        },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      service.record(staff, { applicationId, receiptReference: " " }),
    ).rejects.toMatchObject({
      code: "validation_error",
    });

    const waiting = setup({ applicationStatus: "awaiting_customer_approval" });
    await expect(
      waiting.service.record(staff, { applicationId, receiptReference: "R-1" }),
    ).rejects.toMatchObject({ code: "conflict" });

    const submitted = setup({ applicationStatus: "submitted" });
    await expect(
      submitted.service.record(staff, { applicationId, receiptReference: "R-1" }),
    ).rejects.toMatchObject({ code: "conflict" });

    const unauthorized = setup({ canManage: false });
    await expect(
      unauthorized.service.record(staff, { applicationId, receiptReference: "R-1" }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("rolls the application back to approved if the status history cannot be recorded", async () => {
    const { service, calls } = setup({ historyFails: true });

    await expect(
      service.record(staff, { applicationId, receiptReference: "R-1" }),
    ).rejects.toMatchObject({ code: "dependency_unavailable" });
    const patches = calls.filter(
      (call) => call.method === "PATCH" && call.url.includes("/rest/v1/applications?"),
    );
    expect(patches).toHaveLength(2);
    expect(patches[1]?.body).toEqual({ status: "approved", submitted_at: null });
  });
});
