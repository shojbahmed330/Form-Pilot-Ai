import { describe, expect, it, vi } from "vitest";
import {
  createEmailTransport,
  type EmailTransport,
  EmailTransportError,
  parseEmailTransportEnv,
} from "./email-transport.js";
import { EmailWorkflowService, parseEmailWorkflowConfig } from "./email-workflows.js";

const supabaseUrl = "https://project.supabase.test";
const serviceRoleKey = "synthetic-service-role-key-123456";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFakeSupabase() {
  const outbox: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  const tokens = new Map<string, Record<string, unknown>>();
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body =
      typeof init.body === "string" && init.body.length > 0
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    if (url.pathname === "/rest/v1/email_delivery_outbox" && method === "POST") {
      const row = { id: `outbox-${outbox.length + 1}`, ...body };
      outbox.push(row);
      return jsonResponse([{ id: row.id }], 201);
    }
    if (url.pathname === "/rest/v1/email_delivery_outbox" && method === "PATCH") {
      const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
      const row = outbox.find((item) => item.id === id);
      if (row !== undefined) Object.assign(row, body);
      return new Response("", { status: 200 });
    }
    if (url.pathname === "/rest/v1/email_delivery_events" && method === "POST") {
      events.push(body);
      return new Response("", { status: 201 });
    }
    if (url.pathname === "/rest/v1/rpc/manual_action_token_register" && method === "POST") {
      const id = `token-${tokens.size + 1}`;
      tokens.set(String(body.p_token_hash), {
        id,
        purpose: body.p_purpose,
        organization_id: body.p_organization_id,
        status: "active",
        expires_at: body.p_expires_at,
        max_uses: body.p_max_uses,
        use_count: 0,
      });
      return jsonResponse({ id, purpose: body.p_purpose, expires_at: body.p_expires_at });
    }
    if (url.pathname === "/rest/v1/rpc/manual_action_token_consume" && method === "POST") {
      const row = tokens.get(String(body.p_token_hash));
      if (row === undefined || row.purpose !== body.p_purpose || row.status !== "active") {
        return jsonResponse({ message: "manual_token_invalid_or_expired" }, 400);
      }
      row.use_count = Number(row.use_count) + 1;
      row.status = "consumed";
      return jsonResponse({
        valid: true,
        id: row.id,
        purpose: row.purpose,
        organization_id: row.organization_id,
        expires_at: row.expires_at,
        use_count: row.use_count,
        status: row.status,
      });
    }
    if (url.pathname === "/rest/v1/rpc/manual_action_token_revoke" && method === "POST") {
      const row = tokens.get(String(body.p_token_hash));
      if (row === undefined || row.status !== "active") {
        return jsonResponse({ message: "manual_token_not_revocable" }, 400);
      }
      row.status = "revoked";
      return jsonResponse({ id: row.id, status: "revoked" });
    }
    return jsonResponse({ message: `unhandled ${method} ${url.pathname}` }, 404);
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, outbox, events, tokens };
}

function service(
  fake: ReturnType<typeof createFakeSupabase>,
  options: {
    transport?: EmailTransport;
    domainVerified?: boolean;
    liveDeliveryEnabled?: boolean;
    now?: () => Date;
    sleep?: (ms: number) => Promise<void>;
  } = {},
) {
  return new EmailWorkflowService({
    supabase: { url: supabaseUrl, serviceRoleKey, fetchImpl: fake.fetchImpl },
    ...(options.transport === undefined ? {} : { transport: options.transport }),
    config: {
      appBaseUrl: "https://app.formpilot.test",
      domainVerified: options.domainVerified ?? false,
      liveDeliveryEnabled: options.liveDeliveryEnabled ?? false,
      manualTokenTtlSeconds: 900,
    },
    now: options.now ?? (() => new Date("2026-12-20T10:00:00.000Z")),
    sleep: options.sleep ?? (async () => undefined),
  });
}

function liveTransport(send: EmailTransport["send"]): EmailTransport {
  return {
    config: {
      provider: "resend",
      enabled: true,
      baseUrl: "https://api.resend.test",
      apiKey: "synthetic-resend-key",
      from: "FormPilot <noreply@formpilot.test>",
      timeoutMs: 5000,
    },
    send,
  };
}

describe("email workflows (Resend backend-only, manual token fallback)", () => {
  it("uses single-use expiring manual tokens in development and never stores raw tokens/email", async () => {
    const fake = createFakeSupabase();
    const workflows = service(fake);

    const delivered = await workflows.deliver({
      purpose: "staff_invitation",
      recipientEmail: "Owner@Example.test",
      recipientName: "Business Owner",
      organizationId: "11111111-1111-4111-8111-111111111111",
      data: { organization_name: "Example Business", inviter_name: "Admin", role: "operator" },
      actionPath: "/accept-invitation",
    });

    expect(delivered.status).toBe("manual_required");
    expect(delivered.manualDelivery?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(delivered.manualDelivery?.actionUrl).toContain(
      `https://app.formpilot.test/accept-invitation?token=`,
    );
    expect(delivered.manualDelivery?.expiresAt).toBe("2026-12-20T10:15:00.000Z");
    expect(fake.outbox).toHaveLength(1);
    expect(fake.outbox[0]).toMatchObject({
      purpose: "staff_invitation",
      status: "manual_required",
      manual_token_required: true,
    });
    const serialized = JSON.stringify({ outbox: fake.outbox, events: fake.events });
    expect(serialized).not.toContain(delivered.manualDelivery!.token!);
    expect(serialized).not.toContain("Owner@Example.test");
    expect(fake.events).toEqual([expect.objectContaining({ event: "manual_required" })]);

    const token = delivered.manualDelivery!.token!;
    const consumed = await workflows.consumeManualActionToken({
      token,
      purpose: "staff_invitation",
    });
    expect(consumed).toMatchObject({ valid: true, purpose: "staff_invitation", useCount: 1 });
    await expect(
      workflows.consumeManualActionToken({ token, purpose: "staff_invitation" }),
    ).rejects.toThrow(/invalid or expired/i);
  });

  it("blocks live Resend delivery until the sender domain is verified and falls back to manual tokens", async () => {
    const fake = createFakeSupabase();
    const send = vi.fn(async () => ({ provider: "resend" as const, providerMessageId: "x" }));
    const workflows = service(fake, {
      transport: liveTransport(send),
      domainVerified: false,
      liveDeliveryEnabled: false,
    });

    const delivered = await workflows.deliver({
      purpose: "password_reset",
      recipientEmail: "customer@example.test",
      actionPath: "/reset-password",
    });

    expect(delivered.status).toBe("blocked_domain_unverified");
    expect(delivered.manualDelivery?.token).toBeDefined();
    expect(send).not.toHaveBeenCalled();
    expect(fake.outbox[0]).toMatchObject({ status: "blocked_domain_unverified" });
  });

  it("sends through Resend when domain-verified, retrying safe transient failures", async () => {
    const fake = createFakeSupabase();
    const calls: Array<{ to: string; subject: string; text: string; html?: string }> = [];
    let attempts = 0;
    const transport = liveTransport(async (message) => {
      calls.push(message);
      attempts += 1;
      if (attempts === 1) {
        throw new EmailTransportError("email_provider_failed", "synthetic failure", {
          retryable: true,
        });
      }
      return { provider: "resend", providerMessageId: "email-123" };
    });
    const workflows = service(fake, {
      transport,
      domainVerified: true,
      liveDeliveryEnabled: true,
    });

    const delivered = await workflows.deliver({
      purpose: "application_status",
      recipientEmail: "customer@example.test",
      data: {
        application_title: "CSE Application",
        status: "ready_for_submission",
        status_summary: "Documents are ready for review.",
      },
    });

    expect(delivered).toEqual({
      deliveryId: "outbox-1",
      purpose: "application_status",
      status: "sent",
      providerMessageId: "email-123",
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({
      to: "customer@example.test",
      subject: "Application update: CSE Application",
    });
    expect(calls[1]!.html).toContain("<!doctype html>");
    expect(calls[1]!.html).toContain("APPLICATION UPDATE");
    expect(calls[1]!.html).toContain("CSE Application");
    expect(calls[1]!.html).toContain("ready for submission");
    expect(fake.outbox[0]).toMatchObject({
      status: "sent",
      attempt_count: 2,
      provider: "resend",
      provider_message_id: "email-123",
    });
    expect(fake.events.map((event) => event.event)).toEqual(["sent"]);
  });

  it("records failed delivery safely without throwing provider details", async () => {
    const fake = createFakeSupabase();
    const transport = liveTransport(async () => {
      throw new EmailTransportError("email_provider_failed", "synthetic provider failure", {
        retryable: true,
      });
    });
    const workflows = service(fake, {
      transport,
      domainVerified: true,
      liveDeliveryEnabled: true,
    });

    const delivered = await workflows.deliver({
      purpose: "security_alert",
      recipientEmail: "owner@example.test",
      data: { event_title: "New sign-in", event_summary: "A new device signed in." },
    });

    expect(delivered).toEqual({
      deliveryId: "outbox-1",
      purpose: "security_alert",
      status: "failed",
      errorCode: "email_provider_failed",
    });
    expect(fake.outbox[0]).toMatchObject({
      status: "failed",
      attempt_count: 3,
      last_error_code: "email_provider_failed",
    });
    expect(fake.events).toEqual([
      expect.objectContaining({
        event: "failed",
        metadata: { error_code: "email_provider_failed", attempts: 3 },
      }),
    ]);
  });

  it("validates recipients/config and keeps live delivery disabled by default", () => {
    const config = parseEmailWorkflowConfig({
      APP_PUBLIC_URL: "https://app.formpilot.test",
      EMAIL_MANUAL_TOKEN_TTL_SECONDS: "600",
    });
    expect(config).toEqual({
      appBaseUrl: "https://app.formpilot.test",
      domainVerified: false,
      liveDeliveryEnabled: false,
      manualTokenTtlSeconds: 600,
    });
    expect(() => parseEmailWorkflowConfig({ APP_PUBLIC_URL: "http://app.formpilot.test" })).toThrow(
      /HTTPS/,
    );

    const transport = createEmailTransport(
      {
        provider: "resend",
        enabled: true,
        baseUrl: "https://api.resend.test",
        apiKey: "synthetic-key",
        from: "noreply@formpilot.test",
        timeoutMs: 5000,
      },
      { fetchImpl: vi.fn() as unknown as typeof fetch },
    );
    const workflows = service(createFakeSupabase(), {
      transport,
      domainVerified: false,
      liveDeliveryEnabled: false,
    });
    expect(workflows.liveDeliveryEnabled).toBe(false);
    expect(parseEmailTransportEnv({ EMAIL_PROVIDER: "disabled" })).toBeUndefined();
  });

  it("sends approval OTP codes by email without storing the code in outbox rows", async () => {
    const fake = createFakeSupabase();
    const sent: Array<{ to: string; subject: string; text: string; html?: string }> = [];
    const workflows = service(fake, {
      transport: liveTransport(async (message) => {
        sent.push(message);
        return { provider: "resend", providerMessageId: "email-otp-1" };
      }),
      domainVerified: true,
      liveDeliveryEnabled: true,
    });

    const delivered = await workflows.deliver({
      purpose: "approval_otp",
      recipientEmail: "customer@example.test",
      recipientName: "Customer Person",
      organizationId: "11111111-1111-4111-8111-111111111111",
      data: {
        code: "123456",
        application_title: "University application",
        expires_minutes: "10",
      },
    });

    expect(delivered).toMatchObject({
      purpose: "approval_otp",
      status: "sent",
      providerMessageId: "email-otp-1",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "customer@example.test",
      subject: "Your FormPilot approval code",
    });
    expect(sent[0]!.text).toContain("123456");
    expect(sent[0]!.text).toContain("University application");
    expect(sent[0]!.html).toContain("123456");
    expect(sent[0]!.html).toContain("University application");
    expect(sent[0]!.html).toContain("APPROVAL CODE");
    expect(JSON.stringify(fake.outbox)).not.toContain("123456");
    expect(JSON.stringify(fake.outbox)).not.toContain("customer@example.test");
    expect(fake.outbox[0]).toMatchObject({
      purpose: "approval_otp",
      status: "sent",
      manual_token_required: false,
    });
  });
});
