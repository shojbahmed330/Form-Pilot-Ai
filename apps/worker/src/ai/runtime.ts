import type {
  WorkerHealthAddress,
  WorkerHealthServer,
  WorkerHealthState,
} from "../runtime/health.js";
import { safeErrorCode } from "./errors.js";
import type { AiWorkerCycleSummary } from "./job-loop.js";

export type AiWorkerRuntimeConfig = {
  workerId: string;
  healthHost: string;
  healthPort: number;
  intervalMs: number;
};

export type AiWorkerRuntimeLogger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

export type AiWorkerRuntimeDeps = {
  config: AiWorkerRuntimeConfig;
  loop: { runOnce(): Promise<AiWorkerCycleSummary> };
  health: WorkerHealthServer;
  healthState: WorkerHealthState;
  logger: AiWorkerRuntimeLogger;
};

/**
 * AI worker runtime: readiness-gated queue polling with a single in-flight
 * cycle, bounded batches, and graceful shutdown that lets an active job finish.
 */
export class AiWorkerRuntime {
  private readonly state: WorkerHealthState;
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | null = null;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;
  private stopped = false;
  private healthAddress: WorkerHealthAddress | undefined;

  constructor(private readonly deps: AiWorkerRuntimeDeps) {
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
      this.deps.logger.info("ai.worker.ready", { intervalMs: this.deps.config.intervalMs });
    })();

    return this.startPromise;
  }

  async runOnce(): Promise<AiWorkerCycleSummary> {
    if (!this.isReady()) {
      throw new Error("AI worker is not ready.");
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
      this.deps.logger.info("ai.worker.stopped");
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
          this.deps.logger.info("ai.job.cycle", {
            claimed: summary.claimed,
            completed: summary.completed,
            retried: summary.retried,
            failed: summary.failed,
          });
        }
      })
      .catch((error: unknown) => {
        this.deps.logger.error("ai.job.cycle_failed", {
          errorCode: safeErrorCode(error, "ai_cycle_failed"),
        });
      })
      .finally(() => {
        this.inFlight = null;
      });
  }
}
