import { describe, expect, it, vi } from "vitest";
import {
  createSmsTransport,
  loadSmsTransport,
  maskPhoneNumber,
  normalizePhoneNumber,
  parseSmsTransportEnv,
  SmsTransportError,
} from "./sms-transport.js";
import { SmsWorkflowError, SmsWorkflowService, loadSmsWorkflowService } from "./sms-workflows.js";

const twilioEnv = {
  SMS_PROVIDER: "twilio",
  SMS_ACCOUNT_SID: `AC${"a".repeat(32)}`,
  SMS_AUTH_TOKEN: "twilio-auth-token-value",
  SMS_FROM: "+15005550006",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("SMS transport configuration and phone helpers", () => {
  it("parses twilio and http gateway configs and stays disabled by default", () => {
    expect(parseSmsTransportEnv({})).toBeUndefined();
    expect(parseSmsTransportEnv({ SMS_PROVIDER: "disabled" })).toBeUndefined();

    const twilio = parseSmsTransportEnv(twilioEnv);
    expect(twilio).toMatchObject({
      provider: "twilio",
      enabled: true,
      baseUrl: "https://api.twilio.com",
      from: "+15005550006",
    });

    const http = parseSmsTransportEnv({
      SMS_PROVIDER: "http",
      SMS_API_URL: "https://sms.gateway.test/send",
      SMS_API_KEY: "gateway-key",
      SMS_FROM: "FormPilot",
    });
    expect(http).toMatchObject({
      provider: "http",
      enabled: true,
      apiUrl: "https://sms.gateway.test/send",
      from: "FormPilot",
    });

    const smsBangladesh = parseSmsTransportEnv({
      SMS_PROVIDER: "smsbangladesh",
      SMS_BANGLADESH_USER: "formpilot-user",
      SMS_BANGLADESH_PASSWORD: "formpilot-password",
      SMS_FROM: "FormPilot",
    });
    expect(smsBangladesh).toMatchObject({
      provider: "smsbangladesh",
      enabled: true,
      apiUrl: "https://panel.smsbangladesh.com/api",
      user: "formpilot-user",
      from: "FormPilot",
    });

    // SMS Bangladesh works without an approved masking name: when SMS_FROM is
    // omitted the request is sent without `from` (default non-masking route).
    const smsBangladeshNoFrom = parseSmsTransportEnv({
      SMS_PROVIDER: "smsbangladesh",
      SMS_ENABLED: "true",
      SMS_BANGLADESH_USER: "formpilot-user",
      SMS_BANGLADESH_PASSWORD: "formpilot-password",
    });
    expect(smsBangladeshNoFrom).toMatchObject({
      provider: "smsbangladesh",
      enabled: true,
      apiUrl: "https://panel.smsbangladesh.com/api",
      user: "formpilot-user",
    });
    expect(smsBangladeshNoFrom !== undefined && "from" in smsBangladeshNoFrom).toBe(false);

    expect(() => parseSmsTransportEnv({ SMS_ENABLED: "true" })).toThrow(SmsTransportError);
    expect(() => parseSmsTransportEnv({ SMS_PROVIDER: "twilio", SMS_ENABLED: "true" })).toThrow(
      SmsTransportError,
    );
    // Twilio and the generic HTTP gateway still require SMS_FROM when enabled.
    expect(() =>
      parseSmsTransportEnv({
        SMS_PROVIDER: "http",
        SMS_ENABLED: "true",
        SMS_API_URL: "https://sms.gateway.test/send",
        SMS_API_KEY: "gateway-key",
      }),
    ).toThrow(SmsTransportError);
  });

  it("normalizes and masks phone numbers", () => {
    expect(normalizePhoneNumber("+880 1700-000000")).toBe("+8801700000000");
    expect(normalizePhoneNumber("01700000000")).toBe("+8801700000000");
    expect(normalizePhoneNumber("8801700000000")).toBe("+8801700000000");
    expect(normalizePhoneNumber("008801700000000")).toBe("+8801700000000");
    expect(() => normalizePhoneNumber("12345")).toThrow(SmsTransportError);
    expect(maskPhoneNumber("+8801700000000")).toBe("+8801****000");
  });

  it("sends through Twilio-compatible HTTP API with Basic auth and form body", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      requests.push({ url: String(input), init });
      return jsonResponse({ sid: "SM1234567890" });
    });
    const transport = loadSmsTransport(twilioEnv, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })!;

    const result = await transport.send({ to: "01700000000", text: "Your code is 123456" });

    expect(result).toEqual({ provider: "twilio", providerMessageId: "SM1234567890" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/AC${"a".repeat(32)}/Messages.json`,
    );
    expect(requests[0]!.init.headers).toMatchObject({
      authorization: `Basic ${Buffer.from(`AC${"a".repeat(32)}:twilio-auth-token-value`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    });
    const body = new URLSearchParams(String(requests[0]!.init.body));
    expect(body.get("To")).toBe("+8801700000000");
    expect(body.get("From")).toBe("+15005550006");
    expect(body.get("Body")).toBe("Your code is 123456");
  });

  it("sends through a generic HTTP gateway with bearer auth", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      expect(String(input)).toBe("https://sms.gateway.test/send");
      expect(init.headers).toMatchObject({ authorization: "Bearer gateway-key" });
      expect(JSON.parse(String(init.body))).toEqual({
        to: "+8801700000000",
        from: "FormPilot",
        text: "Your code is 123456",
      });
      return jsonResponse({ message_id: "gw-1" });
    });
    const transport = createSmsTransport(
      {
        provider: "http",
        enabled: true,
        apiUrl: "https://sms.gateway.test/send",
        apiKey: "gateway-key",
        from: "FormPilot",
        timeoutMs: 5000,
      },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );

    await expect(
      transport.send({ to: "+8801700000000", text: "Your code is 123456" }),
    ).resolves.toEqual({ provider: "http", providerMessageId: "gw-1" });
  });

  it("sends through SMS Bangladesh panel API with user/password/from/to/text form fields", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      requests.push({ url: String(input), init });
      return jsonResponse({ status: "SUCCESS", status_code: 200, message_id: "sb-msg-1" });
    });
    const transport = createSmsTransport(
      {
        provider: "smsbangladesh",
        enabled: true,
        apiUrl: "https://panel.smsbangladesh.com/api",
        user: "formpilot-user",
        password: "formpilot-password",
        from: "FormPilot",
        timeoutMs: 5000,
      },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );

    await expect(
      transport.send({ to: "01700000000", text: "Your code is 123456" }),
    ).resolves.toEqual({ provider: "smsbangladesh", providerMessageId: "sb-msg-1" });

    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe("https://panel.smsbangladesh.com/api");
    expect(requests[0]!.init.method).toBe("POST");
    expect(requests[0]!.init.headers).toMatchObject({
      "content-type": "application/x-www-form-urlencoded",
    });
    const body = new URLSearchParams(String(requests[0]!.init.body));
    expect(body.get("user")).toBe("formpilot-user");
    expect(body.get("password")).toBe("formpilot-password");
    expect(body.get("from")).toBe("FormPilot");
    expect(body.get("to")).toBe("8801700000000");
    expect(body.get("text")).toBe("Your code is 123456");
  });

  it("sends through SMS Bangladesh without from when no masking name is configured", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      requests.push({ url: String(input), init });
      return jsonResponse({ status: "SUCCESS", status_code: 200, message_id: "sb-msg-2" });
    });
    const env = {
      SMS_PROVIDER: "smsbangladesh",
      SMS_ENABLED: "true",
      SMS_BANGLADESH_USER: "formpilot-user",
      SMS_BANGLADESH_PASSWORD: "formpilot-password",
    };
    const transport = loadSmsTransport(env, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })!;
    expect(transport.config.enabled).toBe(true);

    const service = loadSmsWorkflowService(
      {
        SUPABASE_URL: "https://supabase.test",
        SUPABASE_SERVICE_ROLE_KEY: "s".repeat(40),
        ...env,
      },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(service?.liveDeliveryEnabled).toBe(true);

    await expect(
      transport.send({ to: "01700000000", text: "Your code is 123456" }),
    ).resolves.toEqual({ provider: "smsbangladesh", providerMessageId: "sb-msg-2" });

    expect(requests).toHaveLength(1);
    const body = new URLSearchParams(String(requests[0]!.init.body));
    expect(body.has("from")).toBe(false);
    expect(body.get("user")).toBe("formpilot-user");
    expect(body.get("password")).toBe("formpilot-password");
    expect(body.get("to")).toBe("8801700000000");
    expect(body.get("text")).toBe("Your code is 123456");
  });

  it("treats SMS Bangladesh failure payloads as provider failures", async () => {
    const create = (body: unknown) =>
      createSmsTransport(
        {
          provider: "smsbangladesh",
          enabled: true,
          apiUrl: "https://panel.smsbangladesh.com/api",
          user: "formpilot-user",
          password: "formpilot-password",
          from: "FormPilot",
          timeoutMs: 5000,
        },
        { fetchImpl: (async () => jsonResponse(body)) as unknown as typeof fetch },
      );

    await expect(
      create({ status: "FAILED", status_code: 401, message: "Invalid credentials" }).send({
        to: "01700000000",
        text: "Your code is 123456",
      }),
    ).rejects.toMatchObject({ code: "sms_provider_failed", retryable: false });

    await expect(
      create("ERROR: insufficient balance").send({
        to: "01700000000",
        text: "Your code is 123456",
      }),
    ).rejects.toMatchObject({ code: "sms_provider_failed", retryable: false });
  });

  it("logs provider HTTP status/body safely on failures without leaking secrets or OTPs", async () => {
    const outbox: Array<Record<string, unknown>> = [];
    const events: Array<Record<string, unknown>> = [];
    const logs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = [];
    const supabaseFetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? "GET";
      if (url.pathname === "/rest/v1/sms_delivery_outbox" && method === "POST") {
        const id = `sms-outbox-${outbox.length + 1}`;
        outbox.push({ id, ...(JSON.parse(String(init.body)) as Record<string, unknown>) });
        return jsonResponse([{ id }], 201);
      }
      if (url.pathname === "/rest/v1/sms_delivery_outbox" && method === "PATCH") {
        const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
        const row = outbox.find((entry) => entry.id === id);
        if (row !== undefined) {
          Object.assign(row, JSON.parse(String(init.body)) as Record<string, unknown>);
        }
        return new Response("", { status: 200 });
      }
      if (url.pathname === "/rest/v1/sms_delivery_events" && method === "POST") {
        events.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response("", { status: 201 });
      }
      return jsonResponse({ message: "unhandled" }, 404);
    };
    const transport = createSmsTransport(
      {
        provider: "smsbangladesh",
        enabled: true,
        apiUrl: "https://panel.smsbangladesh.com/api",
        user: "formpilot-user",
        password: "formpilot-secret-password",
        timeoutMs: 5000,
      },
      {
        fetchImpl: (async () =>
          new Response(
            `<html><body>504 Gateway Time-out for user=formpilot-user&password=formpilot-secret-password phone=8801712345678 text=FormPilot: 123456 code</body></html>`,
            { status: 504, headers: { "content-type": "text/html" } },
          )) as unknown as typeof fetch,
      },
    );
    const service = new SmsWorkflowService({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: "s".repeat(40),
        fetchImpl: supabaseFetch as unknown as typeof fetch,
      },
      config: { liveDeliveryEnabled: true },
      transport,
      sleep: async () => undefined,
      logger: {
        warn: (event, fields) => logs.push({ level: "warn", event, fields: fields ?? {} }),
        error: (event, fields) => logs.push({ level: "error", event, fields: fields ?? {} }),
      },
    });

    const failed = await service.deliver({
      purpose: "connect_otp",
      recipientPhone: "01712345678",
      data: { code: "123456", expires_minutes: "10" },
    });
    expect(failed).toMatchObject({ status: "failed", errorCode: "sms_provider_failed" });
    expect(outbox[0]).toMatchObject({ status: "failed", attempt_count: 3 });
    const providerLogs = logs.filter((entry) => entry.event === "sms.provider_error");
    expect(providerLogs).toHaveLength(3);
    expect(providerLogs[0]!.fields).toMatchObject({
      provider: "smsbangladesh",
      purpose: "connect_otp",
      attempt: 1,
      errorCode: "sms_provider_failed",
      httpStatus: 504,
      retryable: true,
    });
    expect(String(providerLogs[0]!.fields.providerSnippet)).toContain("504 Gateway Time-out");
    const failedEvent = events.find((entry) => entry.event === "failed");
    expect(failedEvent).toMatchObject({
      event: "failed",
      metadata: {
        error_code: "sms_provider_failed",
        attempts: 3,
        provider_status: 504,
        provider_body: expect.stringContaining("504 Gateway Time-out"),
      },
    });
    const logged = JSON.stringify({ logs, outbox, events });
    expect(logged).not.toContain("formpilot-secret-password");
    expect(logged).not.toContain("formpilot-user");
    expect(logged).not.toContain("123456");
    expect(logged).not.toContain("1712345678");
    expect(providerLogs[0]!.fields.providerSnippet).toContain("[redacted]");
  });

  it("marks rate-limit and server errors as retryable, and rejects disabled providers", async () => {
    const rateLimited = createSmsTransport(
      {
        provider: "http",
        enabled: true,
        apiUrl: "https://sms.gateway.test/send",
        apiKey: "gateway-key",
        from: "FormPilot",
        timeoutMs: 5000,
      },
      {
        fetchImpl: (async () => jsonResponse({ message: "busy" }, 429)) as unknown as typeof fetch,
      },
    );
    await expect(rateLimited.send({ to: "+8801700000000", text: "Busy" })).rejects.toMatchObject({
      code: "sms_provider_failed",
      retryable: true,
    });

    const disabled = createSmsTransport({
      provider: "http",
      enabled: false,
      apiUrl: "https://sms.gateway.test/send",
      apiKey: "gateway-key",
      from: "FormPilot",
      timeoutMs: 5000,
    });
    await expect(disabled.send({ to: "+8801700000000", text: "Off" })).rejects.toMatchObject({
      code: "sms_provider_disabled",
    });
  });
});

describe("SMS workflow outbox", () => {
  it("delivers approval OTP by SMS and stores only hash + last4", async () => {
    const outbox: Array<Record<string, unknown>> = [];
    const events: Array<Record<string, unknown>> = [];
    const sentMessages: Array<{ to: string; text: string }> = [];
    const supabaseFetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? "GET";
      const body =
        typeof init.body === "string" && init.body.length > 0
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : {};
      if (url.pathname === "/rest/v1/sms_delivery_outbox" && method === "POST") {
        const id = `sms-outbox-${outbox.length + 1}`;
        outbox.push({ id, ...body });
        return jsonResponse([{ id }], 201);
      }
      if (url.pathname === "/rest/v1/sms_delivery_outbox" && method === "PATCH") {
        const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
        const row = outbox.find((entry) => entry.id === id);
        if (row !== undefined) Object.assign(row, body);
        return new Response("", { status: 200 });
      }
      if (url.pathname === "/rest/v1/sms_delivery_events" && method === "POST") {
        events.push(body);
        return new Response("", { status: 201 });
      }
      return jsonResponse({ message: "unhandled" }, 404);
    };
    const transport = createSmsTransport(
      {
        provider: "http",
        enabled: true,
        apiUrl: "https://sms.gateway.test/send",
        apiKey: "gateway-key",
        from: "FormPilot",
        timeoutMs: 5000,
      },
      {
        fetchImpl: (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
          const payload = JSON.parse(String(init.body)) as {
            to: string;
            from: string;
            text: string;
          };
          expect(payload.from).toBe("FormPilot");
          sentMessages.push({ to: payload.to, text: payload.text });
          return jsonResponse({ id: "gw-message-1" });
        }) as unknown as typeof fetch,
      },
    );
    const service = new SmsWorkflowService({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: "s".repeat(40),
        fetchImpl: supabaseFetch as unknown as typeof fetch,
      },
      config: { liveDeliveryEnabled: true, from: "FormPilot" },
      transport,
    });

    const result = await service.deliver({
      purpose: "approval_otp",
      recipientPhone: "01700000000",
      organizationId: "11111111-1111-4111-8111-111111111111",
      data: { code: "123456", application_title: "Test Application", expires_minutes: "10" },
    });

    expect(result).toMatchObject({
      purpose: "approval_otp",
      status: "sent",
      providerMessageId: "gw-message-1",
    });
    expect(sentMessages).toEqual([
      {
        to: "+8801700000000",
        text: "FormPilot: 123456 is your approval code for Test Application. It expires in 10 minutes. Do not share this code.",
      },
    ]);
    expect(outbox[0]).toMatchObject({
      status: "sent",
      recipient_last4: "0000",
      attempt_count: 1,
      provider: "http",
      provider_message_id: "gw-message-1",
    });
    expect(JSON.stringify(outbox)).not.toContain("+8801700000000");
    expect(JSON.stringify(outbox)).not.toContain("123456");
    expect(outbox[0]!.recipient_phone_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(events[0]).toMatchObject({ event: "sent", metadata: { provider: "http", attempt: 1 } });
  });

  it("records failed deliveries and rejects disabled SMS workflows", async () => {
    const outbox: Array<Record<string, unknown>> = [];
    const supabaseFetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? "GET";
      if (url.pathname === "/rest/v1/sms_delivery_outbox" && method === "POST") {
        const id = `sms-outbox-${outbox.length + 1}`;
        outbox.push({ id, ...(JSON.parse(String(init.body)) as Record<string, unknown>) });
        return jsonResponse([{ id }], 201);
      }
      if (url.pathname === "/rest/v1/sms_delivery_outbox" && method === "PATCH") {
        const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
        const row = outbox.find((entry) => entry.id === id);
        if (row !== undefined) {
          Object.assign(row, JSON.parse(String(init.body)) as Record<string, unknown>);
        }
        return new Response("", { status: 200 });
      }
      if (url.pathname === "/rest/v1/sms_delivery_events" && method === "POST") {
        return new Response("", { status: 201 });
      }
      return jsonResponse({ message: "unhandled" }, 404);
    };
    const transport = createSmsTransport(
      {
        provider: "http",
        enabled: true,
        apiUrl: "https://sms.gateway.test/send",
        apiKey: "gateway-key",
        from: "FormPilot",
        timeoutMs: 5000,
      },
      { fetchImpl: (async () => jsonResponse({ message: "bad" }, 400)) as unknown as typeof fetch },
    );
    const service = new SmsWorkflowService({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: "s".repeat(40),
        fetchImpl: supabaseFetch as unknown as typeof fetch,
      },
      config: { liveDeliveryEnabled: true, from: "FormPilot" },
      transport,
      sleep: async () => undefined,
    });

    const failed = await service.deliver({
      purpose: "security_alert",
      recipientPhone: "+8801700000000",
      data: { event_title: "New sign-in", event_summary: "A new device signed in." },
    });
    expect(failed).toMatchObject({ status: "failed", errorCode: "sms_provider_failed" });
    expect(outbox[0]!.status).toBe("failed");

    const disabled = new SmsWorkflowService({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: "s".repeat(40),
        fetchImpl: supabaseFetch as unknown as typeof fetch,
      },
      config: { liveDeliveryEnabled: false },
    });
    await expect(
      disabled.deliver({
        purpose: "security_alert",
        recipientPhone: "+8801700000000",
        data: { event_title: "New sign-in", event_summary: "A new device signed in." },
      }),
    ).rejects.toBeInstanceOf(SmsWorkflowError);
  });
});
