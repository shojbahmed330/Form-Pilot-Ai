import { describe, expect, it, vi } from "vitest";
import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import {
  JOB_TOKEN_AUDIENCE,
  JOB_TOKEN_ISSUER,
  JOB_TOKEN_VERSION,
  type JobTokenClaims,
} from "@formpilot/shared/job-token";
import { createSafeLogger } from "../observability/logger.js";
import type { AuthenticatedContextBoundary } from "../runtime/authenticated-context.js";
import { createTestAuthenticatedContextBoundary } from "../testing/authenticated-context.js";
import { AiWorkerError } from "./errors.js";
import { AiWorkerLoop, retryDelay } from "./job-loop.js";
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

const worker: WorkerIdentity = {
  workerId,
  pool: "ai",
  instanceId,
  version: "0.1.0",
};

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

function createClaimedJob(overrides: Partial<JobClaim> = {}): AiClaimedJob {
  return {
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
      ...overrides,
    },
    jobToken: "signed-job-token",
  };
}

function claimsFor(context: typeof contextData): JobTokenClaims {
  const now = Math.floor(Date.now() / 1000);

  return {
    iss: JOB_TOKEN_ISSUER,
    aud: JOB_TOKEN_AUDIENCE,
    sub: context.jobId,
    jti: "jti-1",
    iat: now,
    nbf: now,
    exp: now + 300,
    token_version: JOB_TOKEN_VERSION,
    authorization_version: context.authorizationVersion,
    tenant_id: context.tenantId,
    customer_id: context.customerId,
    application_id: context.applicationId,
    job_type: context.jobType,
    scope: context.jobType === "ai_extract" ? "ai.extract" : "ai.map",
    attempt: context.attempt,
    worker_id: context.workerId,
    instance_id: context.instanceId,
    lease_id: context.leaseId,
    worker_pool: context.workerPool,
    document_version_ids: context.documentVersionIds,
  };
}

function createQueue(claimed: Array<AiClaimedJob | Error>) {
  const claim = vi.fn<AiJobQueuePort["claim"]>(async () => {
    const next = claimed.shift();

    if (next === undefined) {
      return null;
    }

    if (next instanceof Error) {
      throw next;
    }

    return next;
  });
  const heartbeat = vi.fn<AiJobQueuePort["heartbeat"]>(async (lease) => lease);
  const complete = vi.fn<AiJobQueuePort["complete"]>(async () => undefined);
  const retry = vi.fn<AiJobQueuePort["retry"]>(async () => undefined);
  const fail = vi.fn<AiJobQueuePort["fail"]>(async () => undefined);
  const cancel = vi.fn<AiJobQueuePort["cancel"]>(async () => undefined);

  return {
    queue: { claim, heartbeat, complete, retry, fail, cancel } satisfies AiJobQueuePort,
    claim,
    heartbeat,
    complete,
    retry,
    fail,
    cancel,
  };
}

function result(): AiWorkerProcessResult {
  return {
    jobType: "ai_extract",
    operation: "extract_documents",
    provider: "mock",
    model: "mock-v1",
    promptVersion: "p1",
    consentId,
    needsInput: ["date_of_birth"],
    readyCount: 1,
  };
}

async function setup(
  options: {
    claims?: Array<AiClaimedJob | Error>;
    contextDataOverride?: Record<string, unknown>;
    verifyError?: Error;
    processorError?: Error;
    processorImplementation?: AiWorkerProcessor["process"];
    maxAttempts?: number;
    jobTimeoutMs?: number;
    retryBaseMs?: number;
    retryMaxMs?: number;
  } = {},
) {
  const activeContextData = {
    ...contextData,
    ...options.contextDataOverride,
  } as typeof contextData;
  const context = await createTestAuthenticatedContextBoundary().authenticate(activeContextData);
  const { queue, claim, complete, retry, fail, heartbeat, cancel } = createQueue(
    options.claims ?? [createClaimedJob()],
  );
  const load = vi.fn<AuthenticatedContextBoundary["load"]>(async () => context);
  const boundary: AuthenticatedContextBoundary = { load };
  const verify = vi.fn<AiJobTokenVerifier["verify"]>(async () => {
    if (options.verifyError !== undefined) {
      throw options.verifyError;
    }

    return claimsFor(activeContextData);
  });
  const process = vi.fn<AiWorkerProcessor["process"]>(
    options.processorImplementation ??
      (async () => {
        if (options.processorError !== undefined) {
          throw options.processorError;
        }

        return result();
      }),
  );
  const processor: AiWorkerProcessor = { process };
  const loggerLines: string[] = [];
  const logger = createSafeLogger({
    service: "worker-ai",
    level: "debug",
    sink: { write: (line) => loggerLines.push(line) },
  });
  const loop = new AiWorkerLoop({
    config: {
      worker,
      maxJobsPerCycle: 2,
      maxAttempts: options.maxAttempts ?? 3,
      retryBaseMs: options.retryBaseMs ?? 1_000,
      retryMaxMs: options.retryMaxMs ?? 60_000,
      jobTimeoutMs: options.jobTimeoutMs ?? 1_000,
    },
    queue,
    contextBoundary: boundary,
    tokenVerifier: { verify },
    processor,
    logger,
  });

  return {
    loop,
    queue,
    claim,
    complete,
    retry,
    fail,
    heartbeat,
    cancel,
    load,
    verify,
    process,
    loggerLines,
  };
}

describe("AiWorkerLoop", () => {
  it("claims, loads authenticated context, verifies the job token, processes, and completes", async () => {
    const { loop, claim, load, verify, process, complete, fail, retry, loggerLines } =
      await setup();

    await expect(loop.runOnce()).resolves.toEqual({
      claimed: 1,
      completed: 1,
      retried: 0,
      failed: 0,
    });

    expect(claim).toHaveBeenCalledWith(worker);
    expect(load).toHaveBeenCalledWith({
      jobId,
      tenantId,
      workerId,
      instanceId,
      leaseId,
    });
    expect(verify).toHaveBeenCalledWith(
      "signed-job-token",
      expect.objectContaining({ jobId, tenantId, leaseId }),
    );
    const expectedLease: Lease = {
      leaseId,
      jobId,
      workerId,
      instanceId,
      attempt: 1,
      expiresAt: expect.any(String),
    };
    expect(process).toHaveBeenCalledWith(
      expect.objectContaining({ jobId, tenantId, customerId, applicationId }),
      expect.objectContaining({ workerId, signal: expect.any(AbortSignal) }),
    );
    expect(complete).toHaveBeenCalledWith(expectedLease);
    expect(fail).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
    expect(loggerLines.join("")).toContain("ai.job.completed");
  });

  it("returns an empty summary when no job is available", async () => {
    const { loop, claim, process, complete } = await setup({ claims: [] });

    await expect(loop.runOnce()).resolves.toEqual({
      claimed: 0,
      completed: 0,
      retried: 0,
      failed: 0,
    });
    expect(claim).toHaveBeenCalledTimes(1);
    expect(process).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it("rejects queue claims for a different worker identity", async () => {
    const { loop, load, process, fail } = await setup({
      claims: [createClaimedJob({ workerId: "other-worker" })],
    });

    await expect(loop.runOnce()).resolves.toMatchObject({ claimed: 1, failed: 1 });
    expect(load).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledWith(expect.anything(), "context_invalid");
  });

  it("fails closed when authenticated context does not match the untrusted claim", async () => {
    const { loop, load, verify, process, fail } = await setup({
      claims: [createClaimedJob({ customerId: "88888888-8888-4888-8888-888888888888" })],
    });

    await expect(loop.runOnce()).resolves.toMatchObject({ claimed: 1, failed: 1 });
    expect(load).toHaveBeenCalledTimes(1);
    expect(verify).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledWith(expect.anything(), "context_invalid");
  });

  it("fails closed when job token verification fails", async () => {
    const { loop, verify, process, fail } = await setup({
      verifyError: new Error("invalid token"),
    });

    await expect(loop.runOnce()).resolves.toMatchObject({ claimed: 1, failed: 1 });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(process).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledWith(expect.anything(), "context_invalid");
  });

  it("fails non-retryable processor errors without retrying", async () => {
    const { loop, process, fail, retry } = await setup({
      processorError: new AiWorkerError("consent_required", "Consent is required."),
    });

    await expect(loop.runOnce()).resolves.toEqual({
      claimed: 1,
      completed: 0,
      retried: 0,
      failed: 1,
    });
    expect(process).toHaveBeenCalledTimes(1);
    expect(fail).toHaveBeenCalledWith(expect.anything(), "consent_required");
    expect(retry).not.toHaveBeenCalled();
  });

  it("retries retryable failures with exponential backoff until attempts are exhausted", async () => {
    const first = await setup({
      claims: [createClaimedJob({ attempt: 2 })],
      contextDataOverride: { attempt: 2 },
      processorError: new AiWorkerError("provider_timeout", "Provider timed out.", {
        retryable: true,
      }),
      retryBaseMs: 1_000,
      retryMaxMs: 60_000,
      maxAttempts: 3,
    });

    await expect(first.loop.runOnce()).resolves.toEqual({
      claimed: 1,
      completed: 0,
      retried: 1,
      failed: 0,
    });
    expect(first.retry).toHaveBeenCalledWith(expect.anything(), "provider_timeout", 2_000);
    expect(first.fail).not.toHaveBeenCalled();

    const exhausted = await setup({
      claims: [createClaimedJob({ attempt: 3 })],
      contextDataOverride: { attempt: 3 },
      processorError: new AiWorkerError("provider_timeout", "Provider timed out.", {
        retryable: true,
      }),
      maxAttempts: 3,
    });

    await expect(exhausted.loop.runOnce()).resolves.toMatchObject({ failed: 1, retried: 0 });
    expect(exhausted.fail).toHaveBeenCalledWith(expect.anything(), "provider_timeout");
    expect(exhausted.retry).not.toHaveBeenCalled();
  });

  it("aborts long-running processors at the bounded job timeout and retries", async () => {
    let capturedSignal: AbortSignal | undefined;
    const { loop, retry, fail } = await setup({
      jobTimeoutMs: 20,
      processorImplementation: (_context, options) => {
        capturedSignal = options.signal;
        return new Promise<AiWorkerProcessResult>(() => {});
      },
    });

    await expect(loop.runOnce()).resolves.toMatchObject({ retried: 1 });
    expect(capturedSignal?.aborted).toBe(true);
    expect(retry).toHaveBeenCalledWith(expect.anything(), "job_timeout", 1_000);
    expect(fail).not.toHaveBeenCalled();
  });

  it("keeps logs free of raw personal data and provider error text", async () => {
    const { loop, loggerLines } = await setup({
      processorError: new AiWorkerError("provider_failed", "Provider failed.", {
        retryable: true,
      }),
    });

    await loop.runOnce();
    const logs = loggerLines.join("");

    expect(logs).toContain("ai.job.retry");
    expect(logs).toContain("provider_failed");
    expect(logs).not.toContain(customerId);
    expect(logs).not.toContain("person@example.test");
    expect(logs).not.toContain("Passport AB1234567");
  });

  it("does not exceed maxJobsPerCycle", async () => {
    const { loop, claim } = await setup({
      claims: [
        createClaimedJob(),
        createClaimedJob({ jobId: "99999999-9999-4999-8999-999999999999" }),
        createClaimedJob({ jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
      ],
    });

    await expect(loop.runOnce()).resolves.toMatchObject({ claimed: 2 });
    expect(claim).toHaveBeenCalledTimes(2);
  });

  it("caps retry delay at the configured maximum", () => {
    expect(retryDelay(1, 1_000, 5_000)).toBe(1_000);
    expect(retryDelay(4, 1_000, 5_000)).toBe(5_000);
    expect(retryDelay(10, 1_000, 60_000)).toBe(60_000);
  });

  it("keeps processing later jobs when queue completion fails", async () => {
    const first = await setup({
      claims: [createClaimedJob(), createClaimedJob()],
    });
    first.complete.mockRejectedValueOnce(new Error("lease lost"));

    await expect(first.loop.runOnce()).resolves.toMatchObject({ claimed: 2 });
    expect(first.complete).toHaveBeenCalledTimes(2);
    expect(first.loggerLines.join("")).toContain("ai.job.queue_update_failed");
  });
});
