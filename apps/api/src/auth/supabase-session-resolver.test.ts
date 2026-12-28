import { describe, expect, it, vi } from "vitest";
import {
  createSupabaseSessionResolver,
  loadSupabaseSessionResolver,
} from "./supabase-session-resolver.js";

const authUserId = "11111111-1111-4111-8111-111111111111";
const memberId = "22222222-2222-4222-8222-222222222222";
const tenantId = "33333333-3333-4333-8333-333333333333";
const customerId = "44444444-4444-4444-8444-444444444444";
const vaultOrganizationId = "00000000-0000-4000-8000-000000000001";
const serviceKey = "synthetic-service-role-key-not-real-123456";
const userToken = "synthetic-user-access-token";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function request(authorization: string | undefined = `Bearer ${userToken}`) {
  return { headers: authorization === undefined ? {} : { authorization } };
}

describe("SupabaseSessionResolver", () => {
  it("resolves active staff membership to a staff principal with member ID and tenant", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);

      if (url.endsWith("/auth/v1/user")) {
        return jsonResponse({ id: authUserId, email: "staff@example.test" });
      }
      if (url.includes("/rest/v1/organization_members?")) {
        return jsonResponse([
          { id: memberId, organization_id: tenantId, role: "operator", status: "active" },
        ]);
      }
      if (url.includes("/rest/v1/organizations?")) {
        return jsonResponse([{ id: tenantId, status: "active" }]);
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const resolver = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(resolver(request())).resolves.toEqual({
      type: "staff",
      userId: authUserId,
      memberId,
      tenantId,
      role: "operator",
    });

    const authCall = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(authCall[0]).toBe("https://project.supabase.test/auth/v1/user");
    const authHeaders = authCall[1].headers as Headers;
    expect(authHeaders.get("authorization")).toBe(`Bearer ${userToken}`);
    expect(authHeaders.get("apikey")).toBe(serviceKey);

    const restCall = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(restCall[0]).not.toContain(serviceKey);
    expect(restCall[0]).not.toContain(userToken);
    expect((restCall[1].headers as Headers).get("authorization")).toBe(`Bearer ${serviceKey}`);
  });

  it("falls through to an active customer identity and active shop link", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);

      if (url.endsWith("/auth/v1/user")) {
        return jsonResponse({ id: authUserId });
      }
      if (url.includes("/rest/v1/organization_members?")) {
        return jsonResponse([]);
      }
      if (url.includes("/rest/v1/customer_auth_identities?")) {
        return jsonResponse([{ customer_id: customerId }]);
      }
      if (url.includes("/rest/v1/customer_identities?")) {
        return jsonResponse([{ id: customerId, status: "active" }]);
      }
      if (url.includes("/rest/v1/shop_customer_links?")) {
        return jsonResponse([{ tenant_id: tenantId }]);
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const resolver = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(resolver(request())).resolves.toEqual({
      type: "customer",
      userId: authUserId,
      tenantId,
      customerId,
    });
  });

  it("resolves an active customer without a shop link into the personal-vault tenant", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);

      if (url.endsWith("/auth/v1/user")) {
        return jsonResponse({ id: authUserId });
      }
      if (url.includes("/rest/v1/organization_members?")) {
        return jsonResponse([]);
      }
      if (url.includes("/rest/v1/customer_auth_identities?")) {
        return jsonResponse([{ customer_id: customerId }]);
      }
      if (url.includes("/rest/v1/customer_identities?")) {
        return jsonResponse([{ id: customerId, status: "active" }]);
      }
      if (url.includes("/rest/v1/shop_customer_links?")) {
        return jsonResponse([]);
      }
      if (url.endsWith("/rest/v1/rpc/customer_vault_organization_id")) {
        return jsonResponse(vaultOrganizationId);
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const resolver = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(resolver(request())).resolves.toEqual({
      type: "customer",
      userId: authUserId,
      tenantId: vaultOrganizationId,
      customerId,
    });
  });

  it("rejects missing/malformed tokens without calling Supabase", async () => {
    const fetchImpl = vi.fn();
    const resolver = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(resolver({ headers: {} })).resolves.toBeNull();
    await expect(resolver(request("Basic abc"))).resolves.toBeNull();
    await expect(resolver(request("Bearer "))).resolves.toBeNull();
    await expect(resolver(request("Bearer token with spaces"))).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails closed for rejected auth tokens, suspended membership/org, unlinked customers, and service errors", async () => {
    const rejected = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: (async () => jsonResponse({ message: "invalid JWT" }, 401)) as typeof fetch,
    });
    await expect(rejected(request())).resolves.toBeNull();

    const suspended = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/auth/v1/user")) return jsonResponse({ id: authUserId });
        if (url.includes("/rest/v1/organization_members?")) {
          return jsonResponse([
            { id: memberId, organization_id: tenantId, role: "owner", status: "active" },
          ]);
        }
        if (url.includes("/rest/v1/organizations?")) return jsonResponse([]);
        throw new Error("customer lookup must not run for suspended staff org");
      }) as typeof fetch,
    });
    await expect(suspended(request())).resolves.toBeNull();

    const unlinked = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/auth/v1/user")) return jsonResponse({ id: authUserId });
        if (url.includes("/rest/v1/organization_members?")) return jsonResponse([]);
        if (url.includes("/rest/v1/customer_auth_identities?")) return jsonResponse([]);
        throw new Error(`Unexpected URL ${url}`);
      }) as typeof fetch,
    });
    await expect(unlinked(request())).resolves.toBeNull();

    const customerWithoutShop = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/auth/v1/user")) return jsonResponse({ id: authUserId });
        if (url.includes("/rest/v1/organization_members?")) return jsonResponse([]);
        if (url.includes("/rest/v1/customer_auth_identities?")) {
          return jsonResponse([{ customer_id: customerId }]);
        }
        if (url.includes("/rest/v1/customer_identities?")) {
          return jsonResponse([{ id: customerId, status: "active" }]);
        }
        if (url.includes("/rest/v1/shop_customer_links?")) return jsonResponse([]);
        if (url.endsWith("/rest/v1/rpc/customer_vault_organization_id")) {
          return jsonResponse(null);
        }
        throw new Error(`Unexpected URL ${url}`);
      }) as typeof fetch,
    });
    await expect(customerWithoutShop(request())).resolves.toBeNull();

    const networkFailure = createSupabaseSessionResolver({
      url: "https://project.supabase.test",
      serviceRoleKey: serviceKey,
      fetchImpl: (async () => {
        throw new Error(`network failed ${serviceKey}`);
      }) as unknown as typeof fetch,
    });
    await expect(networkFailure(request())).resolves.toBeNull();
  });

  it("loads all-or-nothing from environment without exposing partial configuration", () => {
    expect(loadSupabaseSessionResolver({})).toBeUndefined();
    expect(() =>
      loadSupabaseSessionResolver({ SUPABASE_URL: "https://project.supabase.test" }),
    ).toThrow(/together/i);
    expect(() => loadSupabaseSessionResolver({ SUPABASE_SERVICE_ROLE_KEY: serviceKey })).toThrow(
      /together/i,
    );
    expect(
      loadSupabaseSessionResolver({
        SUPABASE_URL: "https://project.supabase.test",
        SUPABASE_SERVICE_ROLE_KEY: serviceKey,
      }),
    ).toBeTypeOf("function");
    expect(() =>
      loadSupabaseSessionResolver({
        SUPABASE_URL: "http://project.supabase.test",
        SUPABASE_SERVICE_ROLE_KEY: serviceKey,
      }),
    ).toThrow(/HTTPS/i);
  });
});
