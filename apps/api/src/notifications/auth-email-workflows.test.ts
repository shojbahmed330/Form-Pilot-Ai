import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { AuthEmailWorkflowService } from "./auth-email-workflows.js";
import { type EmailTransport, EmailTransportError } from "./email-transport.js";
import { EmailWorkflowService } from "./email-workflows.js";

const supabaseUrl = "https://project.supabase.test";
const serviceRoleKey = "synthetic-service-role-key-123456";
const appBaseUrl = "https://app.formpilot.test";
const tenantId = "11111111-1111-4111-8111-111111111111";
const memberId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const authUserId = "44444444-4444-4444-8444-444444444444";
const invitationId = "55555555-5555-4555-8555-555555555555";
const inviteToken = "a".repeat(64);
const inviteTokenHash = createHash("sha256").update(inviteToken).digest("hex");

const owner: StaffPrincipal = {
  type: "staff",
  userId: authUserId,
  memberId,
  tenantId,
  role: "owner",
};
const admin: StaffPrincipal = { ...owner, role: "admin" };
const customer: Principal = { type: "customer", userId: authUserId, tenantId, customerId };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFakeBackend(options: { generateStatus?: number; existingUser?: boolean } = {}) {
  const calls: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body =
      typeof init.body === "string" && init.body.length > 0
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    calls.push({ method, url, body });
    if (url.includes("/auth/v1/admin/generate_link")) {
      if (options.generateStatus !== undefined && options.generateStatus >= 400) {
        return jsonResponse({ msg: "rejected" }, options.generateStatus);
      }
      const type = String(body.type);
      return jsonResponse({
        id: authUserId,
        email: body.email,
        action_link: `https://project.supabase.test/auth/v1/verify?type=${type}&token=hashed-token&redirect_to=${encodeURIComponent(String(body.redirect_to ?? ""))}`,
        verification_type: type,
      });
    }
    if (url.includes("/auth/v1/admin/users/")) {
      return jsonResponse({ id: authUserId });
    }
    if (url.includes("/rest/v1/organizations?")) {
      return jsonResponse([{ name: "Example Business" }]);
    }
    if (url.includes("/rest/v1/organization_members?")) {
      return jsonResponse([{ display_name: "Owner Person" }]);
    }
    if (url.includes("/rest/v1/organization_invitations?")) {
      return jsonResponse([
        {
          id: invitationId,
          token_hash: inviteTokenHash,
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          status: "pending",
        },
      ]);
    }
    if (url.includes("/rest/v1/email_delivery_outbox") && method === "POST") {
      return jsonResponse([{ id: "outbox-1" }], 201);
    }
    if (url.includes("/rest/v1/email_delivery_outbox") && method === "PATCH") {
      return new Response("", { status: 200 });
    }
    if (url.includes("/rest/v1/email_delivery_events")) {
      return new Response("", { status: 201 });
    }
    if (url.includes("/rest/v1/rpc/service_customer_invitation_recipient")) {
      if (body.p_email === "unlinked@example.test") {
        return jsonResponse({ message: "customer_not_linked" }, 400);
      }
      return jsonResponse({
        customer_id: customerId,
        auth_user_id: authUserId,
        display_name: "Customer Person",
        organization_name: "Example Business",
        inviter_name: "Owner Person",
        email: body.p_email,
      });
    }
    if (url.includes("/rest/v1/organization_audit_events") && method === "POST") {
      return new Response("", { status: 201 });
    }
    return jsonResponse({ message: "unhandled" }, 404);
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

function liveTransport(send: EmailTransport["send"]): EmailTransport {
  return {
    config: {
      provider: "resend",
      enabled: true,
      baseUrl: "https://api.resend.test",
      apiKey: "synthetic-resend-key",
      from: "FormPilot <noreply@mail.formpilot.test>",
      timeoutMs: 5000,
    },
    send,
  };
}

function baseEmailWorkflows(
  fake: ReturnType<typeof createFakeBackend>,
  options: {
    live?: boolean;
    send?: EmailTransport["send"];
  } = {},
): EmailWorkflowService {
  const transport =
    options.live === true
      ? liveTransport(
          options.send ?? (async () => ({ provider: "resend", providerMessageId: "email-123" })),
        )
      : undefined;
  return new EmailWorkflowService({
    supabase: { url: supabaseUrl, serviceRoleKey, fetchImpl: fake.fetchImpl },
    ...(transport === undefined ? {} : { transport }),
    config: {
      appBaseUrl,
      domainVerified: options.live === true,
      liveDeliveryEnabled: options.live === true,
      manualTokenTtlSeconds: 900,
    },
    now: () => new Date("2026-12-20T10:00:00.000Z"),
    sleep: async () => undefined,
  });
}

function authService(
  fake: ReturnType<typeof createFakeBackend>,
  emailWorkflows: EmailWorkflowService,
): AuthEmailWorkflowService {
  return new AuthEmailWorkflowService({
    supabase: { url: supabaseUrl, serviceRoleKey, fetchImpl: fake.fetchImpl },
    emailWorkflows,
    appBaseUrl,
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
}

describe("auth email workflows integration", () => {
  it("registers a customer through Supabase admin link generation and sends verification via EmailWorkflowService", async () => {
    const fake = createFakeBackend();
    const sent: Array<{ to: string; subject: string; text: string; html?: string }> = [];
    const emailWorkflows = baseEmailWorkflows(fake, {
      live: true,
      send: async (message) => {
        sent.push(message);
        return { provider: "resend", providerMessageId: "email-verify-1" };
      },
    });
    const service = authService(fake, emailWorkflows);

    const result = await service.registerCustomer({
      email: "Customer@Example.test",
      password: "Synthetic-Password-123",
      fullName: "Synthetic Customer",
    });

    expect(result).toMatchObject({ status: "sent" });
    const linkCall = fake.calls.find((call) => call.url.includes("/auth/v1/admin/generate_link"));
    expect(linkCall?.body).toMatchObject({
      type: "signup",
      email: "customer@example.test",
      password: "Synthetic-Password-123",
      data: { account_type: "customer", full_name: "Synthetic Customer" },
      redirect_to: "https://app.formpilot.test/portal/login",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "customer@example.test",
      subject: "Verify your FormPilot email address",
    });
    expect(sent[0]!.text).toContain("type=signup&token=hashed-token");
    expect(sent[0]!.html).toContain("<!doctype html>");
    expect(sent[0]!.html).toContain("VERIFY EMAIL");
    expect(sent[0]!.html).toContain("Verify email address");
    expect(JSON.stringify(result)).not.toContain("hashed-token");
  });

  it("deletes the unconfirmed auth user when verification email delivery fails", async () => {
    const fake = createFakeBackend();
    const emailWorkflows = baseEmailWorkflows(fake, {
      live: true,
      send: async () => {
        throw new EmailTransportError("email_provider_failed", "provider down", {
          retryable: true,
        });
      },
    });
    const service = authService(fake, emailWorkflows);

    await expect(
      service.registerCustomer({
        email: "customer@example.test",
        password: "Synthetic-Password-123",
        fullName: "Synthetic Customer",
      }),
    ).rejects.toMatchObject({ code: "dependency_unavailable" });
    expect(
      fake.calls.some(
        (call) =>
          call.method === "DELETE" && call.url.includes(`/auth/v1/admin/users/${authUserId}`),
      ),
    ).toBe(true);
  });

  it("sends password reset without leaking the recovery link to the requester", async () => {
    const fake = createFakeBackend();
    const sent: string[] = [];
    const emailWorkflows = baseEmailWorkflows(fake, {
      live: true,
      send: async (message) => {
        sent.push(message.text);
        return { provider: "resend", providerMessageId: "email-reset-1" };
      },
    });
    const service = authService(fake, emailWorkflows);

    const result = await service.sendPasswordReset({ email: "customer@example.test" });
    expect(result).toEqual({ accepted: true, delivery: "sent" });
    expect(JSON.stringify(result)).not.toContain("hashed-token");
    expect(sent[0]).toContain("type=recovery&token=hashed-token");
    expect(sent[0]).toContain(
      "redirect_to=https%3A%2F%2Fapp.formpilot.test%2Fportal%2Freset-password",
    );

    const fakeUnknown = createFakeBackend({ generateStatus: 404 });
    const unknownService = authService(
      fakeUnknown,
      baseEmailWorkflows(fakeUnknown, { live: true }),
    );
    await expect(
      unknownService.sendPasswordReset({ email: "missing@example.test" }),
    ).resolves.toEqual({ accepted: true, delivery: "ignored" });
  });

  it("keeps live-disabled auth flows fail-closed and uses manual invitation fallback for authenticated staff", async () => {
    const fake = createFakeBackend();
    const emailWorkflows = baseEmailWorkflows(fake, { live: false });
    const service = authService(fake, emailWorkflows);

    await expect(
      service.registerCustomer({
        email: "customer@example.test",
        password: "Synthetic-Password-123",
        fullName: "Synthetic Customer",
      }),
    ).rejects.toMatchObject({ code: "dependency_unavailable" });
    await expect(service.sendPasswordReset({ email: "customer@example.test" })).resolves.toEqual({
      accepted: true,
      delivery: "disabled",
    });
    expect(fake.calls.some((call) => call.url.includes("/auth/v1/admin/generate_link"))).toBe(
      false,
    );

    const invitation = await service.sendStaffInvitationEmail(owner, {
      email: "invitee@example.test",
      role: "operator",
      token: inviteToken,
    });
    expect(invitation.status).toBe("manual_required");
    expect(invitation.manualDelivery?.token).toBeUndefined();
    expect(invitation.manualDelivery?.actionUrl).toContain(
      `https://app.formpilot.test/portal/accept-invite?token=${inviteToken}`,
    );
    expect(invitation.manualDelivery?.text).toContain("Example Business");
    expect(invitation.manualDelivery?.text).toContain("Owner Person");

    await expect(
      service.sendStaffInvitationEmail(owner, {
        email: "invitee@example.test",
        role: "operator",
        token: "b".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      service.sendStaffInvitationEmail(admin, {
        email: "invitee@example.test",
        role: "owner",
        token: inviteToken,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("emails a linked customer a magic access invitation and fails closed when unlinked or disabled", async () => {
    const fake = createFakeBackend();
    const sent: Array<{ to: string; subject: string; text: string; html?: string }> = [];
    const emailWorkflows = baseEmailWorkflows(fake, {
      live: true,
      send: async (message) => {
        sent.push(message);
        return { provider: "resend", providerMessageId: "customer-invite-email-1" };
      },
    });
    const service = authService(fake, emailWorkflows);

    const result = await service.sendCustomerInvitationEmail(owner, {
      email: "linked@example.test",
    });
    expect(result).toEqual({ status: "sent", providerMessageId: "customer-invite-email-1" });
    expect(JSON.stringify(result)).not.toContain("action_link");

    const linkCall = fake.calls.find((call) => call.url.includes("/auth/v1/admin/generate_link"));
    expect(linkCall?.body).toMatchObject({
      type: "magiclink",
      email: "linked@example.test",
      redirect_to: "https://app.formpilot.test/portal/access",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "linked@example.test",
      subject: "Your FormPilot customer portal invitation",
    });
    expect(sent[0]!.text).toContain("Example Business");
    expect(sent[0]!.text).toContain("Owner Person");
    expect(sent[0]!.text).toContain("type=magiclink");
    expect(sent[0]!.html).toContain("<!doctype html>");
    expect(sent[0]!.html).toContain("PORTAL INVITE");
    expect(sent[0]!.html).toContain("Open customer portal");
    expect(
      fake.calls.some(
        (call) =>
          call.url.includes("/rest/v1/organization_audit_events") &&
          call.method === "POST" &&
          call.body.action === "customer.invitation_emailed" &&
          call.body.target_id === customerId,
      ),
    ).toBe(true);

    await expect(
      service.sendCustomerInvitationEmail(owner, { email: "unlinked@example.test" }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      service.sendCustomerInvitationEmail(customer, { email: "linked@example.test" }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const disabledFake = createFakeBackend();
    const disabled = authService(disabledFake, baseEmailWorkflows(disabledFake, { live: false }));
    await expect(
      disabled.sendCustomerInvitationEmail(owner, { email: "linked@example.test" }),
    ).rejects.toMatchObject({ code: "dependency_unavailable" });
    expect(
      disabledFake.calls.some((call) => call.url.includes("/auth/v1/admin/generate_link")),
    ).toBe(false);
  });

  it("exposes status/auth email routes with generic password-reset responses", async () => {
    const fake = createFakeBackend();
    const emailWorkflows = baseEmailWorkflows(fake, { live: true });
    const authEmails = authService(fake, emailWorkflows);
    let principal: Principal | null = owner;
    const app = buildApp({
      logger: false,
      sessionResolver: async () => principal,
      emailAuth: authEmails,
    });

    const status = await app.inject({ method: "GET", url: "/v1/notifications/email/status" });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({
      liveDeliveryEnabled: true,
      domainVerified: true,
      provider: "resend",
      fromDomain: "mail.formpilot.test",
    });

    const registered = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        email: "customer@example.test",
        password: "Synthetic-Password-123",
        fullName: "Synthetic Customer",
      },
    });
    expect(registered.statusCode).toBe(201);
    expect(registered.json()).toMatchObject({ ok: true, status: "sent" });
    expect(registered.body).not.toContain("hashed-token");

    const reset = await app.inject({
      method: "POST",
      url: "/v1/auth/password-reset",
      payload: { email: "missing@example.test" },
    });
    expect(reset.statusCode).toBe(200);
    expect(reset.json()).toMatchObject({ ok: true });
    expect(reset.body).not.toContain("token");

    const invitation = await app.inject({
      method: "POST",
      url: "/v1/staff/invitations/email",
      payload: { email: "invitee@example.test", role: "operator", token: inviteToken },
    });
    expect(invitation.statusCode).toBe(201);
    expect(invitation.json()).toMatchObject({ ok: true, status: "sent" });

    const customerInvitation = await app.inject({
      method: "POST",
      url: "/v1/customers/invitations/email",
      payload: { email: "linked@example.test" },
    });
    expect(customerInvitation.statusCode).toBe(201);
    expect(customerInvitation.json()).toMatchObject({ ok: true, status: "sent" });
    expect(customerInvitation.body).not.toContain("hashed-token");

    principal = customer;
    const customerInvitationDenied = await app.inject({
      method: "POST",
      url: "/v1/customers/invitations/email",
      payload: { email: "linked@example.test" },
    });
    expect(customerInvitationDenied.statusCode).toBe(403);
    const denied = await app.inject({
      method: "POST",
      url: "/v1/staff/invitations/email",
      payload: { email: "invitee@example.test", role: "operator", token: inviteToken },
    });
    expect(denied.statusCode).toBe(403);

    await app.close();
  });
});
