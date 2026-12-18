import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { Principal } from "../auth/principal.js";
import { HandoffService, type HandoffRepository, type StaffHandoffView } from "./service.js";
import { SupabaseHandoffRepository } from "./supabase-repository.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const otherTenantId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const otherCustomerId = "44444444-4444-4444-8444-444444444444";
const applicationId = "55555555-5555-4555-8555-555555555555";
const jobId = "66666666-6666-4666-8666-666666666666";
const handoffId = "77777777-7777-4777-8777-777777777777";
const memberId = "88888888-8888-4888-8888-888888888888";
const authUserId = "99999999-9999-4999-8999-999999999999";
const customerUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function handoffRecord(overrides: Partial<StaffHandoffView> = {}): StaffHandoffView {
  return {
    handoffId,
    tenantId,
    customerId,
    applicationId,
    jobId,
    handoffType: "otp_mfa",
    mode: "assisted_kiosk",
    status: "pending",
    reason: "OTP/MFA requires a human step.",
    instructions: "Complete the step privately in the secure browser session.",
    expiresAt: "2026-12-18T12:00:00.000Z",
    completedAt: null,
    completedByType: null,
    completedByMemberId: null,
    completedByCustomerUserId: null,
    evidenceHash: null,
    ...overrides,
  };
}

function createRepository(overrides: Partial<HandoffRepository> = {}) {
  const record = handoffRecord();
  const repository: HandoffRepository = {
    findById: vi.fn(async (id: string) => (id === handoffId ? record : undefined)),
    canStaffManageCustomer: vi.fn(async () => true),
    complete: vi.fn<HandoffRepository["complete"]>(async (input) => {
      return {
        ...record,
        status: "completed",
        completedAt: "2026-12-18T11:00:00.000Z",
        completedByType: input.completionType,
        completedByMemberId: input.actorMemberId ?? null,
        completedByCustomerUserId: input.customerUserId ?? null,
        evidenceHash: input.evidenceHash ?? null,
      };
    }),
    cancel: vi.fn<HandoffRepository["cancel"]>(async () => ({ ...record, status: "cancelled" })),
    expireDue: vi.fn(async () => 2),
    issueRemoteToken: vi.fn<HandoffRepository["issueRemoteToken"]>(async (input) => ({
      tokenId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      expiresAt: input.expiresAt,
    })),
    redeemRemoteToken: vi.fn<HandoffRepository["redeemRemoteToken"]>(async (input) => ({
      ...record,
      mode: "remote_handoff",
      status: "completed",
      completedAt: "2026-12-18T11:00:00.000Z",
      completedByType: "customer",
      completedByCustomerUserId: input.customerUserId,
      evidenceHash: input.evidenceHash,
    })),
    ...overrides,
  };
  return repository;
}

const owner: Principal = {
  type: "staff",
  userId: authUserId,
  memberId,
  tenantId,
  role: "owner",
};
const customer: Principal = {
  type: "customer",
  userId: customerUserId,
  tenantId,
  customerId,
};

function createApp(principal: Principal | null) {
  const repository = createRepository();
  const service = new HandoffService({ repository });
  const app = buildApp({
    logger: false,
    sessionResolver: async () => principal,
    handoffs: service,
  });
  return { app, repository };
}

describe("handoff API routes", () => {
  it("lets authorized staff read and complete a tenant handoff with hash-only evidence", async () => {
    const { app, repository } = createApp(owner);

    const read = await app.inject({ method: "GET", url: `/v1/handoffs/${handoffId}` });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({
      handoff: { handoffId, status: "pending", handoffType: "otp_mfa" },
    });

    const completed = await app.inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/complete`,
      payload: { evidenceHash: "a".repeat(64) },
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({
      handoff: {
        handoffId,
        status: "completed",
        completedByType: "staff",
        completedByMemberId: memberId,
        evidenceHash: "a".repeat(64),
      },
    });
    expect(repository.complete).toHaveBeenCalledWith({
      handoffId,
      completionType: "staff",
      actorMemberId: memberId,
      customerUserId: null,
      evidenceHash: "a".repeat(64),
    });

    await app.close();
  });

  it("hides cross-tenant handoffs, rejects unassigned staff, and validates evidence", async () => {
    const otherTenant = createApp({ ...owner, tenantId: otherTenantId });
    const crossRead = await otherTenant.app.inject({
      method: "GET",
      url: `/v1/handoffs/${handoffId}`,
    });
    expect(crossRead.statusCode).toBe(404);
    await otherTenant.app.close();

    const unassignedRepo = createRepository({
      canStaffManageCustomer: vi.fn(async () => false),
    });
    const unassignedApp = buildApp({
      logger: false,
      sessionResolver: async () => owner,
      handoffs: new HandoffService({ repository: unassignedRepo }),
    });
    const denied = await unassignedApp.inject({
      method: "GET",
      url: `/v1/handoffs/${handoffId}`,
    });
    expect(denied.statusCode).toBe(403);
    await unassignedApp.close();

    const invalidEvidence = await createApp(owner).app.inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/complete`,
      payload: { evidenceHash: "not-a-sha256" },
    });
    expect(invalidEvidence.statusCode).toBe(400);
  });

  it("allows the owning customer to view safe fields and complete, but never cancel", async () => {
    const { app, repository } = createApp(customer);

    const read = await app.inject({ method: "GET", url: `/v1/handoffs/${handoffId}` });
    expect(read.statusCode).toBe(200);
    const body = read.json() as { handoff: Record<string, unknown> };
    expect(body.handoff).toEqual({
      handoffId,
      handoffType: "otp_mfa",
      mode: "assisted_kiosk",
      status: "pending",
      reason: "OTP/MFA requires a human step.",
      instructions: "Complete the step privately in the secure browser session.",
      expiresAt: "2026-12-18T12:00:00.000Z",
      completedAt: null,
    });
    expect(body.handoff).not.toHaveProperty("evidenceHash");
    expect(body.handoff).not.toHaveProperty("completedByCustomerUserId");

    const completed = await app.inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/complete`,
      payload: {},
    });
    expect(completed.statusCode).toBe(200);
    expect(repository.complete).toHaveBeenCalledWith({
      handoffId,
      completionType: "customer",
      actorMemberId: null,
      customerUserId,
      evidenceHash: null,
    });

    const cancel = await app.inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/cancel`,
    });
    expect(cancel.statusCode).toBe(403);
    await app.close();

    const foreignCustomer = createApp({ ...customer, customerId: otherCustomerId });
    const foreignRead = await foreignCustomer.app.inject({
      method: "GET",
      url: `/v1/handoffs/${handoffId}`,
    });
    expect(foreignRead.statusCode).toBe(404);
    await foreignCustomer.app.close();
  });

  it("issues a hash-only remote handoff token to staff and completes it as the owning customer", async () => {
    const remoteRepo = createRepository({
      findById: vi.fn(async () => handoffRecord({ mode: "remote_handoff" })),
    });
    const staffApp = buildApp({
      logger: false,
      sessionResolver: async () => owner,
      handoffs: new HandoffService({
        repository: remoteRepo,
        now: () => new Date("2026-12-18T11:00:00.000Z"),
      }),
    });

    const issued = await staffApp.inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/remote-token`,
      payload: { ttlSeconds: 300 },
    });
    expect(issued.statusCode).toBe(201);
    const issuedBody = issued.json() as {
      handoffId: string;
      token: string;
      path: string;
      expiresAt: string;
    };
    expect(issuedBody.handoffId).toBe(handoffId);
    expect(issuedBody.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issuedBody.path).toContain(`/portal/handoffs/${handoffId}?token=`);
    expect(issuedBody.expiresAt).toBe("2026-12-18T11:05:00.000Z");
    expect(remoteRepo.issueRemoteToken).toHaveBeenCalledWith({
      handoffId,
      tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      expiresAt: "2026-12-18T11:05:00.000Z",
    });
    expect(JSON.stringify(issuedBody)).not.toContain("tokenHash");
    await staffApp.close();

    const customerApp = buildApp({
      logger: false,
      sessionResolver: async () => customer,
      handoffs: new HandoffService({ repository: remoteRepo }),
    });
    const completed = await customerApp.inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/remote-complete`,
      payload: { token: issuedBody.token, evidenceHash: "e".repeat(64) },
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({
      handoff: {
        handoffId,
        mode: "remote_handoff",
        status: "completed",
        completedAt: "2026-12-18T11:00:00.000Z",
      },
    });
    expect(remoteRepo.redeemRemoteToken).toHaveBeenCalledWith({
      handoffId,
      customerId,
      tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      customerUserId,
      evidenceHash: "e".repeat(64),
    });
    await customerApp.close();

    const invalid = await buildApp({
      logger: false,
      sessionResolver: async () => customer,
      handoffs: new HandoffService({ repository: remoteRepo }),
    }).inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/remote-complete`,
      payload: { token: "too-short" },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("requires authentication and restricts expiry to Owner/Admin", async () => {
    const anonymous = createApp(null);
    const unauth = await anonymous.app.inject({
      method: "GET",
      url: `/v1/handoffs/${handoffId}`,
    });
    expect(unauth.statusCode).toBe(401);
    await anonymous.app.close();

    const operator = createApp({ ...owner, role: "operator" });
    const deniedExpire = await operator.app.inject({
      method: "POST",
      url: "/v1/handoffs/expire-due",
      payload: {},
    });
    expect(deniedExpire.statusCode).toBe(403);
    await operator.app.close();

    const ownerApp = createApp(owner);
    const expired = await ownerApp.app.inject({
      method: "POST",
      url: "/v1/handoffs/expire-due",
      payload: { now: "2026-12-18T13:00:00.000Z" },
    });
    expect(expired.statusCode).toBe(200);
    expect(expired.json()).toEqual({ expired: 2 });
    expect(ownerApp.repository.expireDue).toHaveBeenCalledWith("2026-12-18T13:00:00.000Z");
    await ownerApp.app.close();
  });
});

describe("SupabaseHandoffRepository", () => {
  it("uses the trusted completion RPC and maps SQL errors safely", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      expect(url).not.toContain("service-role");
      if (url.includes("/rest/v1/rpc/human_handoff_complete")) {
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({
            id: handoffId,
            tenant_id: tenantId,
            customer_id: customerId,
            application_id: applicationId,
            job_id: jobId,
            handoff_type: "captcha",
            mode: "assisted_kiosk",
            status: "completed",
            reason: "CAPTCHA",
            instructions: null,
            expires_at: "2026-12-18T12:00:00.000Z",
            completed_at: "2026-12-18T11:00:00.000Z",
            completed_by_type: "staff",
            completed_by_member_id: memberId,
            completed_by_customer_user_id: null,
            evidence_hash: null,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ message: "human_handoff_expired" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    });
    const repository = new SupabaseHandoffRepository({
      url: "https://project.supabase.test",
      serviceRoleKey: "synthetic-service-role-key-123456",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const completed = await repository.complete({
      handoffId,
      completionType: "staff",
      actorMemberId: memberId,
      customerUserId: null,
      evidenceHash: null,
    });
    expect(completed).toMatchObject({
      handoffId,
      status: "completed",
      completedByType: "staff",
      completedByMemberId: memberId,
    });

    await expect(repository.cancel(handoffId)).rejects.toMatchObject({
      code: "conflict",
    });
  });
});
