import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerHealthServer, WorkerHealthState } from "../runtime/health.js";
import { VaultScanRuntime } from "./runtime.js";

const workerId = "vault-worker-test";

function summary() {
  return { claimed: 1, completed: 1, retried: 0, failed: 0 };
}

function createLogger() {
  return {
    info: vi.fn<(event: string, fields?: Record<string, unknown>) => void>(),
    warn: vi.fn<(event: string, fields?: Record<string, unknown>) => void>(),
    error: vi.fn<(event: string, fields?: Record<string, unknown>) => void>(),
  };
}

function setup(runOnce: () => Promise<ReturnType<typeof summary>> = async () => summary()) {
  const health: WorkerHealthServer = {
    start: vi.fn(async (host: string, port: number) => ({ host, port })),
    stop: vi.fn(async () => undefined),
  };
  const state: WorkerHealthState = {
    status: "starting",
    workerId,
    pool: "vault",
    activeJobs: 0,
    startedAt: new Date("2026-12-15T10:00:00.000Z"),
  };
  const logger = createLogger();
  const loop = { runOnce: vi.fn(runOnce) };
  const runtime = new VaultScanRuntime({
    config: {
      workerId,
      healthHost: "127.0.0.1",
      healthPort: 0,
      intervalMs: 1_000,
    },
    loop,
    health,
    healthState: state,
    logger,
  });

  return { runtime, health, state, logger, loop };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("VaultScanRuntime", () => {
  it("starts health, becomes ready, and polls on the configured interval", async () => {
    const { runtime, health, loop } = setup();

    await runtime.start();

    expect(health.start).toHaveBeenCalledWith("127.0.0.1", 0);
    expect(runtime.isReady()).toBe(true);
    expect(runtime.getHealthState()).toMatchObject({ status: "ready" });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(loop.runOnce).toHaveBeenCalledTimes(1);
  });

  it("is idempotent on repeated start", async () => {
    const { runtime, health } = setup();

    await Promise.all([runtime.start(), runtime.start()]);

    expect(health.start).toHaveBeenCalledTimes(1);
  });

  it("does not run overlapping cycles", async () => {
    let resolveCycle: (() => void) | undefined;
    const { runtime, loop } = setup(
      () =>
        new Promise((resolve) => {
          resolveCycle = () => resolve(summary());
        }),
    );

    await runtime.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(loop.runOnce).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(loop.runOnce).toHaveBeenCalledTimes(1);

    resolveCycle?.();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(loop.runOnce).toHaveBeenCalledTimes(2);
  });

  it("logs a failed cycle and stays ready", async () => {
    const { runtime, logger } = setup(async () => {
      throw new Error("claim unavailable");
    });

    await runtime.start();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(runtime.isReady()).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      "vault.scan.cycle_failed",
      expect.objectContaining({ errorCode: expect.any(String) }),
    );
    expect(logger.error.mock.calls[0]?.[1]).not.toHaveProperty("jobId");
  });

  it("stops polling, waits for an in-flight cycle, and stops health", async () => {
    let resolveCycle: (() => void) | undefined;
    const { runtime, health, loop } = setup(
      () =>
        new Promise((resolve) => {
          resolveCycle = () => resolve(summary());
        }),
    );

    await runtime.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const stopPromise = runtime.stop();

    expect(runtime.getHealthState().status).toBe("stopping");
    resolveCycle?.();
    await stopPromise;

    expect(health.stop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(loop.runOnce).toHaveBeenCalledTimes(1);
  });

  it("refuses manual runs before start", async () => {
    const { runtime } = setup();

    await expect(runtime.runOnce()).rejects.toThrow(/not ready/i);
  });

  it("returns a copy of the health state", async () => {
    const { runtime, state } = setup();

    await runtime.start();
    state.activeJobs = 1;

    expect(runtime.getHealthState().activeJobs).toBe(1);
    const copy = runtime.getHealthState();
    copy.activeJobs = 99;
    expect(runtime.getHealthState().activeJobs).toBe(1);
  });
});
