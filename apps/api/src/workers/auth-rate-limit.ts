export type WorkerAuthRateLimiterOptions = {
  maxFailures?: number;
  windowMs?: number;
  blockMs?: number;
  now?: () => Date;
  maxTrackedKeys?: number;
};

type FailureEntry = {
  failures: number[];
  blockedUntil: number;
};

/**
 * Small in-memory brute-force guard for worker token authentication. Invalid
 * tokens are counted per client key (IP); after maxFailures within windowMs,
 * that key is blocked for blockMs (HTTP 429), even if a later token is correct.
 * Successful authentication clears the counter. Tokens are never stored here.
 */
export class WorkerAuthRateLimiter {
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly blockMs: number;
  private readonly now: () => Date;
  private readonly maxTrackedKeys: number;
  private readonly entries = new Map<string, FailureEntry>();

  constructor(options: WorkerAuthRateLimiterOptions = {}) {
    this.maxFailures = options.maxFailures ?? 25;
    this.windowMs = options.windowMs ?? 60_000;
    this.blockMs = options.blockMs ?? 60_000;
    this.maxTrackedKeys = options.maxTrackedKeys ?? 5_000;
    this.now = options.now ?? (() => new Date());
    if (!Number.isInteger(this.maxFailures) || this.maxFailures < 1) {
      throw new Error("Worker auth limiter maxFailures must be positive.");
    }
    if (!Number.isInteger(this.windowMs) || this.windowMs < 1) {
      throw new Error("Worker auth limiter windowMs must be positive.");
    }
    if (!Number.isInteger(this.blockMs) || this.blockMs < 1) {
      throw new Error("Worker auth limiter blockMs must be positive.");
    }
  }

  isBlocked(key: string): boolean {
    const entry = this.entries.get(key);
    if (entry === undefined) return false;
    const nowMs = this.now().getTime();
    if (entry.blockedUntil > nowMs) return true;
    if (entry.blockedUntil !== 0) {
      this.entries.delete(key);
    }
    return false;
  }

  recordFailure(key: string): void {
    const nowMs = this.now().getTime();
    if (this.entries.size >= this.maxTrackedKeys && !this.entries.has(key)) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    const current = this.entries.get(key);
    const failures = (current?.failures ?? []).filter(
      (timestamp) => nowMs - timestamp < this.windowMs,
    );
    failures.push(nowMs);
    if (failures.length >= this.maxFailures) {
      this.entries.set(key, { failures: [], blockedUntil: nowMs + this.blockMs });
      return;
    }
    this.entries.set(key, { failures, blockedUntil: 0 });
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}
