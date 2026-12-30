import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import { WorkerAuthRateLimiter } from "./auth-rate-limit.js";
import { createJobTokenIssuer, parseEd25519PrivateKeyPem } from "./job-token-issuer.js";
import type { WorkerApiService } from "./service.js";
import type { WorkerRouteDeps } from "./routes.js";
import type { DbWorkerTokenAuth } from "./token-service.js";

const orgAId = "c1000000-0000-4000-8000-000000000001";
const orgBId = "c1000000-0000-4000-8000-000000000002";
const shopAId = "c2000000-0000-4000-8000-000000000001";
const jobId = "c3000000-0000-4000-8000-000000000001";
const customerId = "c4000000-0000-4000-8000-000000000001";
const applicationId = "c5000000-0000-4000-8000-000000000001";
const snapshotId = "c6000000-0000-4000-8000-000000000001";
const integrationId = "c7000000-0000-4000-8000-000000000001";
const leaseId = "c8000000-0000-4000-8000-000000000001";
const DB_TOKEN = "fpw_" + "d".repeat(43);
const LEGACY_TOKEN = "legacy-worker-token-0123456789abcdef";
const LEGACY_EXTRA = "legacy-extra-token-0123456789abcdef";

const dbAuth: DbWorkerTokenAuth = {
  kind: "db",
  tokenId: "c9000000-0000-4000-8000-000000000001",
  shopId: shopAId,
  organizationId: orgAId,
  workerId: null,
  tokenPrefix: DB_TOKEN.slice(0, 12),
};

function realIssuer() {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  return createJobTokenIssuer({
    privateKey: parseEd25519PrivateKeyPem(pem),
    kid: "test-key-1",
    ttlSeconds: 300,
    now: () => new Date("2026-12-31T10:00:00.000Z"),
  });
}

function signJobToken(
  issuer: ReturnType<typeof realIssuer>,
  overrides: { tenantId?: string; jobId?: string } = {},
) {
  return issuer.sign({
    jobId: overrides.jobId ?? jobId,
    tenantId: overrides.tenantId ?? orgBId,
    customerId,
    applicationId,
    jobType: "submit",
    scope: "submission.execute",
    workerPool: "browser",
    attempt: 1,
    authorizationVersion: 1,
    workerId: "shop-pc-1",
    instanceId: "pc-1",
    leaseId,
    snapshotId,
    snapshotHash: "a".repeat(64),
    integrationId,
  }).token;
}

function createHarness(
  options: {
    tokenService?: WorkerRouteDeps["tokenService"];
    legacyWorkerTokensEnabled?: boolean;
    authRateLimiter?: WorkerAuthRateLimiter;
  } = {},
) {
  const claim = vi.fn(async () => null);
  const loadContext = vi.fn(async () => ({ tenantId: orgAId }));
  const loadBrowserBundle = vi.fn(async () => ({
    integrationRevisionId: "rev-1",
    integrationSpec: {},
    idempotencyKey: "key",
    fields: [],
    documents: [],
  }));
  const revokeJob = vi.fn(async () => ({ authorizationVersion: 2 }));
  const heartbeat = vi.fn(async (lease: unknown) => lease);
  const complete = vi.fn(async () => undefined);
  const fail = vi.fn(async () => undefined);
  const cancel = vi.fn(async () => undefined);
  const aiClaim = vi.fn(async () => null);
  const service = {
    claim,
    loadContext,
    loadBrowserBundle,
    revokeJob,
    heartbeat,
    complete,
    fail,
    cancel,
    ai: { claim: aiClaim },
  } as unknown as WorkerApiService;
  const issuer = realIssuer();
  const workerApi: WorkerRouteDeps = {
    service,
    issuer,
    workerApiToken: LEGACY_TOKEN,
    workerApiTokens: [LEGACY_EXTRA],
    ...(options.tokenService === undefined
      ? {
          tokenService: {
            authenticate: async (token: string) => (token === DB_TOKEN ? dbAuth : null),
          },
        }
      : { tokenService: options.tokenService }),
    ...(options.legacyWorkerTokensEnabled === undefined
      ? {}
      : { legacyWorkerTokensEnabled: options.legacyWorkerTokensEnabled }),
    ...(options.authRateLimiter === undefined ? {} : { authRateLimiter: options.authRateLimiter }),
  };
  const app = buildApp({ logger: false, workerApi });
  return {
    app,
    issuer,
    spies: {
      claim,
      loadContext,
      loadBrowserBundle,
      revokeJob,
      heartbeat,
      complete,
      fail,
      cancel,
      aiClaim,
    },
  };
}

describe("worker route authentication, legacy tokens and shop scope", () => {
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app !== undefined) await app.close();
    }
  });

  it("accepts a database token for its own organization and passes the scope to claim", async () => {
    const harness = createHarness();
    apps.push(harness.app);
    const response = await harness.app.inject({
      method: "POST",
      url: "/internal/v1/workers/claim",
      headers: { authorization: `Bearer ${DB_TOKEN}` },
      payload: { workerId: "shop-pc-1", pool: "browser", instanceId: "pc-1", version: "0.1.0" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ job: null });
    expect(harness.spies.claim).toHaveBeenCalledWith(
      { workerId: "shop-pc-1", pool: "browser", instanceId: "pc-1", version: "0.1.0" },
      { organizationId: orgAId },
    );

    // Database tokens cannot use AI worker routes; legacy env tokens still can.
    const aiWithDb = await harness.app.inject({
      method: "POST",
      url: "/internal/v1/workers/ai/claim",
      headers: { authorization: `Bearer ${DB_TOKEN}` },
      payload: { workerId: "ai-1", pool: "ai", instanceId: "ai-pc", version: "0.1.0" },
    });
    expect(aiWithDb.statusCode).toBe(403);
    expect(harness.spies.aiClaim).not.toHaveBeenCalled();

    const aiWithLegacy = await harness.app.inject({
      method: "POST",
      url: "/internal/v1/workers/ai/claim",
      headers: { authorization: `Bearer ${LEGACY_TOKEN}` },
      payload: { workerId: "ai-1", pool: "ai", instanceId: "ai-pc", version: "0.1.0" },
    });
    expect(aiWithLegacy.statusCode).toBe(200);
    expect(harness.spies.aiClaim).toHaveBeenCalledTimes(1);
  });

  it("blocks a database token from another shop's organization context, bundle and job revoke", async () => {
    const harness = createHarness();
    apps.push(harness.app);
    const dbHeaders = { authorization: `Bearer ${DB_TOKEN}` };

    const otherContext = await harness.app.inject({
      method: "POST",
      url: "/internal/v1/workers/context",
      headers: dbHeaders,
      payload: {
        jobId,
        tenantId: orgBId,
        workerId: "shop-pc-1",
        instanceId: "pc-1",
        leaseId,
      },
    });
    expect(otherContext.statusCode).toBe(403);
    expect(harness.spies.loadContext).not.toHaveBeenCalled();

    const ownContext = await harness.app.inject({
      method: "POST",
      url: "/internal/v1/workers/context",
      headers: dbHeaders,
      payload: {
        jobId,
        tenantId: orgAId,
        workerId: "shop-pc-1",
        instanceId: "pc-1",
        leaseId,
      },
    });
    expect(ownContext.statusCode).toBe(200);
    expect(harness.spies.loadContext).toHaveBeenCalledWith(
      { jobId, tenantId: orgAId, workerId: "shop-pc-1", instanceId: "pc-1", leaseId },
      orgAId,
    );

    const otherBundle = await harness.app.inject({
      method: "POST",
      url: "/internal/v1/workers/bundle",
      headers: {
        ...dbHeaders,
        "x-worker-job-token": signJobToken(harness.issuer, { tenantId: orgBId }),
      },
      payload: {
        tenantId: orgBId,
        customerId,
        applicationId,
        jobId,
        snapshotId,
        snapshotHash: "a".repeat(64),
        integrationId,
      },
    });
    expect(otherBundle.statusCode).toBe(403);
    expect(harness.spies.loadBrowserBundle).not.toHaveBeenCalled();

    const ownBundle = await harness.app.inject({
      method: "POST",
      url: "/internal/v1/workers/bundle",
      headers: {
        ...dbHeaders,
        "x-worker-job-token": signJobToken(harness.issuer, { tenantId: orgAId }),
      },
      payload: {
        tenantId: orgAId,
        customerId,
        applicationId,
        jobId,
        snapshotId,
        snapshotHash: "a".repeat(64),
        integrationId,
      },
    });
    expect(ownBundle.statusCode).toBe(200);
    expect(harness.spies.loadBrowserBundle).toHaveBeenCalledTimes(1);

    const revoke = await harness.app.inject({
      method: "POST",
      url: `/internal/v1/workers/jobs/${jobId}/revoke`,
      headers: dbHeaders,
      payload: { reason: "operator_cancelled" },
    });
    expect(revoke.statusCode).toBe(200);
    expect(harness.spies.revokeJob).toHaveBeenCalledWith(jobId, "operator_cancelled", orgAId);
  });

  it("keeps primary and extra legacy env tokens working, and can disable legacy tokens", async () => {
    const enabled = createHarness();
    apps.push(enabled.app);
    for (const token of [LEGACY_TOKEN, LEGACY_EXTRA]) {
      const response = await enabled.app.inject({
        method: "GET",
        url: "/internal/v1/workers/jwks",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.statusCode).toBe(200);
    }

    const disabled = createHarness({ legacyWorkerTokensEnabled: false });
    apps.push(disabled.app);
    for (const token of [LEGACY_TOKEN, LEGACY_EXTRA]) {
      const response = await disabled.app.inject({
        method: "GET",
        url: "/internal/v1/workers/jwks",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.statusCode).toBe(401);
    }
    const dbStillWorks = await disabled.app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: { authorization: `Bearer ${DB_TOKEN}` },
    });
    expect(dbStillWorks.statusCode).toBe(200);
  });

  it("returns 401 for missing/invalid/revoked tokens without leaking them, and rate-limits brute force", async () => {
    let nowMs = Date.parse("2026-12-31T10:00:00.000Z");
    const limiter = new WorkerAuthRateLimiter({
      maxFailures: 2,
      windowMs: 60_000,
      blockMs: 1_000,
      now: () => new Date(nowMs),
    });
    const harness = createHarness({ authRateLimiter: limiter });
    apps.push(harness.app);

    const missing = await harness.app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
    });
    expect(missing.statusCode).toBe(401);

    const revokedToken = "fpw_" + "r".repeat(43);
    const revoked = await harness.app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: { authorization: `Bearer ${revokedToken}` },
    });
    expect(revoked.statusCode).toBe(401);
    expect(revoked.body).not.toContain(revokedToken);

    const blockedEvenValid = await harness.app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: { authorization: `Bearer ${LEGACY_TOKEN}` },
    });
    expect(blockedEvenValid.statusCode).toBe(429);
    expect(blockedEvenValid.body).not.toContain(LEGACY_TOKEN);

    nowMs += 1_001;
    const afterBlock = await harness.app.inject({
      method: "GET",
      url: "/internal/v1/workers/jwks",
      headers: { authorization: `Bearer ${LEGACY_TOKEN}` },
    });
    expect(afterBlock.statusCode).toBe(200);
  });
});
