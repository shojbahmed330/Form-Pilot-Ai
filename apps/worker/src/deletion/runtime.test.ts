import { describe, expect, it, vi } from "vitest";
import { asCustomerId } from "@formpilot/shared/domain-ids";
import { createSafeLogger } from "../observability/logger.js";
import { RestoreGate } from "./restore-gate.js";
import { DeletionRuntime } from "./runtime.js";
import type { RestoreReplayResult } from "./restore-protection.js";
import type { DeletionHealthServer } from "./health.js";
import type { DeletionWorkerLoop } from "./runtime.js";
import { CollectingAlertSink, MutableClock } from "./testing/in-memory-adapters.js";

const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");

function success(): RestoreReplayResult {
  return { scanned: 1, blocked: 1, purged: 1, failed: [] };
}

function failure(): RestoreReplayResult {
  return {
    scanned: 1,
    blocked: 1,
    purged: 0,
    failed: [{ customerId, errorCode: "auth_delete_failed" }],
  };
}

function setup(replay: () => Promise<RestoreReplayResult>, healthOverride?: DeletionHealthServer) {
  const clock = new MutableClock("2026-12-13T10:00:00.000Z");
  const alerts = new CollectingAlertSink();
  const gate = new RestoreGate({ replay, alerts, clock });
  const worker = {
    start: vi.fn(),
    stop: vi.fn(async () => undefined),
    runOnce: vi.fn(async () => []),
  } satisfies DeletionWorkerLoop;
  const monitor = { run: vi.fn(async () => undefined) };
  const healthCalls = { start: 0, stop: 0 };
  const health: DeletionHealthServer = healthOverride ?? {
    start: async (host, port) => {
      healthCalls.start += 1;
      return { host, port };
    },
    stop: async () => {
      healthCalls.stop += 1;
    },
  };
  const runtime = new DeletionRuntime({
    config: {
      workerId: "deletion-worker-test",
      healthHost: "127.0.0.1",
      healthPort: 0,
      intervalMs: 10,
      gateRetryMs: 10,
    },
    gate,
    worker,
    monitor,
    health,
    healthState: {
      status: "starting",
      workerId: "deletion-worker-test",
      restoreBlocked: true,
      activeJobs: 0,
      startedAt: clock.now(),
    },
    clock,
    logger: createSafeLogger({
      service: "runtime-test",
      level: "debug",
      sink: { write: () => undefined },
    }),
  });

  return { runtime, gate, worker, monitor, healthCalls, alerts, clock };
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const started = Date.now();

  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timed out waiting for condition.");
    }

    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("deletion runtime startup and restore gate", () => {
  it("starts health, passes replay, starts the worker, and becomes ready", async () => {
    const { runtime, worker, healthCalls } = setup(async () => success());

    await runtime.start();

    expect(healthCalls.start).toBe(1);
    expect(runtime.isReady()).toBe(true);
    expect(runtime.getHealthState()).toMatchObject({
      workerId: "deletion-worker-test",
      status: "ready",
      restoreBlocked: false,
    });
    expect(worker.start).toHaveBeenCalledTimes(1);
    await expect(runtime.runOnce()).resolves.toEqual([]);
  });

  it("does not start the worker or become ready when replay fails", async () => {
    const { runtime, worker, alerts } = setup(async () => failure());

    await runtime.start();

    expect(runtime.isReady()).toBe(false);
    expect(runtime.getHealthState().status).toBe("blocked");
    expect(worker.start).not.toHaveBeenCalled();
    expect(alerts.codes()).toContain("restore.gate_blocked");
    await expect(runtime.runOnce()).rejects.toThrow(/not ready/);
  });

  it("recovers and starts the worker when a later replay succeeds", async () => {
    let attempts = 0;
    const { runtime, worker } = setup(async () => {
      attempts += 1;
      return attempts === 1 ? failure() : success();
    });

    await runtime.start();
    expect(runtime.isReady()).toBe(false);

    await waitFor(() => runtime.isReady());
    expect(worker.start).toHaveBeenCalledTimes(1);
  });

  it("does not start the worker when replay throws", async () => {
    const { runtime, worker, alerts } = setup(async () => {
      throw new Error("database unavailable");
    });

    await runtime.start();

    expect(runtime.isReady()).toBe(false);
    expect(worker.start).not.toHaveBeenCalled();
    expect(alerts.codes()).toContain("restore.gate_blocked");
  });

  it("stops the worker, monitor, and health server gracefully", async () => {
    const { runtime, worker, monitor, healthCalls } = setup(async () => success());

    await runtime.start();
    await waitFor(() => monitor.run.mock.calls.length > 0);
    await runtime.stop();

    expect(worker.stop).toHaveBeenCalledTimes(1);
    expect(healthCalls.stop).toBe(1);
    expect(runtime.isReady()).toBe(false);
  });

  it("surfaces a health-server startup failure", async () => {
    const failingHealth: DeletionHealthServer = {
      start: async () => {
        throw new Error("port unavailable");
      },
      stop: async () => undefined,
    };
    const { runtime } = setup(async () => success(), failingHealth);

    await expect(runtime.start()).rejects.toThrow(/port unavailable/);
    expect(runtime.isReady()).toBe(false);
  });
});
