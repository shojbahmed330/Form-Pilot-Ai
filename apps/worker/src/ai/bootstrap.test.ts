import { describe, expect, it, vi } from "vitest";
import {
  JOB_TOKEN_AUDIENCE,
  JOB_TOKEN_ISSUER,
  JOB_TOKEN_VERSION,
  type JobTokenClaims,
} from "@formpilot/shared/job-token";
import { parseWorkerEnv } from "../config/env.js";
import { createSafeLogger } from "../observability/logger.js";
import type { AuthenticatedContextBoundary } from "../runtime/authenticated-context.js";
import { createTestAuthenticatedContextBoundary } from "../testing/authenticated-context.js";
import { createAiWorkerConfig, createAiWorkerRuntime } from "./bootstrap.js";
import type { AiClaimedJob, AiJobQueuePort, AiJobTokenVerifier } from "./ports.js";
import type { AiWorkerProcessor, AiWorkerProcessResult } from "./processor.js";

const jobId = "11111111-1111-4111-8111-111111111111";
const tenantId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const applicationId = "44444444-4444-4444-8444-444444444444";
const versionId = "55555555-5555-4555-8555-555555555555";
const leaseId = "66666666-6666-4666-8666-666666666666";
const workerId = "worker-ai-1";
const instanceId = "instance-ai-1";
const consentId = "77777777-7777-4777-8777-777777777777";

const contextData = {
  jobId,
  tenantId,
  customerId,
  applicationId,
  jobType: "ai_extract" as const,
  attempt: 1,
  authorizationVersion: 1,
  workerPool: "ai" as const,
  workerId,
  instanceId,
  leaseId,
  documentVersionIds: [versionId],
};

function env() {
  return parseWorkerEnv(
    {
      WORKER_ID: workerId,
      WORKER_POOL: "ai",
      WORKER_INSTANCE_ID: instanceId,
      WORKER_HEALTH_HOST: "127.0.0.1",
      WORKER_HEALTH_PORT: "0",
      WORKER_JOB_TIMEOUT_MS: "5000",
      LOG_LEVEL: "debug",
    },
    "ai",
  );
}

describe("AI worker bootstrap", () => {
  it("derives AI worker config from the shared worker environment", () => {
    expect(createAiWorkerConfig(env())).toMatchObject({
      workerId,
      instanceId,
      healthHost: "127.0.0.1",
      healthPort: 0,
      logLevel: "debug",
      intervalMs: 5_000,
      maxJobsPerCycle: 1,
      jobTimeoutMs: 5_000,
      retryBaseMs: 1_000,
      retryMaxMs: 60_000,
      maxAttempts: 3,
      minConfidence: 0.75,
    });
  });

  it("starts with fail-closed production defaults and empty cycles", async () => {
    const lines: string[] = [];
    const logger = createSafeLogger({
      service: "worker-ai",
      level: "debug",
      sink: { write: (line) => lines.push(line) },
    });
    const runtime = createAiWorkerRuntime(createAiWorkerConfig(env()), {
      logger,
      now: () => new Date("2026-12-16T10:00:00.000Z"),
    });

    await runtime.start();

    try {
      expect(runtime.isReady()).toBe(true);
      expect(runtime.getHealthState()).toMatchObject({ pool: "ai", workerId });
      expect(runtime.getHealthAddress()?.port).toBeGreaterThan(0);
      await expect(runtime.runOnce()).resolves.toEqual({
        claimed: 0,
        completed: 0,
        retried: 0,
        failed: 0,
      });
      expect(lines.join("")).toContain("ai.worker.production_adapters_unavailable");
      expect(lines.join("")).toContain("ai.worker.ready");
    } finally {
      await runtime.stop();
    }
  });

  it("wires injected API-mediated ports through the job loop", async () => {
    const context = await createTestAuthenticatedContextBoundary().authenticate(contextData);
    const claim: AiClaimedJob = {
      claim: {
        jobId,
        tenantId,
        customerId,
        applicationId,
        jobType: "ai_extract",
        attempt: 1,
        authorizationVersion: 1,
        workerPool: "ai",
        workerId,
        instanceId,
        leaseId,
        idempotencyKey: "idempotency-1",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        documentVersionIds: [versionId],
      },
      jobToken: "signed-job-token",
    };
    const queueClaim = vi.fn<AiJobQueuePort["claim"]>(async () => claim);
    const queueComplete = vi.fn<AiJobQueuePort["complete"]>(async () => undefined);
    const queue: AiJobQueuePort = {
      claim: queueClaim,
      heartbeat: async (lease) => lease,
      complete: queueComplete,
      retry: async () => undefined,
      fail: async () => undefined,
      cancel: async () => undefined,
    };
    const boundary: AuthenticatedContextBoundary = {
      load: vi.fn(async () => context),
    };
    const nowSeconds = Math.floor(Date.now() / 1000);
    const claims: JobTokenClaims = {
      iss: JOB_TOKEN_ISSUER,
      aud: JOB_TOKEN_AUDIENCE,
      sub: jobId,
      jti: "jti-1",
      iat: nowSeconds,
      nbf: nowSeconds,
      exp: nowSeconds + 300,
      token_version: JOB_TOKEN_VERSION,
      authorization_version: 1,
      tenant_id: tenantId,
      customer_id: customerId,
      application_id: applicationId,
      job_type: "ai_extract",
      scope: "ai.extract",
      attempt: 1,
      worker_id: workerId,
      instance_id: instanceId,
      lease_id: leaseId,
      worker_pool: "ai",
      document_version_ids: [versionId],
    };
    const tokenVerifier: AiJobTokenVerifier = {
      verify: vi.fn(async () => claims),
    };
    const processResult: AiWorkerProcessResult = {
      jobType: "ai_extract",
      operation: "extract_documents",
      provider: "mock",
      model: "mock-v1",
      promptVersion: "p1",
      consentId,
      needsInput: [],
      readyCount: 1,
    };
    const processor: AiWorkerProcessor = {
      process: vi.fn(async () => processResult),
    };
    const lines: string[] = [];
    const logger = createSafeLogger({
      service: "worker-ai",
      level: "debug",
      sink: { write: (line) => lines.push(line) },
    });
    const runtime = createAiWorkerRuntime(createAiWorkerConfig(env()), {
      queue,
      contextBoundary: boundary,
      tokenVerifier,
      processor,
      logger,
      now: () => new Date("2026-12-16T10:00:00.000Z"),
    });

    await runtime.start();

    try {
      await expect(runtime.runOnce()).resolves.toEqual({
        claimed: 1,
        completed: 1,
        retried: 0,
        failed: 0,
      });
      expect(queueClaim).toHaveBeenCalledWith({
        workerId,
        pool: "ai",
        instanceId,
        version: "0.1.0",
      });
      expect(queueComplete).toHaveBeenCalledTimes(1);
      expect(processor.process).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.stop();
    }
  });
});
