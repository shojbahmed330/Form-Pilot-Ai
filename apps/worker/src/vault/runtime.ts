import type {
  WorkerHealthAddress,
  WorkerHealthServer,
  WorkerHealthState,
} from "../runtime/health.js";
import type { VaultScanCycleSummary } from "./scan-loop.js";

export type VaultScanRuntimeConfig = {
  workerId: string;
  healthHost: string;
  healthPort: number;
  intervalMs: number;
};

export type VaultScanRuntimeLogger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

export type VaultScanRuntimeDeps = {
  config: VaultScanRuntimeConfig;
  loop: { runOnce(): Promise<VaultScanCycleSummary> };
  health: WorkerHealthServer;
  healthState: WorkerHealthState;
  logger: VaultScanRuntimeLogger;
};

/**
 * Vault scan worker runtime: readiness-gated polling with a single in-flight
 * cycle, bounded batches inside the loop, and graceful shutdown that lets the
 * active ClamAV scan finish before the health server closes.
 */
export class VaultScanRuntime {
  private readonly state: WorkerHealthState;
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | null = null;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;
  private stopped = false;
  private healthAddress: WorkerHealthAddress | undefined;

  constructor(private readonly deps: VaultScanRuntimeDeps) {
    this.state = deps.healthState;
    this.state.status = "starting";
    this.state.workerId = deps.config.workerId;
  }

  isReady(): boolean {
    return this.state.status === "ready" && !this.stopped;
  }

  getHealthState(): WorkerHealthState {
    return { ...this.state };
  }

  getHealthAddress(): WorkerHealthAddress | undefined {
    return this.healthAddress;
  }

  start(): Promise<void> {
    if (this.startPromise !== null) {
      return this.startPromise;
    }

    this.startPromise = (async () => {
      this.healthAddress = await this.deps.health.start(
        this.deps.config.healthHost,
        this.deps.config.healthPort,
      );

      if (this.stopped) {
        await this.deps.health.stop();
        return;
      }

      this.state.status = "ready";
      this.timer = setInterval(() => this.tick(), this.deps.config.intervalMs);
      this.timer.unref?.();
      this.deps.logger.info("vault.worker.ready", { intervalMs: this.deps.config.intervalMs });
    })();

    return this.startPromise;
  }

  async runOnce(): Promise<VaultScanCycleSummary> {
    if (!this.isReady()) {
      throw new Error("Vault scan worker is not ready.");
    }

    return this.deps.loop.runOnce();
  }

  stop(): Promise<void> {
    if (this.stopPromise !== null) {
      return this.stopPromise;
    }

    this.stopped = true;
    this.state.status = "stopping";

    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }

    this.stopPromise = (async () => {
      if (this.inFlight !== null) {
        await this.inFlight;
      }

      await this.deps.health.stop();
      this.deps.logger.info("vault.worker.stopped");
    })();

    return this.stopPromise;
  }

  private tick(): void {
    if (this.stopped || this.inFlight !== null) {
      return;
    }

    this.inFlight = this.deps.loop
      .runOnce()
      .then((summary) => {
        if (summary.claimed > 0) {
          this.deps.logger.info("vault.scan.cycle", {
            claimed: summary.claimed,
            completed: summary.completed,
            retried: summary.retried,
            failed: summary.failed,
          });
        }
      })
      .catch((error: unknown) => {
        this.deps.logger.error("vault.scan.cycle_failed", {
          errorCode: errorCode(error),
        });
      })
      .finally(() => {
        this.inFlight = null;
      });
  }
}

function errorCode(error: unknown): string {
  if (error instanceof Error) {
    const code = error.message
      .toLowerCase()
      .replace(/[^a-z0-9._:-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 120);

    if (code.length > 0) {
      return code;
    }
  }

  return "unknown_error";
}
