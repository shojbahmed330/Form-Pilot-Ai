import { describe, expect, it } from "vitest";
import { ConcurrencyGate } from "./concurrency";

describe("concurrency gate", () => {
  it("enforces the configured limit", () => {
    const gate = new ConcurrencyGate(1);

    expect(gate.tryAcquire()).toBe(true);
    expect(gate.tryAcquire()).toBe(false);
    expect(gate.activeCount()).toBe(1);

    gate.release();
    expect(gate.activeCount()).toBe(0);
    expect(gate.tryAcquire()).toBe(true);
  });

  it("rejects invalid limits", () => {
    expect(() => new ConcurrencyGate(0)).toThrow(/positive/);
  });
});
