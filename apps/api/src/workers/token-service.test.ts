import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ApiError } from "../http/errors.js";
import { WorkerTokenAdminService } from "./token-admin-service.js";
import { hashWorkerToken, WorkerTokenService, WORKER_TOKEN_FORMAT } from "./token-service.js";

const orgAId = "b1000000-0000-4000-8000-000000000001";
const shopAId = "b2000000-0000-4000-8000-000000000001";
const ownerAuthId = "b3000000-0000-4000-8000-000000000001";
const serviceRoleKey = "s".repeat(40);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFakeBackend() {
  const tokens: Array<Record<string, unknown>> = [];
  const requests: Array<{ method: string; url: string; body: string }> = [];
  let clock = new Date("2026-12-31T10:00:00.000Z");
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    const bodyText = typeof init.body === "string" ? init.body : "";
    requests.push({ method, url: url.toString(), body: bodyText });
    const body = bodyText.length > 0 ? (JSON.parse(bodyText) as Record<string, unknown>) : {};
    if (url.pathname === "/rest/v1/rpc/platform_current_super_admin") {
      const auth = new Headers(init.headers).get("authorization");
      if (auth === "Bearer owner-access-token") {
        return jsonResponse({ is_super_admin: true, auth_user_id: ownerAuthId });
      }
      return jsonResponse({ is_super_admin: false, auth_user_id: null });
    }
    if (url.pathname === "/rest/v1/shops") {
      const idFilter = url.searchParams.get("id");
      if (idFilter !== null && idFilter !== `eq.${shopAId}`) return jsonResponse([]);
      return jsonResponse([
        { id: shopAId, name: "Shop A", status: "active", organization_id: orgAId },
      ]);
    }
    if (url.pathname === "/rest/v1/organizations") {
      return jsonResponse([{ id: orgAId, name: "Org A" }]);
    }
    if (url.pathname === "/rest/v1/worker_tokens" && method === "GET") {
      let rows = [...tokens];
      const hashFilter = url.searchParams.get("token_hash");
      if (hashFilter?.startsWith("eq.")) {
        rows = rows.filter((row) => row.token_hash === hashFilter.slice(3));
      }
      const idFilter = url.searchParams.get("id");
      if (idFilter?.startsWith("eq.")) {
        rows = rows.filter((row) => row.id === idFilter.slice(3));
      }
      return jsonResponse(rows.map((row) => ({ ...row })));
    }
    if (url.pathname === "/rest/v1/worker_tokens" && method === "POST") {
      const row = {
        id: randomUUID(),
        created_at: clock.toISOString(),
        last_used_at: null,
        revoked_at: null,
        expires_at: null,
        ...body,
      };
      tokens.push(row);
      return jsonResponse([{ ...row }], 201);
    }
    if (url.pathname === "/rest/v1/worker_tokens" && method === "PATCH") {
      const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
      const updated: Array<Record<string, unknown>> = [];
      for (const row of tokens) {
        if (row.id !== id) continue;
        if (url.searchParams.get("revoked_at") === "is.null" && row.revoked_at !== null) continue;
        Object.assign(row, body);
        updated.push({ ...row });
      }
      const prefer = new Headers(init.headers).get("prefer") ?? "";
      return prefer.includes("return=representation")
        ? jsonResponse(updated)
        : new Response("", { status: 200 });
    }
    return jsonResponse({ message: "unhandled" }, 404);
  };
  return {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    tokens,
    requests,
    now: () => clock,
    advanceMs: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

function createServices(fake: ReturnType<typeof createFakeBackend>) {
  let byteCounter = 0;
  const admin = new WorkerTokenAdminService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey,
      fetchImpl: fake.fetchImpl,
    },
    now: fake.now,
    randomBytesImpl: () => {
      byteCounter += 1;
      return Buffer.alloc(32, byteCounter);
    },
  });
  const tokenService = new WorkerTokenService({
    supabase: {
      url: "https://project.supabase.test",
      serviceRoleKey,
      fetchImpl: fake.fetchImpl,
    },
    now: fake.now,
    lastUsedThrottleMs: 60_000,
  });
  return { admin, tokenService };
}

describe("worker token services", () => {
  it("resolves only the active Platform Super Admin and hides failures", async () => {
    const fake = createFakeBackend();
    const { admin } = createServices(fake);
    await expect(admin.resolveSuperAdmin("owner-access-token")).resolves.toEqual({
      authUserId: ownerAuthId,
    });
    await expect(admin.resolveSuperAdmin("operator-access-token")).resolves.toBeNull();
    await expect(admin.resolveSuperAdmin("")).resolves.toBeNull();
  });

  it("creates a fpw_ token, stores only its SHA-256 hash/prefix, and verifies it", async () => {
    const fake = createFakeBackend();
    const { admin, tokenService } = createServices(fake);
    const created = await admin.createToken({ shopId: shopAId, createdBy: ownerAuthId });
    expect(created.token).toMatch(WORKER_TOKEN_FORMAT);
    expect(created.record).toMatchObject({
      shopId: shopAId,
      prefix: created.token.slice(0, 12),
      active: true,
    });
    expect(fake.tokens).toHaveLength(1);
    expect(fake.tokens[0]).toMatchObject({
      token_hash: hashWorkerToken(created.token),
      token_prefix: created.token.slice(0, 12),
      organization_id: orgAId,
      created_by: ownerAuthId,
    });
    expect(JSON.stringify(fake.tokens)).not.toContain(created.token);
    expect(
      fake.requests.map((request) => `${request.url} ${request.body}`).join("\n"),
    ).not.toContain(created.token);

    const auth = await tokenService.authenticate(created.token);
    expect(auth).toEqual({
      kind: "db",
      tokenId: created.record.id,
      shopId: shopAId,
      organizationId: orgAId,
      workerId: null,
      tokenPrefix: created.token.slice(0, 12),
    });
    expect(await tokenService.authenticate("fpw_" + "x".repeat(43))).toBeNull();
    expect(await tokenService.authenticate("not-a-token")).toBeNull();
    expect(await tokenService.authenticate(created.token.slice(0, -1))).toBeNull();
  });

  it("throttles last_used_at updates instead of writing on every request", async () => {
    const fake = createFakeBackend();
    const { admin, tokenService } = createServices(fake);
    const created = await admin.createToken({ shopId: shopAId, createdBy: ownerAuthId });
    const patchCount = () =>
      fake.requests.filter(
        (request) => request.method === "PATCH" && request.url.includes("/rest/v1/worker_tokens"),
      ).length;
    const before = patchCount();
    await tokenService.authenticate(created.token);
    expect(patchCount()).toBe(before + 1);
    fake.advanceMs(30_000);
    await tokenService.authenticate(created.token);
    expect(patchCount()).toBe(before + 1);
    fake.advanceMs(31_000);
    await tokenService.authenticate(created.token);
    expect(patchCount()).toBe(before + 2);
    expect(fake.tokens[0]!.last_used_at).toBe("2026-12-31T10:01:01.000Z");
  });

  it("rejects revoked and expired tokens and rotates old->new correctly", async () => {
    const fake = createFakeBackend();
    const { admin, tokenService } = createServices(fake);
    const first = await admin.createToken({ shopId: shopAId, createdBy: ownerAuthId });
    const rotated = await admin.rotateToken({
      tokenId: first.record.id,
      createdBy: ownerAuthId,
    });
    expect(rotated.token).not.toBe(first.token);
    expect(await tokenService.authenticate(first.token)).toBeNull();
    expect(await tokenService.authenticate(rotated.token)).not.toBeNull();
    expect(fake.tokens.find((row) => row.id === first.record.id)?.revoked_at).toBe(
      "2026-12-31T10:00:00.000Z",
    );

    const revoked = await admin.revokeToken({
      tokenId: rotated.record.id,
      revokedBy: ownerAuthId,
    });
    expect(revoked.active).toBe(false);
    expect(await tokenService.authenticate(rotated.token)).toBeNull();
    const again = await admin.revokeToken({
      tokenId: rotated.record.id,
      revokedBy: ownerAuthId,
    });
    expect(again.revokedAt).toBe(revoked.revokedAt);

    const expiring = await admin.createToken({ shopId: shopAId, createdBy: ownerAuthId });
    const row = fake.tokens.find((candidate) => candidate.id === expiring.record.id);
    if (row !== undefined) row.expires_at = "2026-12-31T10:00:01.000Z";
    expect(await tokenService.authenticate(expiring.token)).not.toBeNull();
    fake.advanceMs(2_000);
    expect(await tokenService.authenticate(expiring.token)).toBeNull();
  });

  it("lists shops with token status but never exposes hashes or plain tokens", async () => {
    const fake = createFakeBackend();
    const { admin } = createServices(fake);
    const token = await admin.createToken({ shopId: shopAId, createdBy: ownerAuthId });
    const list = await admin.listShopsWithTokens();
    expect(list.shops).toHaveLength(1);
    expect(list.shops[0]).toMatchObject({
      id: shopAId,
      name: "Shop A",
      organizationId: orgAId,
      organizationName: "Org A",
      tokens: [{ id: token.record.id, prefix: token.record.prefix, active: true }],
    });
    const serialized = JSON.stringify(list);
    expect(serialized).not.toContain(token.token);
    expect(serialized).not.toContain("token_hash");
    expect(serialized).not.toContain(hashWorkerToken(token.token));
  });

  it("rejects invalid shop/token IDs with typed API errors", async () => {
    const fake = createFakeBackend();
    const { admin } = createServices(fake);
    await expect(
      admin.createToken({ shopId: "bad", createdBy: ownerAuthId }),
    ).rejects.toMatchObject({ code: "validation_error" });
    await expect(
      admin.createToken({
        shopId: "b2000000-0000-4000-8000-000000000099",
        createdBy: ownerAuthId,
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      admin.revokeToken({ tokenId: randomUUID(), revokedBy: ownerAuthId }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
