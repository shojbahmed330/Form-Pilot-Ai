import type {
  WorkerHealthAddress,
  WorkerHealthServer,
  WorkerHealthState,
} from "../runtime/health.js";
import type { BrowserWorkerCycleSummary } from "./job-loop.js";

export type BrowserWorkerRuntimeConfig = {
  workerId: string;
  healthHost: string;
  healthPort: number;
  intervalMs: number;
};

export type BrowserWorkerRuntimeLogger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

export type BrowserWorkerRuntimeDeps = {
  config: BrowserWorkerRuntimeConfig;
  loop: { runOnce(): Promise<BrowserWorkerCycleSummary> };
  health: WorkerHealthServer;
  healthState: WorkerHealthState;
  logger: BrowserWorkerRuntimeLogger;
};

function safeErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(code)) {
      return code;
    }
  }
  return "browser_cycle_failed";
}

/**
 * Browser worker runtime: readiness-gated queue polling with a single
 * in-flight cycle, bounded batches, and graceful shutdown. Production browser
 * execution is only performed when the Playwright runtime is configured.
 */
export class BrowserWorkerRuntime {
  private readonly state: WorkerHealthState;
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | null = null;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;
  private stopped = false;
  private healthAddress: WorkerHealthAddress | undefined;

  constructor(private readonly deps: BrowserWorkerRuntimeDeps) {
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
    if (this.startPromise !== null) return this.startPromise;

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
      this.deps.logger.info("browser.worker.ready", { intervalMs: this.deps.config.intervalMs });
    })();

    return this.startPromise;
  }

  async runOnce(): Promise<BrowserWorkerCycleSummary> {
    if (!this.isReady()) {
      throw new Error("Browser worker is not ready.");
    }
    return this.deps.loop.runOnce();
  }

  stop(): Promise<void> {
    if (this.stopPromise !== null) return this.stopPromise;

    this.stopped = true;
    this.state.status = "stopping";

    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }

    this.stopPromise = (async () => {
      if (this.inFlight !== null) await this.inFlight;
      await this.deps.health.stop();
      this.deps.logger.info("browser.worker.stopped");
    })();

    return this.stopPromise;
  }

  private tick(): void {
    if (this.stopped || this.inFlight !== null) return;

    this.inFlight = this.deps.loop
      .runOnce()
      .then((summary) => {
        if (summary.claimed > 0) {
          this.deps.logger.info("browser.job.cycle", {
            claimed: summary.claimed,
            completed: summary.completed,
            awaitingHandoff: summary.awaitingHandoff,
            needsReview: summary.needsReview,
            failed: summary.failed,
          });
        }
      })
      .catch((error: unknown) => {
        this.deps.logger.error("browser.job.cycle_failed", {
          errorCode: safeErrorCode(error),
        });
      })
      .finally(() => {
        this.inFlight = null;
      });
  }
}
