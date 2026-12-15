import { describe, expect, it, vi } from "vitest";
import type { VaultScanJob, VaultScanJobResult } from "./scan-worker.js";
import type { VaultScanClaim, VaultScanCompletion, VaultScanQueue } from "./scan-job-queue.js";
import { VaultScanLoop } from "./scan-loop.js";

const workerId = "vault-worker-a";
const jobId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";

function claim(overrides: Partial<VaultScanClaim> = {}): VaultScanClaim {
  return {
    jobId,
    documentVersionId: versionId,
    customerId,
    attempt: 1,
    maxAttempts: 5,
    sourceBucket: "customer-document-quarantine",
    sourcePath: `${customerId}/passport.pdf`,
    targetBucket: "customer-document-vault",
    targetPath: `${customerId}/clean/${versionId}.pdf`,
    ...overrides,
  };
}

function createQueue(claims: Array<VaultScanClaim | Error>, completionError?: Error) {
  const claimMock = vi.fn<VaultScanQueue["claim"]>(async () => {
    const next = claims.shift();

    if (next === undefined) {
      return null;
    }

    if (next instanceof Error) {
      throw next;
    }

    return next;
  });
  const completeMock = vi.fn<VaultScanQueue["complete"]>(async (input: VaultScanCompletion) => {
    if (completionError !== undefined) {
      throw completionError;
    }

    return {
      state:
        input.outcome === "completed"
          ? "completed"
          : input.outcome === "retry"
            ? "queued"
            : "failed",
      attempt: 1,
    };
  });

  return {
    queue: { claim: claimMock, complete: completeMock } satisfies VaultScanQueue,
    claimMock,
    completeMock,
  };
}

function createLogger() {
  return {
    info: vi.fn<(event: string, fields?: Record<string, unknown>) => void>(),
    warn: vi.fn<(event: string, fields?: Record<string, unknown>) => void>(),
    error: vi.fn<(event: string, fields?: Record<string, unknown>) => void>(),
  };
}

function createLoop(
  claims: Array<VaultScanClaim | Error>,
  processResult: VaultScanJobResult | Error = { status: "clean", promoted: true },
  options: {
    completionError?: Error;
    maxJobsPerCycle?: number;
    retryBaseMs?: number;
    retryMaxMs?: number;
    onActiveJobsChange?: (active: number) => void;
  } = {},
) {
  const { queue, claimMock, completeMock } = createQueue(claims, options.completionError);
  const processMock = vi.fn<(job: VaultScanJob) => Promise<VaultScanJobResult>>(async () => {
    if (processResult instanceof Error) {
      throw processResult;
    }

    return processResult;
  });
  const logger = createLogger();
  const loop = new VaultScanLoop({
    config: {
      workerId,
      maxJobsPerCycle: options.maxJobsPerCycle ?? 2,
      retryBaseMs: options.retryBaseMs ?? 1_000,
      retryMaxMs: options.retryMaxMs ?? 60_000,
    },
    queue,
    process: processMock,
    logger,
    ...(options.onActiveJobsChange === undefined
      ? {}
      : { onActiveJobsChange: options.onActiveJobsChange }),
  });

  return { loop, claimMock, completeMock, processMock, logger };
}

describe("VaultScanLoop", () => {
  it("processes a clean scan and completes the job", async () => {
    const { loop, processMock, completeMock } = createLoop([claim()]);

    await expect(loop.runOnce()).resolves.toEqual({
      claimed: 1,
      completed: 1,
      retried: 0,
      failed: 0,
    });

    expect(processMock).toHaveBeenCalledWith({
      jobId,
      documentVersionId: versionId,
      customerId,
      sourceBucket: "customer-document-quarantine",
      sourcePath: `${customerId}/passport.pdf`,
      targetBucket: "customer-document-vault",
      targetPath: `${customerId}/clean/${versionId}.pdf`,
    });
    expect(completeMock).toHaveBeenCalledWith({
      jobId,
      workerId,
      outcome: "completed",
    });
  });

  it("completes a blocked scan without retrying", async () => {
    const { loop, completeMock } = createLoop([claim()], {
      status: "malicious",
      promoted: false,
    });

    await expect(loop.runOnce()).resolves.toMatchObject({ completed: 1, retried: 0 });

    expect(completeMock).toHaveBeenCalledWith({
      jobId,
      workerId,
      outcome: "completed",
    });
  });

  it("retries a scan error with exponential backoff", async () => {
    const { loop, completeMock } = createLoop(
      [claim({ attempt: 2 })],
      { status: "error", promoted: false },
      { retryBaseMs: 1_000, retryMaxMs: 60_000 },
    );

    await expect(loop.runOnce()).resolves.toMatchObject({ retried: 1 });

    expect(completeMock).toHaveBeenCalledWith({
      jobId,
      workerId,
      outcome: "retry",
      retryAfterMs: 2_000,
      errorCode: "scan_error",
    });
  });

  it("fails an error result on the final attempt", async () => {
    const { loop, completeMock } = createLoop([claim({ attempt: 5, maxAttempts: 5 })], {
      status: "error",
      promoted: false,
    });

    await expect(loop.runOnce()).resolves.toMatchObject({ failed: 1, retried: 0 });

    expect(completeMock).toHaveBeenCalledWith({
      jobId,
      workerId,
      outcome: "failed",
      errorCode: "scan_attempts_exhausted",
    });
  });

  it("caps retry delay at the configured maximum", async () => {
    const { loop, completeMock } = createLoop(
      [claim({ attempt: 4 })],
      { status: "error", promoted: false },
      { retryBaseMs: 1_000, retryMaxMs: 5_000 },
    );

    await loop.runOnce();

    expect(completeMock).toHaveBeenCalledWith(expect.objectContaining({ retryAfterMs: 5_000 }));
  });

  it("treats an unexpected processor throw as a retryable scan error", async () => {
    const { loop, completeMock } = createLoop([claim()], new Error("boom"));

    await expect(loop.runOnce()).resolves.toMatchObject({ retried: 1 });

    expect(completeMock).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "retry", errorCode: "scan_processor_error" }),
    );
  });

  it("stops after maxJobsPerCycle and never exceeds it", async () => {
    const { loop, claimMock } = createLoop(
      [claim(), claim({ jobId: "44444444-4444-4444-8444-444444444444" })],
      { status: "clean", promoted: true },
      { maxJobsPerCycle: 1 },
    );

    await expect(loop.runOnce()).resolves.toMatchObject({ claimed: 1 });
    expect(claimMock).toHaveBeenCalledTimes(1);
  });

  it("logs a completion failure, keeps scanning, and does not crash the cycle", async () => {
    const { loop, logger } = createLoop(
      [claim(), claim({ jobId: "44444444-4444-4444-8444-444444444444" })],
      { status: "clean", promoted: true },
      {
        completionError: new Error("lease lost"),
      },
    );

    await expect(loop.runOnce()).resolves.toMatchObject({ claimed: 2 });

    expect(logger.error).toHaveBeenCalledWith(
      "vault.scan.complete_failed",
      expect.objectContaining({ errorCode: expect.any(String) }),
    );
    expect(logger.error.mock.calls[0]?.[1]).not.toHaveProperty("jobId");
  });

  it("reports active jobs while scanning", async () => {
    const active: number[] = [];
    const { loop } = createLoop(
      [claim()],
      { status: "clean", promoted: true },
      {
        onActiveJobsChange: (count) => active.push(count),
      },
    );

    await loop.runOnce();

    expect(active).toEqual([1, 0]);
  });

  it("propagates a claim failure to the caller", async () => {
    const { loop } = createLoop([new Error("database unavailable")]);

    await expect(loop.runOnce()).rejects.toThrow(/database unavailable/);
  });
});
