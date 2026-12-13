import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { asCustomerId } from "@formpilot/shared/domain-ids";
import { SupabaseAuthAdminAdapter } from "./supabase-auth.js";
import { SupabaseCustomerDataStore } from "./supabase-database.js";
import { SupabaseStorageAdapter } from "./supabase-storage.js";

const localUrl = process.env.SUPABASE_LOCAL_URL;
const serviceRoleKey = process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY;
const anonKey = process.env.SUPABASE_LOCAL_ANON_KEY;
const canRunLocal = Boolean(localUrl && serviceRoleKey && anonKey);

/**
 * These tests run only against a disposable local Supabase stack. They are
 * skipped in normal CI where no local service keys are configured. No key is
 * written to a file or printed.
 */
describe.skipIf(!canRunLocal)("local Supabase Storage/Auth/database integration", () => {
  const baseUrl = localUrl ?? "";
  const serviceKey = serviceRoleKey ?? "";
  const publicKey = anonKey ?? "";

  function serviceHeaders(): Headers {
    const headers = new Headers();
    headers.set("apikey", serviceKey);
    headers.set("Authorization", `Bearer ${serviceKey}`);
    return headers;
  }

  async function request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = serviceHeaders();
    const provided = new Headers(init.headers);

    provided.forEach((value, key) => headers.set(key, value));

    return fetch(`${baseUrl}${path}`, { ...init, headers });
  }

  it("creates, lists, uploads, and deletes real Storage objects", async () => {
    const bucket = `deletion-it-${Date.now()}`;
    const customerId = randomUUID();
    const otherCustomerId = randomUUID();
    const objectRoot = `customers/${customerId}`;
    const otherRoot = `customers/${otherCustomerId}`;

    const create = await request("/storage/v1/bucket", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: bucket, name: bucket, public: false }),
    });
    expect([200, 201, 409]).toContain(create.status);

    async function upload(path: string, body: string): Promise<void> {
      const response = await request(`/storage/v1/object/${bucket}/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/pdf",
          "x-upsert": "true",
        },
        body,
      });
      expect(response.ok).toBe(true);
    }

    await upload(`${objectRoot}/passport.pdf`, "synthetic passport");
    await upload(`${objectRoot}/nested/2026/proof.pdf`, "synthetic proof");
    await upload(`${otherRoot}/keep.pdf`, "other customer");

    const storage = new SupabaseStorageAdapter({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });

    expect(await storage.getBucketVersioning(bucket)).toBe("disabled");

    const firstPage = await storage.list({
      bucket,
      prefix: `${objectRoot}/`,
      limit: 1,
    });
    expect(firstPage.entries.length).toBe(1);
    expect(firstPage.nextCursor).toBeDefined();

    const secondPage = await storage.list({
      bucket,
      prefix: `${objectRoot}/`,
      ...(firstPage.nextCursor === undefined ? {} : { cursor: firstPage.nextCursor }),
      limit: 1,
    });
    const paths = [...firstPage.entries, ...secondPage.entries].map((entry) => entry.path);
    expect(paths).toContain(`${objectRoot}/passport.pdf`);
    expect(paths).toContain(`${objectRoot}/nested`);

    const removed = await storage.remove({
      bucket,
      paths: [`${objectRoot}/passport.pdf`, `${objectRoot}/nested/2026/proof.pdf`],
    });
    expect(
      removed.every((result) => result.status === "deleted" || result.status === "absent"),
    ).toBe(true);
    expect(await storage.exists({ bucket, path: `${objectRoot}/passport.pdf` })).toBe(false);
    expect(await storage.exists({ bucket, path: `${objectRoot}/nested/2026/proof.pdf` })).toBe(
      false,
    );
    expect(await storage.exists({ bucket, path: `${otherRoot}/keep.pdf` })).toBe(true);

    const missing = await storage.remove({
      bucket,
      paths: [`${objectRoot}/already-missing.pdf`],
    });
    expect(missing).toHaveLength(1);
    expect(["deleted", "absent"]).toContain(missing[0]?.status);

    await request(`/storage/v1/object/${bucket}/${otherRoot}/keep.pdf`, {
      method: "DELETE",
    });
    const deleteBucket = await request(`/storage/v1/bucket/${bucket}`, { method: "DELETE" });
    expect([200, 204, 404]).toContain(deleteBucket.status);
  }, 60_000);

  it("deletes a synthetic Auth user and invalidates its refresh token", async () => {
    const email = `deletion-${Date.now()}@example.test`;
    const password = `Synthetic-${randomUUID()}`;
    const create = await request("/auth/v1/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
      }),
    });
    expect(create.status).toBe(200);
    const created = (await create.json()) as { id?: string };
    expect(created.id).toBeDefined();
    const userId = asCustomerId(created.id ?? "");

    const signIn = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: publicKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    });
    expect(signIn.status).toBe(200);
    const session = (await signIn.json()) as { refresh_token?: string };
    expect(session.refresh_token).toBeDefined();

    const auth = new SupabaseAuthAdminAdapter({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });
    expect(await auth.deleteUser(userId)).toBe("deleted");
    expect(await auth.isUserAbsent(userId)).toBe(true);

    const refresh = await fetch(`${baseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: {
        apikey: publicKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    expect(refresh.ok).toBe(false);
  }, 60_000);

  it("revokes, purges, and verifies a real customer through the trusted RPCs", async () => {
    const customerId = randomUUID();
    const linkId = randomUUID();
    const grantId = randomUUID();
    const tenantId = randomUUID();
    const shopId = randomUUID();

    const identity = await request("/rest/v1/customer_identities", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ id: customerId, status: "active" }),
    });
    expect(identity.ok).toBe(true);

    const link = await request("/rest/v1/shop_customer_links", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        id: linkId,
        customer_id: customerId,
        tenant_id: tenantId,
        shop_id: shopId,
        status: "active",
      }),
    });
    expect(link.ok).toBe(true);

    const grant = await request("/rest/v1/shop_access_grants", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        id: grantId,
        customer_id: customerId,
        tenant_id: tenantId,
        shop_id: shopId,
        purposes: ["profile.read"],
        status: "active",
      }),
    });
    expect(grant.ok).toBe(true);

    const database = new SupabaseCustomerDataStore({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });
    const customer = asCustomerId(customerId);

    expect(await database.verifyNoCustomerData(customer)).toMatchObject({
      identities: 1,
      links: 1,
      grants: 1,
      total: 3,
    });

    const revoked = await database.revokeShopAccess(customer);
    expect(revoked).toEqual({ revokedGrants: 1, closedLinks: 1 });

    const purged = await database.purgeCustomerData(customer);
    expect(purged).toMatchObject({
      identities: 1,
      links: 1,
      grants: 1,
    });

    expect((await database.verifyNoCustomerData(customer)).total).toBe(0);
  }, 60_000);
});
