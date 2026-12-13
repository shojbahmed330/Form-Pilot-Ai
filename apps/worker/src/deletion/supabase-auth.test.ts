import { describe, expect, it } from "vitest";
import { asCustomerId } from "@formpilot/shared/domain-ids";
import { AuthAdminError, SupabaseAuthAdminAdapter } from "./supabase-auth.js";

const url = "https://project.supabase.co";
const serviceRoleKey = "test-service-role-key-0123456789abcdef";
const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");

describe("Supabase Auth admin adapter", () => {
  it("deletes a user with the service-role key only in headers", async () => {
    const requests: Array<{ url: string; method: string; headers: Headers }> = [];
    const adapter = new SupabaseAuthAdminAdapter({
      url,
      serviceRoleKey,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
          url: String(input),
          method: init?.method ?? "GET",
          headers: new Headers(init?.headers),
        });
        return new Response(null, { status: 204 });
      }) as typeof fetch,
    });

    expect(await adapter.deleteUser(customerId)).toBe("deleted");
    expect(requests[0]?.method).toBe("DELETE");
    expect(requests[0]?.url).toContain(`/auth/v1/admin/users/${customerId}`);
    expect(requests[0]?.url).not.toContain(serviceRoleKey);
    expect(requests[0]?.headers.get("apikey")).toBe(serviceRoleKey);
  });

  it("treats a missing Auth user as already absent", async () => {
    const adapter = new SupabaseAuthAdminAdapter({
      url,
      serviceRoleKey,
      fetchImpl: (async () => new Response(null, { status: 404 })) as typeof fetch,
    });

    expect(await adapter.deleteUser(customerId)).toBe("already_absent");
    expect(await adapter.isUserAbsent(customerId)).toBe(true);
  });

  it("reports a present Auth user", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ id: customerId }), { status: 200 })) as typeof fetch;
    const adapter = new SupabaseAuthAdminAdapter({ url, serviceRoleKey, fetchImpl });

    expect(await adapter.isUserAbsent(customerId)).toBe(false);
  });

  it("surfaces server errors instead of treating them as deletion", async () => {
    const fetchImpl = (async () => new Response(null, { status: 500 })) as typeof fetch;
    const adapter = new SupabaseAuthAdminAdapter({ url, serviceRoleKey, fetchImpl });

    await expect(adapter.deleteUser(customerId)).rejects.toBeInstanceOf(AuthAdminError);
  });
});
