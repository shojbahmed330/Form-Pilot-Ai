import { describe, expect, it, vi } from "vitest";
import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import {
  JOB_TOKEN_AUDIENCE,
  JOB_TOKEN_ISSUER,
  JOB_TOKEN_VERSION,
  type JobTokenClaims,
} from "@formpilot/shared/job-token";
import { parseBrowserRuntimeConfig } from "../config/browser-env.js";
import { parseWorkerEnv } from "../config/env.js";
import { createSafeLogger } from "../observability/logger.js";
import { createTestAuthenticatedContextBoundary } from "../testing/authenticated-context.js";
import { createBrowserWorkerConfig, createBrowserWorkerRuntime } from "./bootstrap.js";
import { BrowserWorkerLoop, type BrowserJobQueuePort } from "./job-loop.js";
import { BrowserWorkerError, type BrowserSubmissionOutcome } from "./submission-worker.js";

const jobId = "11111111-1111-4111-8111-111111111111";
const tenantId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const applicationId = "44444444-4444-4444-8444-444444444444";
const snapshotId = "55555555-5555-4555-8555-555555555555";
const snapshotHash = "a".repeat(64);
const integrationId = "66666666-6666-4666-8666-666666666666";
const leaseId = "77777777-7777-4777-8777-777777777777";
const workerId = "worker-browser-1";
const instanceId = "instance-browser-1";

const worker: WorkerIdentity = {
  workerId,
  pool: "browser",
  instanceId,
  version: "0.1.0",
};

const contextData = {
  jobId,
  tenantId,
  customerId,
  applicationId,
  jobType: "submit" as const,
  attempt: 1,
  authorizationVersion: 1,
  workerPool: "browser" as const,
  workerId,
  instanceId,
  leaseId,
  snapshotId,
  snapshotHash,
  integrationId,
};

function authenticatedContextBoundary() {
  const testBoundary = createTestAuthenticatedContextBoundary();
  void testBoundary.authenticate(contextData);
  return testBoundary.boundary;
}

function claimFor(overrides: Partial<JobClaim> = {}): JobClaim {
  return {
    jobId,
    tenantId,
    customerId,
    applicationId,
    jobType: "submit",
    attempt: 1,
    authorizationVersion: 1,
    workerPool: "browser",
    workerId,
    instanceId,
    leaseId,
    idempotencyKey: "browser-loop-idem-0001",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    snapshotId,
    snapshotHash,
    integrationId,
    ...overrides,
  };
}

function claimsFor(overrides: Partial<JobTokenClaims> = {}): JobTokenClaims {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: JOB_TOKEN_ISSUER,
    aud: JOB_TOKEN_AUDIENCE,
    sub: jobId,
    jti: "jti-browser-1",
    iat: now,
    nbf: now,
    exp: now + 300,
    token_version: JOB_TOKEN_VERSION,
    authorization_version: 1,
    tenant_id: tenantId,
    customer_id: customerId,
    application_id: applicationId,
    job_type: "submit",
    scope: "submission.execute",
    attempt: 1,
    worker_id: workerId,
    instance_id: instanceId,
    lease_id: leaseId,
    worker_pool: "browser",
    snapshot_id: snapshotId,
    snapshot_hash: snapshotHash,
    integration_id: integrationId,
    ...overrides,
  };
}

function setupLoop(outcome: BrowserSubmissionOutcome | Error) {
  const queue: BrowserJobQueuePort = {
    claim: vi.fn(async () => ({ claim: claimFor(), jobToken: "signed-token" })),
    heartbeat: vi.fn(async (lease: Lease) => lease),
    complete: vi.fn(async () => undefined),
    fail: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  };
  const lines: string[] = [];
  const logger = createSafeLogger({
    service: "worker-browser",
    level: "debug",
    sink: { write: (line) => lines.push(line) },
  });
  const loop = new BrowserWorkerLoop({
    config: { worker, maxJobsPerCycle: 1, jobTimeoutMs: 5000 },
    queue,
    contextBoundary: authenticatedContextBoundary(),
    tokenVerifier: { verify: vi.fn(async () => claimsFor()) },
    processor: {
      processSubmission: vi.fn(async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      }),
    },
    logger,
  });

  return { loop, queue, lines };
}

describe("browser worker loop and bootstrap", () => {
  it("parses browser runtime env defaults and overrides", () => {
    expect(parseBrowserRuntimeConfig({})).toEqual({
      enabled: true,
      headless: true,
      navigationTimeoutMs: 20_000,
      actionTimeoutMs: 20_000,
      submitTimeoutMs: 30_000,
    });
    expect(
      parseBrowserRuntimeConfig({
        BROWSER_RUNTIME_ENABLED: "false",
        BROWSER_HEADLESS: "false",
        BROWSER_NAVIGATION_TIMEOUT_MS: "5000",
        BROWSER_ACTION_TIMEOUT_MS: "6000",
        BROWSER_SUBMIT_TIMEOUT_MS: "7000",
      }),
    ).toEqual({
      enabled: false,
      headless: false,
      navigationTimeoutMs: 5000,
      actionTimeoutMs: 6000,
      submitTimeoutMs: 7000,
    });
    expect(() => parseBrowserRuntimeConfig({ BROWSER_ACTION_TIMEOUT_MS: "100" })).toThrow(
      /BROWSER_ACTION_TIMEOUT_MS/,
    );
    expect(
      parseWorkerEnv(
        {
          WORKER_ID: "worker-browser-1",
          WORKER_POOL: "browser",
          BROWSER_RUNTIME_ENABLED: "true",
          BROWSER_HEADLESS: "true",
        },
        "browser",
      ).workerId,
    ).toBe("worker-browser-1");
  });

  it("completes verified submit jobs, releases lease, and maps handoff/review outcomes", async () => {
    const submitted = setupLoop({
      outcome: "submitted",
      attemptId: "attempt-1",
      receiptReference: "RECEIPT-1",
      evidence: {},
      sessionId: "session-1",
    });

    await expect(submitted.loop.runOnce()).resolves.toEqual({
      claimed: 1,
      completed: 1,
      awaitingHandoff: 0,
      needsReview: 0,
      failed: 0,
    });
    expect(submitted.queue.complete).toHaveBeenCalledTimes(1);
    expect(submitted.queue.fail).not.toHaveBeenCalled();

    const handoff = setupLoop({
      outcome: "awaiting_human_handoff",
      attemptId: "attempt-1",
      handoffId: "handoff-1",
      handoffType: "captcha",
      expiresAt: "2026-12-19T10:15:00.000Z",
      sessionId: "session-1",
    });
    await expect(handoff.loop.runOnce()).resolves.toMatchObject({
      claimed: 1,
      awaitingHandoff: 1,
      completed: 0,
    });

    const review = setupLoop({
      outcome: "needs_review",
      attemptId: "attempt-1",
      reason: "submission_timeout",
      sessionId: "session-1",
    });
    await expect(review.loop.runOnce()).resolves.toMatchObject({
      claimed: 1,
      needsReview: 1,
    });
  });

  it("fails leases on browser errors without retrying blindly and rejects claim/token mismatches", async () => {
    const browserError = new BrowserWorkerError(
      "browser_runtime_unavailable",
      "Playwright browser is unavailable.",
    );
    const failed = setupLoop(browserError);

    await expect(failed.loop.runOnce()).resolves.toEqual({
      claimed: 1,
      completed: 0,
      awaitingHandoff: 0,
      needsReview: 0,
      failed: 1,
    });
    expect(failed.queue.complete).not.toHaveBeenCalled();
    expect(failed.queue.fail).toHaveBeenCalledWith(
      expect.any(Object),
      "browser_runtime_unavailable",
    );
    expect(failed.lines.join("")).toContain("browser.job.failed");
    expect(failed.lines.join("")).not.toContain("Playwright browser is unavailable");

    const mismatchQueue: BrowserJobQueuePort = {
      claim: vi.fn(async () => ({
        claim: claimFor({ jobType: "submit", workerPool: "browser", leaseId: "wrong-lease" }),
        jobToken: "token",
      })),
      heartbeat: vi.fn(async (lease) => lease),
      complete: vi.fn(async () => undefined),
      fail: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
    };
    const mismatchLoop = new BrowserWorkerLoop({
      config: { worker, maxJobsPerCycle: 1, jobTimeoutMs: 5000 },
      queue: mismatchQueue,
      contextBoundary: authenticatedContextBoundary(),
      tokenVerifier: { verify: vi.fn(async () => claimsFor()) },
      processor: { processSubmission: vi.fn() },
      logger: createSafeLogger({
        service: "worker-browser",
        level: "error",
        sink: { write: () => {} },
      }),
    });

    // Missing authenticated context fails closed before token/browser work.
    await expect(mismatchLoop.runOnce()).resolves.toMatchObject({ failed: 1 });
    expect(mismatchQueue.fail).toHaveBeenCalledWith(expect.any(Object), "context_invalid");
  });

  it("starts browser runtime with fail-closed API adapters and serves health/readiness", async () => {
    const env = parseWorkerEnv(
      {
        WORKER_ID: workerId,
        WORKER_POOL: "browser",
        WORKER_INSTANCE_ID: instanceId,
        WORKER_HEALTH_HOST: "127.0.0.1",
        WORKER_HEALTH_PORT: "0",
        WORKER_JOB_TIMEOUT_MS: "5000",
        LOG_LEVEL: "debug",
      },
      "browser",
    );
    const lines: string[] = [];
    const logger = createSafeLogger({
      service: "worker-browser",
      level: "debug",
      sink: { write: (line) => lines.push(line) },
    });
    const runtime = createBrowserWorkerRuntime(createBrowserWorkerConfig(env), {
      logger,
      now: () => new Date("2026-12-19T10:00:00.000Z"),
      browserRuntime: parseBrowserRuntimeConfig({ BROWSER_RUNTIME_ENABLED: "false" }),
    });

    await runtime.start();
    try {
      expect(runtime.isReady()).toBe(true);
      const address = runtime.getHealthAddress();
      expect(address?.port).toBeGreaterThan(0);
      const ready = await fetch(`http://127.0.0.1:${address!.port}/ready`);
      expect(ready.status).toBe(200);
      expect(await ready.json()).toMatchObject({
        status: "ready",
        pool: "browser",
        worker_id: workerId,
      });
      await expect(runtime.runOnce()).resolves.toEqual({
        claimed: 0,
        completed: 0,
        awaitingHandoff: 0,
        needsReview: 0,
        failed: 0,
      });
      expect(lines.join("")).toContain("browser.worker.production_adapters_unavailable");
      expect(lines.join("")).toContain("browser.worker.ready");
    } finally {
      await runtime.stop();
    }
  });
});
