import { createHash, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { createJobTokenIssuer, parseEd25519PrivateKeyPem } from "../workers/job-token-issuer.js";
import { WorkerApiService } from "../workers/service.js";
import {
  BrowserRelayService,
  loadBrowserRelayService,
  relayTicketHash,
  validateRelayPublicWsUrl,
} from "./relay-service.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const authUserId = "33333333-3333-4333-8333-333333333333";
const handoffId = "44444444-4444-4444-8444-444444444444";
const sessionId = "55555555-5555-4555-8555-555555555555";
const jobId = "66666666-6666-4666-8666-666666666666";
const serviceKey = "synthetic-service-role-key-1234567890";
const workerApiToken = "synthetic-worker-api-token-0123456789abcdef";
const wsBase = "wss://relay.formpilot.test";

const customer: Principal = {
  type: "customer",
  userId: authUserId,
  tenantId,
  customerId,
};
const staff: StaffPrincipal = {
  type: "staff",
  userId: authUserId,
  tenantId,
  role: "owner",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFakeSupabase() {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
  const state = {
    handoffStatus: "pending",
    handoffJobId: jobId,
    handoffExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    sessionStatus: "pending",
    sessionExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    handoffExists: true,
    sessionExists: true,
  };
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body =
      typeof init.body === "string" && init.body.length > 0
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    calls.push({ url: String(input), method, body });
    if (url.pathname === "/rest/v1/human_handoff_sessions") {
      if (!state.handoffExists) return jsonResponse([]);
      return jsonResponse([
        {
          id: handoffId,
          tenant_id: tenantId,
          customer_id: customerId,
          job_id: state.handoffJobId,
          mode: "remote_handoff",
          status: state.handoffStatus,
          expires_at: state.handoffExpiresAt,
        },
      ]);
    }
    if (url.pathname === "/rest/v1/browser_relay_sessions") {
      if (!state.sessionExists) return jsonResponse([]);
      return jsonResponse([
        {
          id: sessionId,
          handoff_id: handoffId,
          tenant_id: tenantId,
          customer_id: customerId,
          automation_job_id: jobId,
          mode: "remote_handoff",
          status: state.sessionStatus,
          expires_at: state.sessionExpiresAt,
        },
      ]);
    }
    if (url.pathname === "/rest/v1/rpc/browser_relay_session_issue_ticket") {
      return jsonResponse({
        ticket_id: "77777777-7777-4777-8777-777777777777",
        relay_session_id: sessionId,
        expires_at: new Date(Date.now() + 120_000).toISOString(),
      });
    }
    if (url.pathname === "/rest/v1/rpc/browser_relay_session_create") {
      return jsonResponse({
        id: sessionId,
        handoff_id: handoffId,
        tenant_id: tenantId,
        customer_id: customerId,
        automation_job_id: jobId,
        mode: "remote_handoff",
        status: "pending",
        expires_at: new Date(Date.now() + 900_000).toISOString(),
      });
    }
    if (url.pathname === "/rest/v1/rpc/browser_relay_ticket_verify") {
      return jsonResponse({
        session_id: sessionId,
        handoff_id: handoffId,
        tenant_id: tenantId,
        customer_id: customerId,
        automation_job_id: jobId,
        mode: "remote_handoff",
        status: "active",
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        customer_auth_user_id: authUserId,
        ticket_id: "77777777-7777-4777-8777-777777777777",
      });
    }
    if (url.pathname === "/rest/v1/rpc/browser_relay_session_revoke") {
      return jsonResponse({ id: sessionId, status: "revoked" });
    }
    if (url.pathname === "/rest/v1/rpc/browser_relay_session_expire_due") {
      return jsonResponse(1);
    }
    return jsonResponse({ message: "unhandled" }, 404);
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, state };
}

function createRelayService(fake: ReturnType<typeof createFakeSupabase>) {
  return new BrowserRelayService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fake.fetchImpl,
    },
    publicWsUrl: wsBase,
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
}

function claims(overrides: Record<string, unknown> = {}) {
  return {
    iss: "formpilot-api",
    aud: "formpilot-worker",
    sub: jobId,
    jti: "jti-1",
    iat: 1,
    nbf: 1,
    exp: 9999999999,
    token_version: 2,
    authorization_version: 1,
    tenant_id: tenantId,
    customer_id: customerId,
    application_id: "88888888-8888-4888-8888-888888888888",
    job_type: "submit" as const,
    scope: "submission.execute" as const,
    attempt: 1,
    worker_id: "browser-worker-1",
    instance_id: "instance-browser-1",
    lease_id: "99999999-9999-4999-8999-999999999999",
    worker_pool: "browser" as const,
    ...overrides,
  };
}

describe("browser relay API service", () => {
  it("issues a hash-only single-use ticket only to the owning customer", async () => {
    const fake = createFakeSupabase();
    const relay = createRelayService(fake);

    await expect(relay.issueCustomerTicket(staff, handoffId)).rejects.toMatchObject({
      code: "forbidden",
    });

    const issued = await relay.issueCustomerTicket(customer, handoffId);
    expect(issued.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.wsUrl).toBe(`${wsBase}/v1/relay/${sessionId}`);
    expect(issued.mode).toBe("remote_handoff");
    expect(issued.expiresAt).toBeDefined();
    const rpcCall = fake.calls.find((call) =>
      call.url.endsWith("/rpc/browser_relay_session_issue_ticket"),
    );
    expect(rpcCall?.body).toMatchObject({
      p_relay_session_id: sessionId,
      p_customer_auth_user_id: authUserId,
      p_ttl_seconds: 120,
      p_token_hash: createHash("sha256").update(issued.ticket).digest("hex"),
    });
    expect(fake.calls.every((call) => !call.url.includes(issued.ticket))).toBe(true);
    expect(JSON.stringify(rpcCall?.body)).not.toContain(issued.ticket);

    fake.state.handoffStatus = "completed";
    await expect(relay.issueCustomerTicket(customer, handoffId)).rejects.toMatchObject({
      code: "conflict",
    });

    fake.state.handoffStatus = "pending";
    fake.state.sessionExists = false;
    await expect(relay.issueCustomerTicket(customer, handoffId)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("verifies job-bound relay session creation and ticket verification", async () => {
    const fake = createFakeSupabase();
    const relay = createRelayService(fake);

    const created = await relay.createSessionForWorker({
      claims: claims(),
      handoffId,
      ttlSeconds: 900,
    });
    expect(created).toMatchObject({
      sessionId,
      handoffId,
      status: "pending",
      mode: "remote_handoff",
    });

    fake.state.handoffJobId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    await expect(
      relay.createSessionForWorker({ claims: claims(), handoffId }),
    ).rejects.toMatchObject({ code: "forbidden" });

    await expect(
      relay.createSessionForWorker({ claims: claims({ scope: "ai.extract" }), handoffId }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const ticket = "c".repeat(43);
    const verified = await relay.verifyTicketForGateway({ ticket, sessionId });
    expect(verified).toMatchObject({
      sessionId,
      handoffId,
      tenantId,
      customerId,
      automationJobId: jobId,
      mode: "remote_handoff",
      customerAuthUserId: authUserId,
    });
    const verifyCall = fake.calls.find((call) =>
      call.url.endsWith("/rpc/browser_relay_ticket_verify"),
    );
    expect(verifyCall?.body).toEqual({
      p_ticket_hash: relayTicketHash(ticket),
      p_relay_session_id: sessionId,
    });
    await expect(
      relay.verifyTicketForGateway({ ticket: "too-short", sessionId }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const status = await relay.getSessionStatus(sessionId);
    expect(status).toMatchObject({ active: true, status: "pending" });
    await relay.revokeSession(sessionId, "expired");
    expect(await relay.expireDue()).toBe(1);
  });

  it("validates WSS configuration and fail-closed partial env", () => {
    expect(validateRelayPublicWsUrl("wss://relay.formpilot.test/")).toBe(
      "wss://relay.formpilot.test",
    );
    expect(validateRelayPublicWsUrl("ws://127.0.0.1:8787")).toBe("ws://127.0.0.1:8787");
    expect(() => validateRelayPublicWsUrl("ws://relay.formpilot.test")).toThrow(/wss/);
    expect(() => validateRelayPublicWsUrl("wss://user:pass@relay.formpilot.test")).toThrow(
      /credentials/,
    );
    expect(loadBrowserRelayService({})).toBeUndefined();
    expect(() =>
      loadBrowserRelayService({ SUPABASE_URL: "https://project.supabase.test" }),
    ).toThrow(/configured together/);
  });

  it("serves customer ticket route with session auth and internal worker relay routes", async () => {
    const fake = createFakeSupabase();
    const relay = createRelayService(fake);
    const { privateKey } = generateKeyPairSync("ed25519");
    const issuer = createJobTokenIssuer({
      privateKey: parseEd25519PrivateKeyPem(
        privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      ),
      kid: "relay-test-key",
      ttlSeconds: 300,
    });
    const workerService = new WorkerApiService({
      supabase: {
        url: "https://project.supabase.test",
        serviceRoleKey: serviceKey,
        fetchImpl: fake.fetchImpl,
      },
      issuer,
    });
    let currentPrincipal: Principal | null = customer;
    const app = buildApp({
      logger: false,
      sessionResolver: async () => currentPrincipal,
      relay,
      workerApi: { service: workerService, issuer, workerApiToken },
    });

    const issued = await app.inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/relay-ticket`,
    });
    expect(issued.statusCode).toBe(201);
    expect(issued.json()).toMatchObject({
      handoffId,
      sessionId,
      wsUrl: `${wsBase}/v1/relay/${sessionId}`,
      mode: "remote_handoff",
    });

    currentPrincipal = staff;
    const staffDenied = await app.inject({
      method: "POST",
      url: `/v1/handoffs/${handoffId}/relay-ticket`,
    });
    expect(staffDenied.statusCode).toBe(403);

    const unauthWorker = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/relay/tickets/verify",
      payload: { ticket: "c".repeat(43), sessionId },
    });
    expect(unauthWorker.statusCode).toBe(401);

    const verified = await app.inject({
      method: "POST",
      url: "/internal/v1/workers/relay/tickets/verify",
      headers: { authorization: `Bearer ${workerApiToken}` },
      payload: { ticket: "c".repeat(43), sessionId },
    });
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toMatchObject({
      session: { sessionId, handoffId, mode: "remote_handoff" },
    });
    expect(JSON.stringify(verified.json())).not.toContain("c".repeat(43));

    const status = await app.inject({
      method: "GET",
      url: `/internal/v1/workers/relay/sessions/${sessionId}/status`,
      headers: { authorization: `Bearer ${workerApiToken}` },
    });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ status: { active: true } });

    await app.close();
  });
});
