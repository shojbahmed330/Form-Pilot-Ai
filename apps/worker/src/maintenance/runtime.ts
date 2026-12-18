import type { MaintenanceWorkerConfig } from "../config/maintenance-env.js";
import { createSafeLogger, type SafeLogger } from "../observability/logger.js";
import {
  createWorkerHealthServer,
  type WorkerHealthAddress,
  type WorkerHealthServer,
  type WorkerHealthState,
} from "../runtime/health.js";
import { SupabaseMaintenanceStore, type MaintenanceStore } from "./supabase-maintenance-store.js";

export type MaintenanceCycleSummary = {
  expiredHandoffs: number;
  expiredAuthorizations: number;
  purgedEvidence: number;
};

export type MaintenanceRuntimeOptions = {
  store?: MaintenanceStore;
  health?: WorkerHealthServer;
  logger?: SafeLogger;
  now?: () => Date;
  fetchImpl?: typeof fetch;
};

export class MaintenanceRuntime {
  private readonly config: MaintenanceWorkerConfig;
  private readonly store: MaintenanceStore;
  private readonly logger: SafeLogger;
  private readonly now: () => Date;
  private readonly health: WorkerHealthServer;
  private readonly state: WorkerHealthState;
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | null = null;
  private stopped = false;
  private healthAddress: WorkerHealthAddress | undefined;

  constructor(config: MaintenanceWorkerConfig, options: MaintenanceRuntimeOptions = {}) {
    this.config = config;
    this.logger =
      options.logger ?? createSafeLogger({ service: "worker-maintenance", level: config.logLevel });
    this.now = options.now ?? (() => new Date());
    this.store =
      options.store ??
      new SupabaseMaintenanceStore({
        url: config.supabaseUrl,
        serviceRoleKey: config.supabaseServiceRoleKey,
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      });
    this.state = {
      status: "starting",
      workerId: config.workerId,
      pool: "maintenance",
      activeJobs: 0,
      startedAt: this.now(),
    };
    this.health = options.health ?? createWorkerHealthServer(this.state);
  }

  getHealthAddress(): WorkerHealthAddress | undefined {
    return this.healthAddress;
  }

  async start(): Promise<void> {
    this.healthAddress = await this.health.start(this.config.healthHost, this.config.healthPort);
    if (this.stopped) {
      await this.health.stop();
      return;
    }
    this.state.status = "ready";
    this.timer = setInterval(() => {
      void this.tick();
    }, this.config.intervalMs);
    this.timer.unref?.();
    this.logger.info("maintenance.worker.ready", { intervalMs: this.config.intervalMs });
  }

  async runOnce(): Promise<MaintenanceCycleSummary> {
    const nowIso = this.now().toISOString();
    this.state.activeJobs = 1;
    try {
      const expiredHandoffs = await this.store.expireHandoffs(nowIso);
      const expiredAuthorizations = await this.store.expireSubmitAuthorizations(nowIso);
      const purgedEvidence = await this.store.purgeDueEvidence(
        nowIso,
        this.config.evidencePurgeLimit,
      );
      const summary = { expiredHandoffs, expiredAuthorizations, purgedEvidence };
      this.logger.info("maintenance.cycle.completed", summary);
      return summary;
    } finally {
      this.state.activeJobs = 0;
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.state.status = "stopping";
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.inFlight !== null) {
      await this.inFlight;
    }
    await this.health.stop();
    this.logger.info("maintenance.worker.stopped");
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.inFlight !== null) return;
    this.inFlight = this.runOnce()
      .then(() => undefined)
      .catch(() => {
        this.logger.error("maintenance.cycle.failed", { errorCode: "maintenance_cycle_failed" });
      })
      .finally(() => {
        this.inFlight = null;
      });
  }
}
