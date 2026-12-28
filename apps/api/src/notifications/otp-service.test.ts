import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import type { EmailWorkflowService } from "./email-workflows.js";
import { ApplicationApprovalOtpService } from "./otp-service.js";
import type { SmsWorkflowService } from "./sms-workflows.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const memberId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const authUserId = "44444444-4444-4444-8444-444444444444";
const applicationId = "55555555-5555-4555-8555-555555555555";
const snapshotId = "66666666-6666-4666-8666-666666666666";
const approvalId = "77777777-7777-4777-8777-777777777777";
const challengeId = "88888888-8888-4888-8888-888888888888";

const owner: StaffPrincipal = {
  type: "staff",
  userId: authUserId,
  memberId,
  tenantId,
  role: "owner",
};
const customer: Principal = { type: "customer", userId: authUserId, tenantId, customerId };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type FakeSupabaseOptions = {
  registerError?: string;
  verifyError?: string;
  email?: string | null;
  phone?: string | null;
};

function createFakeSupabase(options: FakeSupabaseOptions = {}) {
  const rpcCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
  let registeredHash: string | null = null;
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body =
      typeof init.body === "string" && init.body.length > 0
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    if (url.pathname === "/rest/v1/applications") {
      return jsonResponse([
        {
          id: applicationId,
          customer_id: customerId,
          tenant_id: tenantId,
          title: "University application",
          status: "awaiting_customer_approval",
        },
      ]);
    }
    if (url.pathname === "/rest/v1/customer_assignments") {
      return jsonResponse([{ id: "assignment-1" }]);
    }
    if (url.pathname === "/rest/v1/customer_auth_identities") {
      return jsonResponse([{ auth_user_id: authUserId }]);
    }
    if (url.pathname === `/auth/v1/admin/users/${authUserId}`) {
      return jsonResponse({
        id: authUserId,
        email: options.email === undefined ? "test.customer@example.test" : options.email,
        phone: options.phone === undefined ? "" : options.phone,
        user_metadata: { full_name: "Test Customer" },
      });
    }
    if (url.pathname === "/rest/v1/customer_profile_versions") {
      return jsonResponse([{ id: "profile-version-1" }]);
    }
    if (url.pathname === "/rest/v1/customer_profile_fields") {
      return jsonResponse([
        {
          field_name: "phone",
          field_value: options.phone === undefined ? "+8801700000000" : options.phone,
          status: "verified",
        },
        { field_name: "full_name", field_value: "Test Customer Profile", status: "verified" },
      ]);
    }
    if (url.pathname === "/rest/v1/rpc/application_approval_otp_register" && method === "POST") {
      rpcCalls.push({ path: "register", body });
      if (options.registerError !== undefined) {
        return jsonResponse({ message: options.registerError }, 400);
      }
      registeredHash = String(body.p_code_hash);
      return jsonResponse({
        challenge_id: body.p_challenge_id,
        application_id: applicationId,
        snapshot_id: snapshotId,
        expires_at: body.p_expires_at,
      });
    }
    if (url.pathname === "/rest/v1/rpc/application_approval_otp_record_delivery") {
      rpcCalls.push({ path: "record_delivery", body });
      return jsonResponse({ challenge_id: challengeId, status: "active" });
    }
    if (url.pathname === "/rest/v1/rpc/application_approval_otp_cancel") {
      rpcCalls.push({ path: "cancel", body });
      return jsonResponse({ challenge_id: challengeId, status: "cancelled" });
    }
    if (url.pathname === "/rest/v1/rpc/application_approval_otp_verify" && method === "POST") {
      rpcCalls.push({ path: "verify", body });
      if (options.verifyError !== undefined) {
        return jsonResponse({ message: options.verifyError }, 400);
      }
      if (registeredHash === null || body.p_code_hash !== registeredHash) {
        return jsonResponse({ message: "otp_invalid" }, 400);
      }
      return jsonResponse({
        ok: true,
        approval_id: approvalId,
        application_id: applicationId,
        status: "approved",
        snapshot_id: snapshotId,
        approval_method: "customer_otp",
      });
    }
    return jsonResponse({ message: `unhandled ${method} ${url.pathname}` }, 404);
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, rpcCalls };
}

function stubEmail(live: boolean, deliverImpl?: EmailWorkflowService["deliver"]) {
  const deliver = vi.fn(
    deliverImpl ??
      (async (input) => ({
        deliveryId: "email-delivery-1",
        purpose: input.purpose,
        status: "sent" as const,
        providerMessageId: "email-provider-1",
      })),
  );
  return {
    service: { liveDeliveryEnabled: live, deliver } as unknown as EmailWorkflowService,
    deliver,
  };
}

function stubSms(live: boolean, deliverImpl?: SmsWorkflowService["deliver"]) {
  const deliver = vi.fn(
    deliverImpl ??
      (async (input) => ({
        deliveryId: "sms-delivery-1",
        purpose: input.purpose,
        status: "sent" as const,
        providerMessageId: "sms-provider-1",
      })),
  );
  return {
    service: { liveDeliveryEnabled: live, deliver } as unknown as SmsWorkflowService,
    deliver,
  };
}

function createService(
  fake: ReturnType<typeof createFakeSupabase>,
  options: {
    emailWorkflows?: EmailWorkflowService;
    smsWorkflows?: SmsWorkflowService;
    now?: () => Date;
  } = {},
): ApplicationApprovalOtpService {
  return new ApplicationApprovalOtpService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey: "s".repeat(40),
      fetchImpl: fake.fetchImpl,
    },
    ...(options.emailWorkflows === undefined ? {} : { emailWorkflows: options.emailWorkflows }),
    ...(options.smsWorkflows === undefined ? {} : { smsWorkflows: options.smsWorkflows }),
    codeSecret: "otp-test-secret-at-least-sixteen-chars",
    ttlSeconds: 600,
    maxAttempts: 5,
    now: options.now ?? (() => new Date("2026-12-29T10:00:00.000Z")),
    randomIntImpl: () => 123456,
    randomUuid: () => challengeId,
  });
}

describe("application approval OTP service", () => {
  it("sends an email code without returning or storing the raw code, then verifies it", async () => {
    const fake = createFakeSupabase();
    const email = stubEmail(true);
    const service = createService(fake, { emailWorkflows: email.service });

    const sent = await service.sendApplicationApprovalOtp(owner, { applicationId });
    expect(sent).toEqual({
      challengeId,
      applicationId,
      expiresAt: "2026-12-29T10:10:00.000Z",
      expiresInSeconds: 600,
      resendAfterSeconds: 45,
      channels: [{ channel: "email", maskedDestination: "t***@example.test", sent: true }],
    });
    expect(JSON.stringify(sent)).not.toContain("123456");
    expect(email.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "approval_otp",
        recipientEmail: "test.customer@example.test",
        recipientName: "Test Customer Profile",
        organizationId: tenantId,
        data: expect.objectContaining({
          code: "123456",
          application_title: "University application",
        }),
      }),
    );

    const register = fake.rpcCalls.find((call) => call.path === "register")!;
    expect(register.body.p_code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(register.body)).not.toContain("123456");
    expect(register.body.p_created_by_member_id).toBe(memberId);
    expect(register.body.p_max_attempts).toBe(5);

    const recordDelivery = fake.rpcCalls.find((call) => call.path === "record_delivery")!;
    expect(recordDelivery.body.p_channels).toEqual([
      { channel: "email", destination: "t***@example.test", sent: true },
    ]);

    const verified = await service.verifyApplicationApprovalOtp(owner, {
      applicationId,
      challengeId,
      code: "123456",
    });
    expect(verified).toEqual({
      approvalId,
      applicationId,
      status: "approved",
      snapshotId,
      approvalMethod: "customer_otp",
    });
    const verifyCall = fake.rpcCalls.find((call) => call.path === "verify")!;
    expect(verifyCall.body.p_code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(verifyCall.body)).not.toContain("123456");

    await expect(
      service.verifyApplicationApprovalOtp(owner, {
        applicationId,
        challengeId,
        code: "000000",
      }),
    ).rejects.toMatchObject({
      code: "validation_error",
      message: "The approval code is incorrect. Check the code and try again.",
    });
  });

  it("falls back to SMS when email delivery fails and supports explicit SMS delivery", async () => {
    const fake = createFakeSupabase();
    const email = stubEmail(true, async (input) => ({
      deliveryId: "email-delivery-failed",
      purpose: input.purpose,
      status: "failed" as const,
      errorCode: "email_provider_failed",
    }));
    const sms = stubSms(true);
    const service = createService(fake, {
      emailWorkflows: email.service,
      smsWorkflows: sms.service,
    });

    const sent = await service.sendApplicationApprovalOtp(owner, { applicationId });
    expect(sent.channels).toEqual([
      { channel: "email", maskedDestination: "t***@example.test", sent: false },
      { channel: "sms", maskedDestination: "+8801****000", sent: true },
    ]);
    expect(sms.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "approval_otp",
        recipientPhone: "+8801700000000",
        data: expect.objectContaining({ code: "123456" }),
      }),
    );
  });

  it("fails closed when requested delivery is not configured or customer contact is missing", async () => {
    const fake = createFakeSupabase();
    const email = stubEmail(false);
    const service = createService(fake, { emailWorkflows: email.service });

    await expect(
      service.sendApplicationApprovalOtp(owner, { applicationId }),
    ).rejects.toMatchObject({
      code: "dependency_unavailable",
    });
    await expect(
      service.sendApplicationApprovalOtp(owner, { applicationId, channel: "sms" }),
    ).rejects.toMatchObject({
      code: "dependency_unavailable",
      message: "SMS delivery is not configured.",
    });
    expect(email.deliver).not.toHaveBeenCalled();

    const fakeNoPhone = createFakeSupabase({ phone: "" });
    const sms = stubSms(true);
    const noPhoneService = createService(fakeNoPhone, { smsWorkflows: sms.service });
    await expect(
      noPhoneService.sendApplicationApprovalOtp(owner, { applicationId, channel: "sms" }),
    ).rejects.toMatchObject({
      code: "dependency_unavailable",
      message: "The customer has no valid mobile number on file.",
    });
  });

  it("maps RPC cooldown, expiry, lockout and snapshot errors to safe API errors", async () => {
    const cooldownFake = createFakeSupabase({ registerError: "otp_resend_too_soon" });
    const cooldown = createService(cooldownFake, { emailWorkflows: stubEmail(true).service });
    await expect(
      cooldown.sendApplicationApprovalOtp(owner, { applicationId }),
    ).rejects.toMatchObject({
      code: "rate_limited",
      message: "Please wait a moment before sending another code.",
    });

    for (const [code, expected] of [
      ["otp_expired", "The approval code has expired. Send a new code."],
      ["otp_locked", "Too many incorrect attempts. Send a new approval code."],
      ["approval_snapshot_changed", "The application snapshot changed. Send a new approval code."],
    ] as const) {
      const fake = createFakeSupabase({ verifyError: code });
      const service = createService(fake, { emailWorkflows: stubEmail(true).service });
      await expect(
        service.verifyApplicationApprovalOtp(owner, {
          applicationId,
          challengeId,
          code: "123456",
        }),
      ).rejects.toMatchObject({ message: expected });
    }
  });

  it("rejects invalid verification input before calling Supabase", async () => {
    const fake = createFakeSupabase();
    const service = createService(fake, { emailWorkflows: stubEmail(true).service });
    await expect(
      service.verifyApplicationApprovalOtp(owner, {
        applicationId,
        challengeId,
        code: "12ab56",
      }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(fake.rpcCalls).toHaveLength(0);
  });
});

describe("approval OTP routes", () => {
  it("exposes status/send/verify routes with staff authorization", async () => {
    const fake = createFakeSupabase();
    const service = createService(fake, { emailWorkflows: stubEmail(true).service });
    let principal: Principal | null = owner;
    const app = buildApp({
      logger: false,
      sessionResolver: async () => principal,
      otpService: service,
    });

    const status = await app.inject({ method: "GET", url: "/v1/notifications/otp/status" });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual({
      otpAvailable: true,
      emailDeliveryEnabled: true,
      smsDeliveryEnabled: false,
    });

    const sent = await app.inject({
      method: "POST",
      url: `/v1/applications/${applicationId}/customer-approval-otp`,
      payload: { channel: "email" },
    });
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toMatchObject({ ok: true, challengeId });
    expect(sent.body).not.toContain("123456");

    const verified = await app.inject({
      method: "POST",
      url: `/v1/applications/${applicationId}/customer-approval-otp/verify`,
      payload: { challengeId, code: "123456" },
    });
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toMatchObject({ ok: true, approvalMethod: "customer_otp" });

    principal = customer;
    const denied = await app.inject({
      method: "POST",
      url: `/v1/applications/${applicationId}/customer-approval-otp`,
      payload: {},
    });
    expect(denied.statusCode).toBe(403);

    await app.close();
  });
});
