import { describe, expect, it } from "vitest";
import { WorkerAuthRateLimiter } from "./auth-rate-limit.js";

describe("WorkerAuthRateLimiter", () => {
  it("blocks a client after repeated failures and clears after the block window", () => {
    let nowMs = Date.parse("2026-12-31T10:00:00.000Z");
    const limiter = new WorkerAuthRateLimiter({
      maxFailures: 2,
      windowMs: 10_000,
      blockMs: 5_000,
      now: () => new Date(nowMs),
    });

    limiter.recordFailure("1.2.3.4");
    expect(limiter.isBlocked("1.2.3.4")).toBe(false);
    limiter.recordFailure("1.2.3.4");
    expect(limiter.isBlocked("1.2.3.4")).toBe(true);
    expect(limiter.isBlocked("5.6.7.8")).toBe(false);

    nowMs += 4_999;
    expect(limiter.isBlocked("1.2.3.4")).toBe(true);
    nowMs += 1;
    expect(limiter.isBlocked("1.2.3.4")).toBe(false);
  });

  it("forgets failures older than the window and resets on success", () => {
    let nowMs = Date.parse("2026-12-31T10:00:00.000Z");
    const limiter = new WorkerAuthRateLimiter({
      maxFailures: 2,
      windowMs: 10_000,
      blockMs: 5_000,
      now: () => new Date(nowMs),
    });

    limiter.recordFailure("ip");
    nowMs += 11_000;
    limiter.recordFailure("ip");
    expect(limiter.isBlocked("ip")).toBe(false);
    limiter.recordSuccess("ip");
    limiter.recordFailure("ip");
    expect(limiter.isBlocked("ip")).toBe(false);
  });
});
