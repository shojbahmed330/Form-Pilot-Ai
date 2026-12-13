import { describe, expect, it } from "vitest";
import { asCustomerId } from "@formpilot/shared/domain-ids";
import type { RestoreReplayResult } from "./restore-protection.js";
import { RestoreGate } from "./restore-gate.js";
import { CollectingAlertSink, MutableClock } from "./testing/in-memory-adapters.js";

const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");

function success(): RestoreReplayResult {
  return { scanned: 1, blocked: 1, purged: 1, failed: [] };
}

function partialFailure(): RestoreReplayResult {
  return {
    scanned: 1,
    blocked: 1,
    purged: 0,
    failed: [{ customerId, errorCode: "auth_delete_failed" }],
  };
}

function createGate(replay: () => Promise<RestoreReplayResult>) {
  const alerts = new CollectingAlertSink();
  const clock = new MutableClock("2026-12-13T10:00:00.000Z");
  const gate = new RestoreGate({ replay, alerts, clock });

  return { gate, alerts };
}

describe("restore startup gate", () => {
  it("becomes ready only after a successful replay", async () => {
    const { gate, alerts } = createGate(async () => success());

    expect(gate.isReady()).toBe(false);
    const result = await gate.runOnce();

    expect(result).toEqual(success());
    expect(gate.isReady()).toBe(true);
    expect(gate.getState()).toBe("ready");
    expect(alerts.alerts).toHaveLength(0);
  });

  it("stays blocked on partial replay failure", async () => {
    const { gate, alerts } = createGate(async () => partialFailure());

    const result = await gate.runOnce();

    expect(result.failed).toHaveLength(1);
    expect(gate.isReady()).toBe(false);
    expect(gate.getState()).toBe("blocked");
    expect(gate.getLastErrorCode()).toBe("restore_replay_partial_failure");
    expect(alerts.codes()).toContain("restore.gate_blocked");
  });

  it("stays blocked when the replay throws", async () => {
    const { gate, alerts } = createGate(async () => {
      throw new Error("deletion ledger corrupted");
    });

    await expect(gate.runOnce()).rejects.toThrow(/corrupted/);
    expect(gate.isReady()).toBe(false);
    expect(gate.getState()).toBe("blocked");
    expect(gate.getLastErrorCode()).toContain("corrupted");
    expect(alerts.codes()).toContain("restore.gate_blocked");
  });

  it("recovers after an interrupted replay when the next attempt succeeds", async () => {
    let attempts = 0;
    const { gate } = createGate(async () => {
      attempts += 1;

      if (attempts === 1) {
        throw new Error("database unavailable");
      }

      return success();
    });

    await expect(gate.runOnce()).rejects.toThrow(/database unavailable/);
    expect(gate.isReady()).toBe(false);

    await gate.runOnce();
    expect(gate.isReady()).toBe(true);
    expect(attempts).toBe(2);
  });

  it("is idempotent across repeated successful replay", async () => {
    let calls = 0;
    const { gate } = createGate(async () => {
      calls += 1;
      return success();
    });

    await gate.runOnce();
    await gate.runOnce();

    expect(calls).toBe(2);
    expect(gate.isReady()).toBe(true);
  });
});
