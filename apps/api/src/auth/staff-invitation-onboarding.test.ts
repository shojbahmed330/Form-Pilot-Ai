import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { StaffInvitationOnboardingService } from "./staff-invitation-onboarding.js";

const supabaseUrl = "https://project.supabase.test";
const serviceRoleKey = "s".repeat(40);
const token = "c".repeat(64);
const tokenHash = createHash("sha256").update(token).digest("hex");
const invitationId = "11111111-1111-4111-8111-111111111111";
const organizationId = "22222222-2222-4222-8222-222222222222";
const newUserId = "33333333-3333-4333-8333-333333333333";
const memberId = "44444444-4444-4444-8444-444444444444";
const now = () => new Date("2026-12-29T10:00:00.000Z");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type FakeOptions = {
  invitationStatus?: string;
  expiresAt?: string;
  existingAccount?: boolean;
  acceptFailure?: string;
};

function createFakeBackend(options: FakeOptions = {}) {
  const calls: Array<{
    method: string;
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }> = [];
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

    if (url.pathname === "/rest/v1/organization_invitations" && method === "GET") {
      if (url.searchParams.get("token_hash") === `eq.${tokenHash}`) {
        return jsonResponse([
          {
            id: invitationId,
            organization_id: organizationId,
            email: "new.owner@example.test",
            role: "owner",
            status: options.invitationStatus ?? "pending",
            expires_at: options.expiresAt ?? "2027-01-05T10:00:00.000Z",
          },
        ]);
      }
      return jsonResponse([]);
    }
    if (url.pathname === "/rest/v1/organization_invitations" && method === "PATCH") {
      return new Response("", { status: 200 });
    }
    if (url.pathname === "/rest/v1/organizations" && method === "GET") {
      return jsonResponse([{ name: "Sold Shop" }]);
    }
    if (url.pathname === "/auth/v1/admin/users" && method === "POST") {
      if (options.existingAccount === true) {
        return jsonResponse(
          { msg: "A user with this email address has already been registered" },
          422,
        );
      }
      return jsonResponse({ id: newUserId, email: body.email }, 201);
    }
    if (url.pathname === `/auth/v1/admin/users/${newUserId}` && method === "DELETE") {
      return new Response("", { status: 200 });
    }
    if (url.pathname === "/auth/v1/token" && method === "POST") {
      if (body.email !== "new.owner@example.test" || body.password !== "Synthetic-Password-123") {
        return jsonResponse({ error: "invalid_grant" }, 400);
      }
      return jsonResponse({ access_token: "user-access-token", token_type: "bearer" });
    }
    if (url.pathname === "/rest/v1/rpc/staff_accept_invitation" && method === "POST") {
      if (options.acceptFailure !== undefined) {
        return jsonResponse({ message: options.acceptFailure }, 400);
      }
      return jsonResponse({ member_id: memberId, organization_id: organizationId, role: "owner" });
    }
    return jsonResponse({ message: `unhandled ${method} ${url.pathname}` }, 404);
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

function createService(fake: ReturnType<typeof createFakeBackend>) {
  return new StaffInvitationOnboardingService({
    supabase: { url: supabaseUrl, serviceRoleKey, fetchImpl: fake.fetchImpl },
    now,
  });
}

describe("staff invitation onboarding", () => {
  it("inspects a pending invitation without exposing sensitive fields", async () => {
    const fake = createFakeBackend();
    const service = createService(fake);

    await expect(service.inspectInvitation(token)).resolves.toEqual({
      email: "new.owner@example.test",
      role: "owner",
      organizationName: "Sold Shop",
      expiresAt: "2027-01-05T10:00:00.000Z",
    });
    await expect(service.inspectInvitation("not-a-token")).rejects.toMatchObject({
      code: "validation_error",
    });
    await expect(service.inspectInvitation("d".repeat(64))).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("rejects accepted, revoked and expired invitations", async () => {
    const accepted = createService(createFakeBackend({ invitationStatus: "accepted" }));
    await expect(accepted.inspectInvitation(token)).rejects.toMatchObject({
      code: "conflict",
      message: "This invitation was already accepted.",
    });

    const expiredFake = createFakeBackend({ expiresAt: "2026-12-28T10:00:00.000Z" });
    const expired = createService(expiredFake);
    await expect(expired.inspectInvitation(token)).rejects.toMatchObject({
      code: "conflict",
      message: "This invitation has expired.",
    });
    expect(
      expiredFake.calls.some(
        (call) =>
          call.method === "PATCH" &&
          call.url.startsWith("/rest/v1/organization_invitations") &&
          call.body.status === "expired",
      ),
    ).toBe(true);
  });

  it("creates an invited staff account, signs in as that user and accepts the invitation", async () => {
    const fake = createFakeBackend();
    const service = createService(fake);

    const result = await service.acceptNewAccount({
      token,
      fullName: "New Shop Owner",
      password: "Synthetic-Password-123",
    });

    expect(result).toEqual({
      email: "new.owner@example.test",
      organizationId,
      organizationName: "Sold Shop",
      role: "owner",
      memberId,
    });

    const createUser = fake.calls.find(
      (call) => call.url === "/auth/v1/admin/users" && call.method === "POST",
    );
    expect(createUser?.body).toMatchObject({
      email: "new.owner@example.test",
      password: "Synthetic-Password-123",
      email_confirm: true,
      app_metadata: { role: "owner", account_type: "staff" },
      user_metadata: { full_name: "New Shop Owner", account_type: "staff" },
    });

    const signIn = fake.calls.find((call) =>
      call.url.startsWith("/auth/v1/token?grant_type=password"),
    );
    expect(signIn?.body).toEqual({
      email: "new.owner@example.test",
      password: "Synthetic-Password-123",
    });

    const accept = fake.calls.find((call) => call.url === "/rest/v1/rpc/staff_accept_invitation");
    expect(accept?.headers.authorization).toBe("Bearer user-access-token");
    expect(accept?.headers.apikey).toBe(serviceRoleKey);
    expect(accept?.body).toEqual({ p_token: token });
  });

  it("returns conflict for an existing account and never creates another auth user", async () => {
    const fake = createFakeBackend({ existingAccount: true });
    const service = createService(fake);

    await expect(
      service.acceptNewAccount({
        token,
        fullName: "New Shop Owner",
        password: "Synthetic-Password-123",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(fake.calls.some((call) => call.url.startsWith("/auth/v1/token"))).toBe(false);
    expect(fake.calls.some((call) => call.url.includes("/rpc/staff_accept_invitation"))).toBe(
      false,
    );
  });

  it("deletes the newly created auth user when accepting the invitation fails", async () => {
    const fake = createFakeBackend({ acceptFailure: "invitation_email_mismatch" });
    const service = createService(fake);

    await expect(
      service.acceptNewAccount({
        token,
        fullName: "New Shop Owner",
        password: "Synthetic-Password-123",
      }),
    ).rejects.toMatchObject({
      code: "conflict",
      message: "Invitation email does not match the account email.",
    });
    expect(
      fake.calls.some(
        (call) => call.method === "DELETE" && call.url === `/auth/v1/admin/users/${newUserId}`,
      ),
    ).toBe(true);
  });

  it("exposes public inspect/accept routes through the API app", async () => {
    const fake = createFakeBackend();
    const service = createService(fake);
    const app = buildApp({
      logger: false,
      staffInvitationOnboarding: service,
    });

    const inspected = await app.inject({
      method: "POST",
      url: "/v1/staff/invitations/inspect",
      payload: { token },
    });
    expect(inspected.statusCode).toBe(200);
    expect(inspected.json()).toMatchObject({
      ok: true,
      invitation: {
        email: "new.owner@example.test",
        role: "owner",
        organizationName: "Sold Shop",
      },
    });
    expect(inspected.body).not.toContain(tokenHash);

    const accepted = await app.inject({
      method: "POST",
      url: "/v1/staff/invitations/accept",
      payload: {
        token,
        fullName: "New Shop Owner",
        password: "Synthetic-Password-123",
      },
    });
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json()).toMatchObject({
      ok: true,
      email: "new.owner@example.test",
      organizationName: "Sold Shop",
      role: "owner",
    });

    const invalid = await app.inject({
      method: "POST",
      url: "/v1/staff/invitations/inspect",
      payload: { token: "bad" },
    });
    expect(invalid.statusCode).toBe(400);

    await app.close();
  });
});
