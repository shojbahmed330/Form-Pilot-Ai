import type { ReplayConsumption, ReplayStore } from "../runtime/job-token-core.js";

/**
 * Test-only replay store. Production must use a durable, shared store so
 * replay protection survives process restarts and multiple workers.
 */
export class InMemoryJtiReplayStore implements ReplayStore {
  readonly kind: "test" | "durable";
  private readonly seen = new Map<string, number>();
  private readonly now: () => number;

  constructor(
    now: () => number = () => Math.floor(Date.now() / 1000),
    kind: "test" | "durable" = "durable",
  ) {
    this.now = now;
    this.kind = kind;
  }

  async consume(jtiHash: string, expiresAt: number): Promise<ReplayConsumption> {
    const current = this.now();

    for (const [key, expiry] of this.seen) {
      if (expiry < current) {
        this.seen.delete(key);
      }
    }

    const existing = this.seen.get(jtiHash);

    if (existing !== undefined && existing >= current) {
      return "duplicate";
    }

    this.seen.set(jtiHash, expiresAt);
    return "consumed";
  }
}
