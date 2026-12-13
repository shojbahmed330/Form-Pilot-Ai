import type { DeletionClock, DeletionRunOutcome } from "./types.js";
import type { DeletionHealthAddress, DeletionHealthServer, DeletionHealthState } from "./health.js";
import type { RestoreGate } from "./restore-gate.js";

export type DeletionWorkerLoop = {
  start(): void;
  stop(): Promise<void>;
  runOnce(): Promise<DeletionRunOutcome[]>;
};

export type DeletionMonitor = {
  run(): Promise<unknown>;
};

export type DeletionRuntimeConfig = {
  workerId: string;
  healthHost: string;
  healthPort: number;
  intervalMs: number;
  gateRetryMs: number;
};

export type DeletionRuntimeDependencies = {
  config: DeletionRuntimeConfig;
  gate: RestoreGate;
  worker: DeletionWorkerLoop;
  monitor?: DeletionMonitor;
  health: DeletionHealthServer;
  healthState: DeletionHealthState;
  clock: DeletionClock;
  logger: {
    info(event: string, fields?: Record<string, unknown>): void;
    warn(event: string, fields?: Record<string, unknown>): void;
    error(event: string, fields?: Record<string, unknown>): void;
  };
};

/**
 * Dedicated deletion worker runtime. The health server starts first, then the
 * restore gate runs before readiness and before the deletion loop starts. A
 * blocked gate keeps readiness at 503 and retries; it never starts destructive
 * work or re-enables customer access.
 */
export class DeletionRuntime {
  private readonly state: DeletionHealthState;
  private gateTimer: NodeJS.Timeout | undefined;
  private monitorTimer: NodeJS.Timeout | undefined;
  private gateAttemptInFlight = false;
  private workerStarted = false;
  private stopped = false;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;

  constructor(private readonly deps: DeletionRuntimeDependencies) {
    this.state = deps.healthState;
    this.state.status = "starting";
    this.state.workerId = deps.config.workerId;
    this.state.restoreBlocked = true;
  }

  getHealthState(): DeletionHealthState {
    return { ...this.state };
  }

  isReady(): boolean {
    return this.state.status === "ready" && !this.state.restoreBlocked;
  }

  getHealthAddress(): DeletionHealthAddress | undefined {
    return this.healthAddress;
  }

  private healthAddress: DeletionHealthAddress | undefined;

  start(): Promise<void> {
    if (this.startPromise !== null) {
      return this.startPromise;
    }

    this.startPromise = (async () => {
      this.healthAddress = await this.deps.health.start(
        this.deps.config.healthHost,
        this.deps.config.healthPort,
      );
      await this.attemptGate();
    })();

    return this.startPromise;
  }

  async runOnce(): Promise<DeletionRunOutcome[]> {
    if (!this.isReady()) {
      throw new Error("Deletion worker is not ready.");
    }

    return this.deps.worker.runOnce();
  }

  stop(): Promise<void> {
    if (this.stopPromise !== null) {
      return this.stopPromise;
    }

    this.stopped = true;
    this.state.status = "stopping";

    this.stopPromise = (async () => {
      if (this.gateTimer !== undefined) {
        clearInterval(this.gateTimer);
        this.gateTimer = undefined;
      }

      if (this.monitorTimer !== undefined) {
        clearInterval(this.monitorTimer);
        this.monitorTimer = undefined;
      }

      if (this.workerStarted) {
        await this.deps.worker.stop();
        this.workerStarted = false;
      }

      await this.deps.health.stop();
    })();

    return this.stopPromise;
  }

  private async attemptGate(): Promise<void> {
    if (this.stopped || this.gateAttemptInFlight) {
      return;
    }

    this.gateAttemptInFlight = true;

    try {
      const result = await this.deps.gate.runOnce();

      if (this.stopped) {
        return;
      }

      if (!this.deps.gate.isReady()) {
        this.block(result.failed.length > 0 ? "restore_replay_failed" : "restore_replay_blocked");
        return;
      }

      this.state.restoreBlocked = false;
      this.state.status = "ready";

      if (!this.workerStarted) {
        this.deps.worker.start();
        this.workerStarted = true;
        this.startMonitor();
      }

      this.deps.logger.info("deletion.worker.ready", {
        scanned: result.scanned,
        blocked: result.blocked,
        purged: result.purged,
      });
    } catch (error) {
      this.block(errorCodeFromUnknown(error));
    } finally {
      this.gateAttemptInFlight = false;
    }
  }

  private block(detailCode: string): void {
    this.state.status = "blocked";
    this.state.restoreBlocked = true;
    this.deps.logger.error("deletion.worker.restore_blocked", { detailCode });
    this.scheduleGateRetry();
  }

  private scheduleGateRetry(): void {
    if (this.gateTimer !== undefined || this.stopped) {
      return;
    }

    this.gateTimer = setInterval(() => {
      if (this.stopped) {
        return;
      }

      void this.attemptGate();
    }, this.deps.config.gateRetryMs);
    this.gateTimer.unref?.();
  }

  private startMonitor(): void {
    if (this.deps.monitor === undefined || this.monitorTimer !== undefined) {
      return;
    }

    this.monitorTimer = setInterval(() => {
      void this.deps.monitor?.run().catch(() => undefined);
    }, this.deps.config.intervalMs);
    this.monitorTimer.unref?.();
  }
}

function errorCodeFromUnknown(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
      .toLowerCase()
      .replace(/[^a-z0-9._:-]+/g, "_")
      .slice(0, 120);
  }

  return "unknown_error";
}
