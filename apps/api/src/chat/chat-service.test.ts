import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { OpenRouterProvider } from "../ai/openrouter-provider.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import type { DocumentRequestService } from "../document-requests/service.js";
import type { EmailWorkflowService } from "../notifications/email-workflows.js";
import type { SmsWorkflowService } from "../notifications/sms-workflows.js";
import type { AutomationOrchestratorService } from "../orchestrator/engine.js";
import { StaffChatService } from "./chat-service.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const memberId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const authUserId = "44444444-4444-4444-8444-444444444444";
const shopId = "55555555-5555-4555-8555-555555555555";
const sessionId = "66666666-6666-4666-8666-666666666666";
const jobId = "77777777-7777-4777-8777-777777777777";
const applicationId = "88888888-8888-4888-8888-888888888888";
const challengeId = "99999999-9999-4999-8999-999999999999";
const sessionExpiresAt = "2026-12-29T10:30:00.000Z";
const now = () => new Date("2026-12-29T10:00:00.000Z");
const accessToken = "operator-access-token";

const operator: StaffPrincipal = {
  type: "staff",
  userId: authUserId,
  memberId,
  tenantId,
  role: "operator",
};
const customer: Principal = { type: "customer", userId: authUserId, tenantId, customerId };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFakeBackend(
  options: {
    candidates?: unknown[];
    entryStatus?: string;
    hostnameStatus?: string;
    superAdmin?: boolean;
    registryEntries?: Array<Record<string, unknown>>;
    hostnameRows?: Array<Record<string, unknown>>;
  } = {},
) {
  const calls: Array<{
    method: string;
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }> = [];
  let activeSession: Record<string, unknown> | null = null;
  const conversations: Array<Record<string, unknown>> = [];
  const chatMessages: Array<Record<string, unknown>> = [];
  let sequence = 0;
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = Object.fromEntries(
      Object.entries(init.headers ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]),
    );
    let body: Record<string, unknown> = {};
    if (typeof init.body === "string" && init.body.length > 0) {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    calls.push({ method, url: `${url.pathname}${url.search}`, headers, body });

    if (url.pathname === "/rest/v1/rpc/staff_chat_find_customer") {
      if (headers.authorization !== `Bearer ${accessToken}`) {
        return jsonResponse({ message: "staff_auth_required" }, 400);
      }
      return jsonResponse(
        options.candidates ?? [
          {
            customer_id: customerId,
            display_name: "Shojib Ahmed",
            email: "rajshahi.jibon@gmail.com",
            phone: "+8801700000000",
          },
        ],
      );
    }
    if (url.pathname === "/rest/v1/chat_conversations") {
      const matchesOwner = (row: Record<string, unknown>) => {
        for (const key of ["id", "organization_id", "member_id"] as const) {
          const raw = url.searchParams.get(key);
          if (raw !== null && row[key] !== raw.replace(/^eq\./, "")) return false;
        }
        return true;
      };
      if (method === "POST") {
        sequence += 1;
        const id = `b0000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
        const nowIso = "2026-12-29T10:00:00.000Z";
        const row = {
          id,
          organization_id: body.organization_id,
          member_id: body.member_id,
          title: body.title,
          context: body.context ?? {},
          created_at: nowIso,
          updated_at: nowIso,
        };
        conversations.push(row);
        return jsonResponse([row], 201);
      }
      if (method === "PATCH") {
        const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
        const row = conversations.find((item) => item.id === id && matchesOwner(item));
        if (row !== undefined && typeof body.title === "string") row.title = body.title;
        return jsonResponse(row === undefined ? [] : [row]);
      }
      if (method === "DELETE") {
        const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
        const index = conversations.findIndex((item) => item.id === id && matchesOwner(item));
        if (index >= 0) {
          const [removed] = conversations.splice(index, 1);
          for (let i = chatMessages.length - 1; i >= 0; i -= 1) {
            if (chatMessages[i]!.conversation_id === id) chatMessages.splice(i, 1);
          }
          return jsonResponse([removed]);
        }
        return jsonResponse([]);
      }
      if (url.searchParams.get("id") !== null) {
        const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
        return jsonResponse(conversations.filter((item) => item.id === id && matchesOwner(item)));
      }
      if (url.searchParams.get("order") === "updated_at.desc") {
        return jsonResponse([...conversations].filter(matchesOwner).reverse());
      }
      return jsonResponse(conversations.filter(matchesOwner));
    }
    if (url.pathname === "/rest/v1/chat_messages") {
      if (method === "POST") {
        sequence += 1;
        chatMessages.push({
          id: `b1000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
          ...body,
          created_at: "2026-12-29T10:00:00.000Z",
        });
        return new Response("", { status: 201 });
      }
      const conversationId = (url.searchParams.get("conversation_id") ?? "").replace("eq.", "");
      return jsonResponse(chatMessages.filter((item) => item.conversation_id === conversationId));
    }
    if (url.pathname === "/rest/v1/shops") {
      return jsonResponse([{ id: shopId, name: "Main Shop", status: "active" }]);
    }
    if (url.pathname === "/rest/v1/organizations") {
      return jsonResponse([{ name: "Unique", slug: "unique" }]);
    }
    if (url.pathname === "/rest/v1/organization_settings") {
      return jsonResponse([
        {
          invitations_enabled: true,
          invitation_max_expiry_days: 30,
          audit_retention_days: 365,
        },
      ]);
    }
    if (url.pathname === "/rest/v1/organization_members") {
      return jsonResponse([
        {
          id: memberId,
          display_name: "Operator One",
          role: "operator",
          status: "active",
          auth_user_id: authUserId,
        },
      ]);
    }
    if (
      url.pathname === "/rest/v1/rpc/staff_update_organization" ||
      url.pathname === "/rest/v1/rpc/staff_update_organization_settings" ||
      url.pathname === "/rest/v1/rpc/staff_update_member_role" ||
      url.pathname === "/rest/v1/rpc/staff_remove_member" ||
      url.pathname === "/rest/v1/rpc/platform_create_organization_with_shop"
    ) {
      return jsonResponse({ ok: true });
    }
    if (url.pathname === "/rest/v1/rpc/chat_connect_challenge_register") {
      return jsonResponse({
        challenge_id: body.p_challenge_id,
        expires_at: body.p_expires_at,
        channel: body.p_channel,
        destination_masked: body.p_destination_masked,
      });
    }
    if (url.pathname === "/rest/v1/rpc/chat_connect_challenge_verify") {
      return jsonResponse({
        ok: true,
        session_id: sessionId,
        organization_id: tenantId,
        customer_id: customerId,
        expires_at: sessionExpiresAt,
      });
    }
    if (url.pathname === "/rest/v1/website_registry_hostnames") {
      const rows = options.hostnameRows ?? [
        {
          id: "hostname-1",
          entry_id: "entry-1",
          hostname: "httpbingo.org",
          status: options.hostnameStatus ?? "approved",
          https_verified: true,
        },
      ];
      const hostnameFilter = url.searchParams.get("hostname");
      if (hostnameFilter?.startsWith("eq.")) {
        const target = hostnameFilter.slice(3).toLowerCase();
        return jsonResponse(rows.filter((row) => row.hostname === target));
      }
      if (hostnameFilter?.startsWith("in.(")) {
        const targets = hostnameFilter
          .slice(4, -1)
          .split(",")
          .map((value) => decodeURIComponent(value).toLowerCase());
        return jsonResponse(rows.filter((row) => targets.includes(String(row.hostname))));
      }
      return jsonResponse(rows);
    }
    if (url.pathname === "/rest/v1/website_registry_entries") {
      const rows = options.registryEntries ?? [
        {
          id: "entry-1",
          canonical_domain: "httpbingo.org",
          display_name: "HTTPBingo",
          status: options.entryStatus ?? "approved",
          ownership_verified: true,
          https_verified: true,
          tos_status: "approved",
          risk_tier: "standard",
          official_url: "https://httpbingo.org/",
        },
      ];
      const domainFilter = url.searchParams.get("canonical_domain");
      if (domainFilter?.startsWith("eq.")) {
        const target = domainFilter.slice(3).toLowerCase();
        return jsonResponse(rows.filter((row) => row.canonical_domain === target));
      }
      const idFilter = url.searchParams.get("id");
      if (idFilter?.startsWith("eq.")) {
        const target = idFilter.slice(3);
        return jsonResponse(rows.filter((row) => row.id === target));
      }
      return jsonResponse(rows);
    }
    if (url.pathname === "/rest/v1/rpc/staff_website_registry_request") {
      return jsonResponse({ ok: true, request_id: "req-1", status: "pending" });
    }
    if (url.pathname === "/rest/v1/rpc/platform_current_super_admin") {
      return jsonResponse({ is_super_admin: options.superAdmin ?? true });
    }
    if (url.pathname === "/rest/v1/rpc/staff_website_registry_upsert_entry") {
      const existingId = typeof body.p_entry_id === "string" ? body.p_entry_id : "entry-new";
      return jsonResponse({
        id: existingId,
        canonical_domain: body.p_canonical_domain,
        display_name: body.p_display_name,
        status: "in_review",
        ownership_verified: body.p_ownership_verified,
        https_verified: body.p_https_verified,
        tos_status: body.p_tos_status,
        hostnames: body.p_hostnames,
      });
    }
    if (url.pathname === "/rest/v1/rpc/staff_website_registry_upsert_hostname") {
      const hostname = String(body.p_hostname ?? "");
      return jsonResponse({
        id: hostname === "httpbingo.org" ? "hostname-1" : `hostname:${hostname}`,
        entry_id: body.p_entry_id,
        hostname,
        status: "pending",
        https_verified: body.p_https_verified,
      });
    }
    if (
      url.pathname === "/rest/v1/rpc/staff_website_registry_set_hostname_status_reasoned" ||
      url.pathname === "/rest/v1/rpc/staff_website_registry_set_entry_status_reasoned"
    ) {
      return jsonResponse({ ok: true });
    }
    if (url.pathname === "/rest/v1/rpc/staff_create_shop") {
      return jsonResponse({ shop_id: shopId, name: body.p_name, status: "active" });
    }
    if (url.pathname === "/rest/v1/rpc/staff_create_invitation") {
      return jsonResponse({
        invitation_id: "invitation-1",
        email: body.p_email,
        role: body.p_role,
        expires_at: "2027-01-05T10:00:00.000Z",
        token: "d".repeat(64),
      });
    }
    if (url.pathname === "/rest/v1/rpc/staff_link_customer_by_email") {
      if (headers.authorization !== `Bearer ${accessToken}`) {
        return jsonResponse({ message: "staff_auth_required" }, 400);
      }
      return jsonResponse({
        customer_id: customerId,
        link_id: "link-1",
        grant_id: "grant-1",
        shop_id: shopId,
        shop_name: "Main Shop",
        purposes: body.p_purposes,
        local_customer_number: null,
        email: body.p_email,
        assignment_id: "assignment-1",
      });
    }
    if (url.pathname === "/rest/v1/customer_auth_identities") {
      return jsonResponse([{ auth_user_id: authUserId }]);
    }
    if (url.pathname === `/auth/v1/admin/users/${authUserId}`) {
      return jsonResponse({
        id: authUserId,
        email: "rajshahi.jibon@gmail.com",
        user_metadata: { full_name: "Shojib Ahmed" },
      });
    }
    if (url.pathname === "/rest/v1/customer_profile_versions") {
      return jsonResponse([{ id: "profile-version-1" }]);
    }
    if (url.pathname === "/rest/v1/customer_profile_fields") {
      return jsonResponse([
        { field_name: "phone", field_value: "+8801700000000", status: "verified" },
        { field_name: "full_name", field_value: "Shojib Ahmed", status: "verified" },
      ]);
    }
    if (url.pathname === "/rest/v1/operator_customer_sessions" && method === "GET") {
      return jsonResponse(activeSession === null ? [] : [activeSession]);
    }
    if (url.pathname === "/rest/v1/operator_customer_sessions" && method === "PATCH") {
      return new Response("", { status: 200 });
    }
    if (url.pathname === "/rest/v1/chat_connect_challenges" && method === "PATCH") {
      return new Response("", { status: 200 });
    }
    return jsonResponse({ message: `unhandled ${method} ${url.pathname}` }, 404);
  };

  return {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    calls,
    setActiveSession: (row: Record<string, unknown> | null) => {
      activeSession = row;
    },
  };
}

function stubEmail(live: boolean) {
  const deliver = vi.fn(async (input: { purpose: string; data?: Record<string, string> }) => ({
    deliveryId: "email-1",
    purpose: input.purpose,
    status: live ? ("sent" as const) : ("manual_required" as const),
  }));
  return {
    service: { liveDeliveryEnabled: live, deliver } as unknown as EmailWorkflowService,
    deliver,
  };
}

function stubSms(live: boolean, errorCode?: string) {
  const deliver = vi.fn(async (input: { purpose: string; data?: Record<string, string> }) => ({
    deliveryId: "sms-1",
    purpose: input.purpose,
    status: live && errorCode === undefined ? ("sent" as const) : ("failed" as const),
    ...(errorCode === undefined ? {} : { errorCode }),
  }));
  return {
    service: { liveDeliveryEnabled: live, deliver } as unknown as SmsWorkflowService,
    deliver,
  };
}

function stubOrchestrator(
  options: { advanceStatus?: string; advanceErrorCode?: string | null } = {},
) {
  const job = {
    id: jobId,
    tenantId,
    customerId,
    applicationId,
    operatorMemberId: memberId,
    status: "instruction_received",
    instructionText: "",
    instructionHash: "a".repeat(64),
    idempotencyKey: "chat-test",
    plan: null,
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
    nextRunAt: "2026-12-29T10:00:00.000Z",
    createdAt: "2026-12-29T10:00:00.000Z",
    updatedAt: "2026-12-29T10:00:00.000Z",
  };
  const createJob = vi.fn(async (_principal: Principal | null, input: { instruction: string }) => ({
    job: { ...job, instructionText: input.instruction },
    created: true,
  }));
  const advanceJob = vi.fn(async () => ({
    ...job,
    status: options.advanceStatus ?? "ai_processing",
    errorCode: options.advanceErrorCode ?? null,
  }));
  const getJob = vi.fn(async () => ({
    job: {
      ...job,
      status: "awaiting_documents",
      documentRequestId: "dr-1",
      instructionText:
        "Apply for Shojib Ahmed to computer operator at example.com by 2027-01-12 https://example.com/apply",
    },
    stages: [],
    events: [],
  }));
  return {
    service: { createJob, advanceJob, getJob } as unknown as AutomationOrchestratorService,
    createJob,
    advanceJob,
    getJob,
  };
}

function stubDocumentRequests() {
  const issueUploadToken = vi.fn(async () => ({
    token: "upload-token",
    url: "http://127.0.0.1:5173/portal/document-requests/upload-token",
    expiresAt: "2026-12-29T10:30:00.000Z",
    requestId: "dr-1",
  }));
  return {
    service: { issueUploadToken } as unknown as DocumentRequestService,
    issueUploadToken,
  };
}

function createService(
  fake: ReturnType<typeof createFakeBackend>,
  options: {
    email?: ReturnType<typeof stubEmail>;
    sms?: ReturnType<typeof stubSms>;
    orchestrator?: ReturnType<typeof stubOrchestrator>;
    documentRequests?: ReturnType<typeof stubDocumentRequests>;
    aiProvider?: OpenRouterProvider;
    rateLimitMax?: number;
    siteVerifier?: (url: string) => Promise<boolean>;
  } = {},
) {
  return new StaffChatService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey: "s".repeat(40),
      fetchImpl: fake.fetchImpl,
    },
    ...(options.email === undefined ? {} : { emailWorkflows: options.email.service }),
    ...(options.sms === undefined ? {} : { smsWorkflows: options.sms.service }),
    ...(options.orchestrator === undefined ? {} : { orchestrator: options.orchestrator.service }),
    ...(options.documentRequests === undefined
      ? {}
      : { documentRequests: options.documentRequests.service }),
    ...(options.aiProvider === undefined ? {} : { aiProvider: options.aiProvider }),
    codeSecret: "chat-test-secret-at-least-sixteen-chars",
    now,
    randomIntImpl: () => 123456,
    randomUuid: () => challengeId,
    ...(options.rateLimitMax === undefined ? {} : { rateLimitMax: options.rateLimitMax }),
    siteVerifier: options.siteVerifier ?? (async () => true),
  });
}

describe("staff chat service", () => {
  it("connects a customer by email with OTP and then creates/advances an autopilot job", async () => {
    const fake = createFakeBackend();
    const email = stubEmail(true);
    const sms = stubSms(true);
    const orchestrator = stubOrchestrator();
    const service = createService(fake, { email, sms, orchestrator });

    const connectReply = await service.handleMessage(operator, accessToken, {
      message: "connect customer rajshahi.jibon@gmail.com",
    });
    expect(connectReply.kind).toBe("otp_required");
    expect(connectReply.challenge).toMatchObject({
      id: challengeId,
      channel: "email",
      maskedDestination: "r***@gmail.com",
    });
    expect(email.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "connect_otp",
        recipientEmail: "rajshahi.jibon@gmail.com",
        organizationId: tenantId,
        data: expect.objectContaining({ code: "123456", organization_name: "Unique" }),
      }),
    );
    expect(JSON.stringify(connectReply)).not.toContain("123456");

    const verifyReply = await service.handleMessage(operator, accessToken, {
      message: "123456",
      challengeId,
    });
    expect(verifyReply.kind).toBe("connected");
    expect(verifyReply.session).toMatchObject({
      id: sessionId,
      customerId,
      displayName: "Shojib Ahmed",
      email: "rajshahi.jibon@gmail.com",
      expiresAt: sessionExpiresAt,
      expiresInSeconds: 1800,
    });
    const linkCall = fake.calls.find(
      (call) => call.url === "/rest/v1/rpc/staff_link_customer_by_email",
    );
    expect(linkCall?.headers.authorization).toBe(`Bearer ${accessToken}`);
    expect(linkCall?.body).toMatchObject({
      p_email: "rajshahi.jibon@gmail.com",
      p_shop_id: shopId,
      p_purposes: [
        "profile.read",
        "profile.write",
        "documents.read",
        "documents.write",
        "applications.manage",
      ],
    });

    fake.setActiveSession({
      id: sessionId,
      customer_id: customerId,
      status: "active",
      expires_at: sessionExpiresAt,
    });
    const applyReply = await service.handleMessage(operator, accessToken, {
      message: "apply for computer operator at https://example.com/apply",
      sessionId,
    });
    expect(applyReply.kind).toBe("job_created");
    expect(applyReply.job).toMatchObject({
      id: jobId,
      applicationId,
      status: "ai_processing",
    });
    expect(orchestrator.createJob).toHaveBeenCalledWith(
      operator,
      expect.objectContaining({
        customerId,
        instruction:
          "Apply for Shojib Ahmed to computer operator at example.com by 2027-01-12 https://example.com/apply",
        maxAttempts: 5,
        costBudgetCents: 500,
      }),
    );
    expect(orchestrator.advanceJob).toHaveBeenCalledWith(operator, jobId);
  });

  it("uses SMS when the customer is connected by phone number", async () => {
    const fake = createFakeBackend({
      candidates: [
        {
          customer_id: customerId,
          display_name: "Shojib Ahmed",
          email: "rajshahi.jibon@gmail.com",
          phone: "01700000000",
        },
      ],
    });
    const email = stubEmail(false);
    const sms = stubSms(true);
    const service = createService(fake, { email, sms });

    const reply = await service.handleMessage(operator, accessToken, {
      message: "connect customer 01700000000",
    });
    expect(reply.kind).toBe("otp_required");
    expect(reply.challenge).toMatchObject({
      channel: "sms",
      maskedDestination: "+8801****000",
    });
    expect(sms.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "connect_otp",
        recipientPhone: "+8801700000000",
        data: expect.objectContaining({ code: "123456" }),
      }),
    );
    expect(email.deliver).not.toHaveBeenCalled();
  });

  it("reports an SMS provider timeout clearly and cancels the failed challenge", async () => {
    const fake = createFakeBackend({
      candidates: [
        {
          customer_id: customerId,
          display_name: "Shojib Ahmed",
          email: "rajshahi.jibon@gmail.com",
          phone: "01700000000",
        },
      ],
    });
    const sms = stubSms(true, "sms_provider_timeout");
    const service = createService(fake, { email: stubEmail(false), sms });

    await expect(
      service.handleMessage(operator, accessToken, {
        message: "connect customer 01700000000",
      }),
    ).rejects.toMatchObject({
      code: "dependency_unavailable",
      message: expect.stringContaining("SMS provider did not respond (timeout)"),
    });
    const cancelCall = fake.calls.find(
      (call) => call.url.startsWith("/rest/v1/chat_connect_challenges?") && call.method === "PATCH",
    );
    expect(cancelCall?.body).toEqual({ status: "cancelled" });
  });

  it("fails closed when no email/SMS delivery is configured", async () => {
    const fake = createFakeBackend();
    const service = createService(fake, { email: stubEmail(false), sms: stubSms(false) });
    await expect(
      service.handleMessage(operator, accessToken, {
        message: "connect customer rajshahi.jibon@gmail.com",
      }),
    ).rejects.toMatchObject({
      code: "dependency_unavailable",
      message: expect.stringContaining("Email/SMS delivery is not configured"),
    });
    expect(fake.calls.some((call) => call.url.includes("chat_connect_challenge_register"))).toBe(
      false,
    );
  });

  it("returns an in-chat QR upload link for a job awaiting documents", async () => {
    const fake = createFakeBackend();
    fake.setActiveSession({
      id: sessionId,
      customer_id: customerId,
      status: "active",
      expires_at: sessionExpiresAt,
    });
    const orchestrator = stubOrchestrator();
    const documentRequests = stubDocumentRequests();
    const service = createService(fake, {
      email: stubEmail(true),
      orchestrator,
      documentRequests,
    });

    const reply = await service.handleMessage(operator, accessToken, {
      message: "status",
      sessionId,
      jobId: jobId,
    });
    expect(reply.kind).toBe("job_created");
    expect(reply.reply).toContain("Missing document");
    expect(reply.job).toMatchObject({
      id: jobId,
      status: "awaiting_documents",
      documentRequest: {
        requestId: "dr-1",
        url: "http://127.0.0.1:5173/portal/document-requests/upload-token",
        expiresAt: "2026-12-29T10:30:00.000Z",
      },
    });
    expect(documentRequests.issueUploadToken).toHaveBeenCalledWith(operator, "dr-1", {
      ttlSeconds: 1800,
      maxUses: 5,
    });
  });

  it("checks Website Registry status and submits site review requests from chat", async () => {
    const fake = createFakeBackend();
    const service = createService(fake, { email: stubEmail(true) });
    const owner: StaffPrincipal = { ...operator, role: "owner" };

    const check = await service.handleMessage(operator, accessToken, {
      message: "site check https://httpbingo.org/forms/post",
    });
    expect(check.reply).toContain("Website Registry check for httpbingo.org");
    expect(check.reply).toContain("Registry entry: httpbingo.org — approved");
    expect(check.reply).toContain("ToS/robots: approved");
    expect(check.reply).toContain("Automation is allowed from the registry side");

    const request = await service.handleMessage(owner, accessToken, {
      message: "site request https://example.com/apply because we need job applications",
    });
    expect(request.reply).toContain("Website review request submitted for example.com");
    expect(request.reply).toContain("does not enable automation");
    const rpcCall = fake.calls.find(
      (call) => call.url === "/rest/v1/rpc/staff_website_registry_request",
    );
    expect(rpcCall?.headers.authorization).toBe(`Bearer ${accessToken}`);
    expect(rpcCall?.body).toMatchObject({
      p_domain: "example.com",
      p_url: "https://example.com/apply",
      p_reason: "because we need job applications",
    });
  });

  it("lets the platform Super Admin approve a verified registry entry from chat", async () => {
    const fake = createFakeBackend({ entryStatus: "in_review", hostnameStatus: "pending" });
    const service = createService(fake, { email: stubEmail(true) });
    const owner: StaffPrincipal = { ...operator, role: "owner" };

    const reply = await service.handleMessage(owner, accessToken, {
      message: "site approve httpbingo.org approved after manual verification",
    });
    expect(reply.reply).toContain("Approved httpbingo.org / httpbingo.org");
    expect(reply.reply).toContain("Global auto-enable");
    const hostnameCall = fake.calls.find(
      (call) => call.url === "/rest/v1/rpc/staff_website_registry_set_hostname_status_reasoned",
    );
    expect(hostnameCall?.headers.authorization).toBe(`Bearer ${accessToken}`);
    expect(hostnameCall?.body).toMatchObject({
      p_hostname_id: "hostname-1",
      p_status: "approved",
    });
    const entryCall = fake.calls.find(
      (call) => call.url === "/rest/v1/rpc/staff_website_registry_set_entry_status_reasoned",
    );
    expect(entryCall?.body).toMatchObject({ p_entry_id: "entry-1", p_status: "approved" });

    const already = await service.handleMessage(owner, accessToken, {
      message: "site check httpbingo.org",
    });
    expect(already.reply).toContain("Registry entry");
  });

  it("approves a brand-new site directly from natural-language chat (all paths, bare + www aliases)", async () => {
    const fake = createFakeBackend({ registryEntries: [], hostnameRows: [] });
    const service = createService(fake, { email: stubEmail(true) });
    const owner: StaffPrincipal = { ...operator, role: "owner" };

    const reply = await service.handleMessage(owner, accessToken, {
      message: "Please approve this site for apply www.ru.ac.bd",
    });
    expect(reply.reply).toContain("Approved ru.ac.bd / ru.ac.bd, www.ru.ac.bd");
    expect(reply.reply).toContain("All paths under these hostnames");
    expect(reply.reply).toContain("apply at https://www.ru.ac.bd/");

    const upsertEntry = fake.calls.find(
      (call) => call.url === "/rest/v1/rpc/staff_website_registry_upsert_entry",
    );
    expect(upsertEntry?.headers.authorization).toBe(`Bearer ${accessToken}`);
    expect(upsertEntry?.body).toMatchObject({
      p_entry_id: null,
      p_canonical_domain: "ru.ac.bd",
      p_official_url: "https://www.ru.ac.bd/",
      p_ownership_verified: true,
      p_ownership_verification_method: "platform_super_admin_chat_approval",
      p_https_verified: true,
      p_tos_status: "approved",
      p_hostnames: ["ru.ac.bd", "www.ru.ac.bd"],
    });

    const hostnameApprovals = fake.calls
      .filter(
        (call) => call.url === "/rest/v1/rpc/staff_website_registry_set_hostname_status_reasoned",
      )
      .map((call) => call.body);
    expect(hostnameApprovals).toEqual([
      expect.objectContaining({ p_hostname_id: "hostname:ru.ac.bd", p_status: "approved" }),
      expect.objectContaining({ p_hostname_id: "hostname:www.ru.ac.bd", p_status: "approved" }),
    ]);
    const entryApproval = fake.calls.find(
      (call) => call.url === "/rest/v1/rpc/staff_website_registry_set_entry_status_reasoned",
    );
    expect(entryApproval?.body).toMatchObject({ p_entry_id: "entry-new", p_status: "approved" });
  });

  it("does not approve a site when the HTTPS verifier fails or the caller is not Super Admin", async () => {
    const fake = createFakeBackend({ registryEntries: [], hostnameRows: [] });
    const failing = createService(fake, {
      email: stubEmail(true),
      siteVerifier: async () => false,
    });
    const owner: StaffPrincipal = { ...operator, role: "owner" };
    const failed = await failing.handleMessage(owner, accessToken, {
      message: "ei site approve koro www.ru.ac.bd",
    });
    expect(failed.reply).toContain("HTTPS check failed");
    expect(
      fake.calls.some((call) => call.url === "/rest/v1/rpc/staff_website_registry_upsert_entry"),
    ).toBe(false);

    const notAdminFake = createFakeBackend({ superAdmin: false });
    const denied = createService(notAdminFake, { email: stubEmail(true) });
    await expect(
      denied.handleMessage(operator, accessToken, { message: "site approve www.ru.ac.bd" }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("applies at a bare URL without asking for a role and never auto-submits", async () => {
    const fake = createFakeBackend();
    fake.setActiveSession({
      id: sessionId,
      customer_id: customerId,
      status: "active",
      expires_at: sessionExpiresAt,
    });
    const orchestrator = stubOrchestrator();
    const service = createService(fake, { email: stubEmail(true), orchestrator });

    const reply = await service.handleMessage(operator, accessToken, {
      message: "Please apply at www.ru.ac.bd/mp/application",
      sessionId,
    });
    expect(reply.kind).toBe("job_created");
    expect(orchestrator.createJob).toHaveBeenCalledWith(
      operator,
      expect.objectContaining({
        customerId,
        instruction:
          "Apply for Shojib Ahmed to Online Application at www.ru.ac.bd by 2027-01-12 https://www.ru.ac.bd/mp/application",
      }),
    );
    expect(orchestrator.advanceJob).toHaveBeenCalledWith(operator, jobId);

    const approveOrchestrator = stubOrchestrator({ advanceStatus: "awaiting_approval" });
    const awaitingApproval = createService(fake, {
      email: stubEmail(true),
      orchestrator: approveOrchestrator,
    });
    const ready = await awaitingApproval.handleMessage(operator, accessToken, {
      message: "apply at https://www.ru.ac.bd/mp/application",
      sessionId,
    });
    expect(ready.reply).toContain("awaiting approval");
    expect(ready.reply).toContain("nothing is submitted automatically");
    expect(ready.job).toMatchObject({ status: "awaiting_approval", canApprove: true });
  });

  it("explains a not-allowlisted site failure and points to chat site approval", async () => {
    const fake = createFakeBackend();
    fake.setActiveSession({
      id: sessionId,
      customer_id: customerId,
      status: "active",
      expires_at: sessionExpiresAt,
    });
    const orchestrator = stubOrchestrator({
      advanceStatus: "failed",
      advanceErrorCode: "website_not_allowlisted",
    });
    const service = createService(fake, { email: stubEmail(true), orchestrator });
    const reply = await service.handleMessage(operator, accessToken, {
      message: "apply at https://clsi.org/create-account",
      sessionId,
    });
    expect(reply.reply).toContain("failed");
    expect(reply.reply).toContain("not approved yet");
    expect(reply.reply).toContain("site approve");
  });

  it("shows settings summary and uses OpenRouter AI to understand natural-language settings updates", async () => {
    const fake = createFakeBackend();
    const owner: StaffPrincipal = { ...operator, role: "owner" };
    const invoke = vi.fn(async () => ({
      provider: "openrouter" as const,
      model: "test-model",
      output: {
        intent: "update_security",
        invitationsEnabled: false,
        maxExpiryDays: 14,
        auditRetentionDays: 400,
      },
      durationMs: 5,
      responseHash: "a".repeat(64),
    }));
    const aiProvider: OpenRouterProvider = {
      config: {
        enabled: true,
        provider: "openrouter",
        model: "test-model",
        baseUrl: "https://openrouter.test/v1",
        apiKey: "test-key",
        timeoutMs: 10_000,
        maxResponseBytes: 1_000_000,
        promptVersion: "v1",
      },
      invoke,
    };
    const service = createService(fake, { email: stubEmail(true), aiProvider });

    const summary = await service.handleMessage(owner, accessToken, { message: "settings" });
    expect(summary.reply).toContain("Settings for Unique (unique)");
    expect(summary.reply).toContain("Staff invitations: enabled");
    expect(summary.reply).toContain("Shops (1): Main Shop [active]");

    const reply = await service.handleMessage(owner, accessToken, {
      message: "আজ থেকে ইনভাইট বন্ধ করে দাও, ম্যাক্স ১৪ দিন আর অডিট ৪০০ দিন রাখো",
    });
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "suggest_requirements",
        prompt: expect.stringContaining("আজ থেকে ইনভাইট বন্ধ"),
      }),
    );
    expect(reply.reply).toContain("Security settings updated");
    expect(reply.reply).toContain("invitations disabled");
    const settingsCall = fake.calls.find(
      (call) => call.url === "/rest/v1/rpc/staff_update_organization_settings",
    );
    expect(settingsCall?.headers.authorization).toBe(`Bearer ${accessToken}`);
    expect(settingsCall?.body).toEqual({
      p_invitations_enabled: false,
      p_invitation_max_expiry_days: 14,
      p_audit_retention_days: 400,
    });
  });

  it("persists conversation history, restores context, and supports rename/delete", async () => {
    const fake = createFakeBackend();
    const service = createService(fake, { email: stubEmail(true) });

    const first = await service.handleMessage(operator, accessToken, { message: "help" });
    expect(first.conversationId).toBeDefined();
    const conversationId = first.conversationId!;

    const list = await service.listConversations(operator);
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe(conversationId);
    expect(list[0]?.title).toBe("help");

    const detail = await service.getConversation(operator, conversationId);
    expect(detail.messages).toHaveLength(2);
    expect(detail.messages[0]).toMatchObject({ role: "user", content: "help" });
    expect(detail.messages[1]).toMatchObject({ role: "assistant", kind: "info" });

    await service.handleMessage(operator, accessToken, {
      message: "settings",
      conversationId,
    });
    const after = await service.getConversation(operator, conversationId);
    expect(after.messages).toHaveLength(4);

    const renamed = await service.renameConversation(operator, conversationId, "My settings chat");
    expect(renamed.title).toBe("My settings chat");
    expect(await service.listConversations(operator)).toHaveLength(1);

    await service.deleteConversation(operator, conversationId);
    expect(await service.listConversations(operator)).toHaveLength(0);
    await expect(service.getConversation(operator, conversationId)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("asks a clarifying question when OpenRouter confidence is low", async () => {
    const fake = createFakeBackend();
    const owner: StaffPrincipal = { ...operator, role: "owner" };
    const aiProvider: OpenRouterProvider = {
      config: {
        enabled: true,
        provider: "openrouter",
        model: "test-model",
        baseUrl: "https://openrouter.test/v1",
        apiKey: "test-key",
        timeoutMs: 10_000,
        maxResponseBytes: 1_000_000,
        promptVersion: "v1",
      },
      invoke: vi.fn(async () => ({
        provider: "openrouter" as const,
        model: "test-model",
        output: {
          intent: "update_security",
          confidence: 0.2,
          reply: "Do you want to disable invitations or only change the expiry days?",
        },
        durationMs: 5,
        responseHash: "b".repeat(64),
      })),
    };
    const service = createService(fake, { email: stubEmail(true), aiProvider });

    const reply = await service.handleMessage(owner, accessToken, {
      message: "ওটা একটু কমিয়ে দাও",
    });
    expect(reply.kind).toBe("info");
    expect(reply.reply).toBe("Do you want to disable invitations or only change the expiry days?");
    expect(
      fake.calls.some((call) => call.url === "/rest/v1/rpc/staff_update_organization_settings"),
    ).toBe(false);
  });

  it("enforces the chat rate limit and isolates conversations per staff member", async () => {
    const fake = createFakeBackend();
    const service = createService(fake, { email: stubEmail(true), rateLimitMax: 2 });
    await service.handleMessage(operator, accessToken, { message: "help" });
    await service.handleMessage(operator, accessToken, { message: "help" });
    await expect(
      service.handleMessage(operator, accessToken, { message: "help" }),
    ).rejects.toMatchObject({ code: "rate_limited" });

    const secondService = createService(fake, { email: stubEmail(true) });
    const first = await secondService.handleMessage(operator, accessToken, { message: "help" });
    const conversationId = first.conversationId!;
    const otherOperator: StaffPrincipal = {
      ...operator,
      memberId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      userId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    };
    await expect(
      secondService.getConversation(otherOperator, conversationId),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      secondService.deleteConversation(otherOperator, conversationId),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(await secondService.listConversations(otherOperator)).toEqual([]);
  });

  it("lets an owner create a shop from chat and blocks operators from admin commands", async () => {
    const fake = createFakeBackend();
    const owner: StaffPrincipal = { ...operator, role: "owner" };
    const service = createService(fake, { email: stubEmail(true) });

    const created = await service.handleMessage(owner, accessToken, {
      message: "create shop Chattogram Branch",
    });
    expect(created.reply).toContain('Shop "Chattogram Branch" created.');
    const shopCall = fake.calls.find((call) => call.url === "/rest/v1/rpc/staff_create_shop");
    expect(shopCall?.headers.authorization).toBe(`Bearer ${accessToken}`);
    expect(shopCall?.body).toEqual({ p_name: "Chattogram Branch" });

    await expect(
      service.handleMessage(operator, accessToken, { message: "create shop Nope" }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("requires a connected customer before apply commands", async () => {
    const fake = createFakeBackend();
    const service = createService(fake, {
      email: stubEmail(true),
      orchestrator: stubOrchestrator(),
    });
    const reply = await service.handleMessage(operator, accessToken, {
      message: "apply for computer operator at https://example.com/apply",
    });
    expect(reply.kind).toBe("info");
    expect(reply.reply).toContain("Connect a customer first");
  });

  it("rejects expired operator sessions", async () => {
    const fake = createFakeBackend();
    fake.setActiveSession({
      id: sessionId,
      customer_id: customerId,
      status: "active",
      expires_at: "2026-12-29T09:59:00.000Z",
    });
    const service = createService(fake, {
      email: stubEmail(true),
      orchestrator: stubOrchestrator(),
    });
    await expect(
      service.handleMessage(operator, accessToken, {
        message: "apply for computer operator at https://example.com/apply",
        sessionId,
      }),
    ).rejects.toMatchObject({
      code: "conflict",
      message: expect.stringContaining("30-minute customer connection has expired"),
    });
  });

  it("exposes the chat route with staff authorization and no raw OTP", async () => {
    const fake = createFakeBackend();
    const email = stubEmail(true);
    const service = createService(fake, { email, orchestrator: stubOrchestrator() });
    let principal: Principal | null = operator;
    const app = buildApp({
      logger: false,
      sessionResolver: async () => principal,
      staffChat: service,
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/staff/chat/message",
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { message: "connect customer rajshahi.jibon@gmail.com" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ kind: "otp_required" });
    expect(response.body).not.toContain("123456");

    principal = customer;
    const denied = await app.inject({
      method: "POST",
      url: "/v1/staff/chat/message",
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { message: "connect customer rajshahi.jibon@gmail.com" },
    });
    expect(denied.statusCode).toBe(403);

    await app.close();
  });
});
