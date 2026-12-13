export class ConcurrencyGate {
  private readonly limit: number;
  private active = 0;

  constructor(limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("Concurrency limit must be a positive integer.");
    }

    this.limit = limit;
  }

  tryAcquire(): boolean {
    if (this.active >= this.limit) {
      return false;
    }

    this.active += 1;
    return true;
  }

  release(): void {
    if (this.active === 0) {
      throw new Error("Cannot release a concurrency slot that is not held.");
    }

    this.active -= 1;
  }

  activeCount(): number {
    return this.active;
  }

  maxConcurrency(): number {
    return this.limit;
  }
}
