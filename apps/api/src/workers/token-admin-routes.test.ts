import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { WorkerTokenAdminService } from "./token-admin-service.js";
import { WorkerTokenAdminService as WorkerTokenAdminServiceImpl } from "./token-admin-service.js";

const orgAId = "a1000000-0000-4000-8000-000000000001";
const shopAId = "a2000000-0000-4000-8000-000000000001";
const ownerAuthId = "a3000000-0000-4000-8000-000000000001";
const ownerToken = "owner-supabase-access-token";
const operatorToken = "operator-supabase-access-token";
const serviceRoleKey = "s".repeat(40);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFakeSupabase() {
  const tokens: Array<Record<string, unknown>> = [];
  const patchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers);
    const body =
      typeof init.body === "string" && init.body.trim().length > 0
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    if (url.pathname === "/rest/v1/rpc/platform_current_super_admin" && method === "POST") {
      const auth = headers.get("authorization");
      if (auth === `Bearer ${ownerToken}`) {
        return jsonResponse({ is_super_admin: true, auth_user_id: ownerAuthId });
      }
      return jsonResponse({ is_super_admin: false, auth_user_id: null });
    }
    if (url.pathname === "/rest/v1/shops" && method === "GET") {
      const idFilter = url.searchParams.get("id");
      if (idFilter !== null && idFilter !== `eq.${shopAId}`) return jsonResponse([]);
      return jsonResponse([
        { id: shopAId, name: "Shop A", status: "active", organization_id: orgAId },
      ]);
    }
    if (url.pathname === "/rest/v1/organizations" && method === "GET") {
      return jsonResponse([{ id: orgAId, name: "Org A" }]);
    }
    if (url.pathname === "/rest/v1/worker_tokens" && method === "GET") {
      const idFilter = url.searchParams.get("id");
      const rows = idFilter?.startsWith("eq.")
        ? tokens.filter((row) => row.id === idFilter.slice(3))
        : tokens;
      return jsonResponse(rows.map((row) => ({ ...row })));
    }
    if (url.pathname === "/rest/v1/worker_tokens" && method === "POST") {
      const row = {
        id: randomUUID(),
        created_at: "2026-12-31T10:00:00.000Z",
        last_used_at: null,
        revoked_at: null,
        expires_at: null,
        ...body,
      };
      tokens.push(row);
      return jsonResponse([row], 201);
    }
    if (url.pathname === "/rest/v1/worker_tokens" && method === "PATCH") {
      const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
      patchCalls.push({ url: url.toString(), body });
      const updated: Array<Record<string, unknown>> = [];
      for (const row of tokens) {
        if (row.id !== id) continue;
        if (url.searchParams.get("revoked_at") === "is.null" && row.revoked_at !== null) continue;
        Object.assign(row, body);
        updated.push({ ...row });
      }
      if ((headers.get("prefer") ?? "").includes("return=representation")) {
        return jsonResponse(updated);
      }
      return new Response("", { status: 200 });
    }
    return jsonResponse({ message: "unhandled" }, 404);
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, tokens, patchCalls };
}

function buildAdminService(fake: ReturnType<typeof createFakeSupabase>) {
  let counter = 0;
  return new WorkerTokenAdminServiceImpl({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey,
      fetchImpl: fake.fetchImpl,
    },
    now: () => new Date("2026-12-31T10:00:00.000Z"),
    randomBytesImpl: () => {
      counter += 1;
      return Buffer.alloc(32, counter);
    },
  });
}

function testApp(service: WorkerTokenAdminService) {
  return buildApp({ logger: false, workerTokenAdmin: service });
}

describe("Super Admin worker token routes", () => {
  const apps: Array<Awaited<ReturnType<typeof testApp>>> = [];
  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app !== undefined) await app.close();
    }
  });

  it("rejects non-Super-Admin callers for list/create/revoke/rotate", async () => {
    const fake = createFakeSupabase();
    const app = testApp(buildAdminService(fake));
    apps.push(app);

    const missing = await app.inject({
      method: "GET",
      url: "/v1/platform/worker-tokens",
    });
    expect(missing.statusCode).toBe(401);

    const nonAdminList = await app.inject({
      method: "GET",
      url: "/v1/platform/worker-tokens",
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(nonAdminList.statusCode).toBe(403);
    expect(nonAdminList.body).not.toContain(operatorToken);

    const create = await app.inject({
      method: "POST",
      url: "/v1/platform/worker-tokens",
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: { shopId: shopAId },
    });
    expect(create.statusCode).toBe(403);

    const revoke = await app.inject({
      method: "POST",
      url: `/v1/platform/worker-tokens/${randomUUID()}/revoke`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(revoke.statusCode).toBe(403);

    const rotate = await app.inject({
      method: "POST",
      url: `/v1/platform/worker-tokens/${randomUUID()}/rotate`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(rotate.statusCode).toBe(403);
    expect(fake.tokens).toHaveLength(0);
  });

  it("lets the Super Admin create, list, revoke and rotate tokens (plain token shown once)", async () => {
    const fake = createFakeSupabase();
    const app = testApp(buildAdminService(fake));
    apps.push(app);
    const auth = { authorization: `Bearer ${ownerToken}` };

    const created = await app.inject({
      method: "POST",
      url: "/v1/platform/worker-tokens",
      headers: auth,
      payload: { shopId: shopAId },
    });
    expect(created.statusCode).toBe(201);
    expect(created.headers["cache-control"]).toBe("no-store");
    const createdBody = created.json() as {
      token: string;
      record: { id: string; prefix: string; active: boolean; shopId: string };
    };
    expect(createdBody.token).toMatch(/^fpw_[A-Za-z0-9_-]{43}$/);
    expect(createdBody.record).toMatchObject({
      shopId: shopAId,
      prefix: createdBody.token.slice(0, 12),
      active: true,
    });

    // Plain token is never stored in the database.
    expect(JSON.stringify(fake.tokens)).not.toContain(createdBody.token);
    expect(fake.tokens[0]).toMatchObject({
      shop_id: shopAId,
      organization_id: orgAId,
      created_by: ownerAuthId,
    });

    const listed = await app.inject({
      method: "GET",
      url: "/v1/platform/worker-tokens",
      headers: auth,
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.headers["cache-control"]).toBe("no-store");
    expect(listed.body).not.toContain(createdBody.token);
    expect(listed.body).not.toContain("token_hash");
    expect(listed.json()).toMatchObject({
      shops: [
        {
          id: shopAId,
          organizationName: "Org A",
          tokens: [
            {
              id: createdBody.record.id,
              prefix: createdBody.record.prefix,
              active: true,
            },
          ],
        },
      ],
    });

    const invalidShop = await app.inject({
      method: "POST",
      url: "/v1/platform/worker-tokens",
      headers: auth,
      payload: { shopId: "not-a-uuid" },
    });
    expect(invalidShop.statusCode).toBe(400);

    const rotated = await app.inject({
      method: "POST",
      url: `/v1/platform/worker-tokens/${createdBody.record.id}/rotate`,
      headers: auth,
    });
    expect(rotated.statusCode).toBe(200);
    const rotatedBody = rotated.json() as { token: string; record: { id: string } };
    expect(rotatedBody.token).toMatch(/^fpw_[A-Za-z0-9_-]{43}$/);
    expect(rotatedBody.token).not.toBe(createdBody.token);
    expect(rotatedBody.record.id).not.toBe(createdBody.record.id);
    expect(fake.tokens.find((row) => row.id === createdBody.record.id)?.revoked_at).toBe(
      "2026-12-31T10:00:00.000Z",
    );

    const revoke = await app.inject({
      method: "POST",
      url: `/v1/platform/worker-tokens/${rotatedBody.record.id}/revoke`,
      headers: auth,
    });
    expect(revoke.statusCode).toBe(200);
    expect(revoke.json()).toMatchObject({
      record: { id: rotatedBody.record.id, active: false },
    });
    expect(revoke.body).not.toContain(rotatedBody.token);

    const missingToken = await app.inject({
      method: "POST",
      url: `/v1/platform/worker-tokens/${randomUUID()}/revoke`,
      headers: auth,
    });
    expect(missingToken.statusCode).toBe(404);
  });
});
