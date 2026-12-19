import type { CustomerId } from "@formpilot/shared/domain-ids";
import type { DeletionWorkerConfig } from "../config/deletion-env.js";
import { createSafeLogger } from "../observability/logger.js";
import { CustomerKeyRing } from "./crypto-erasure.js";
import { DeletionDeadlineMonitor } from "./deadline-monitor.js";
import { createDeletionHealthServer, type DeletionHealthState } from "./health.js";
import { JsonlDeletionLedger } from "./ledger.js";
import { RestoreGate } from "./restore-gate.js";
import { replayDeletionLedger } from "./restore-protection.js";
import { DeletionRuntime } from "./runtime.js";
import { AzureStorageAdapter } from "./azure-storage.js";
import { SupabaseAuthAdminAdapter } from "./supabase-auth.js";
import { SupabaseCustomerDataStore } from "./supabase-database.js";
import { SupabaseDeletionStore } from "./supabase-deletion-store.js";
import { SupabaseStorageAdapter } from "./supabase-storage.js";
import type {
  AccessBlockPort,
  CachePurgePort,
  DeletionAlert,
  DeletionAlertSink,
  DeletionClock,
  DeletionPolicy,
  DeletionRunnerDependencies,
  DeletionStore,
} from "./types.js";
import { createDeletionWorker } from "./worker.js";
import { HmacCustomerReferenceHasher } from "./hasher.js";

class LoggerAlertSink implements DeletionAlertSink {
  constructor(private readonly logger: ReturnType<typeof createSafeLogger>) {}

  async raise(alert: DeletionAlert): Promise<void> {
    this.logger.error("deletion.alert", {
      code: alert.code,
      severity: alert.severity,
      requestId: alert.requestId ?? null,
      detailCode: alert.detailCode ?? null,
    });
  }
}

class RequestBackedAccessBlock implements AccessBlockPort {
  constructor(private readonly store: DeletionStore) {}

  async activate(): Promise<void> {
    // The durable deletion request is the authoritative block and is checked by RLS.
  }

  async isBlocked(customerId: CustomerId): Promise<boolean> {
    return (await this.store.findRequestByCustomer(customerId)) !== undefined;
  }
}

class NoopCache implements CachePurgePort {
  async purgeCustomer(): Promise<{ purgedKeys: number }> {
    return { purgedKeys: 0 };
  }
}

export function createDeletionRuntime(config: DeletionWorkerConfig): DeletionRuntime {
  const logger = createSafeLogger({
    service: "worker-deletion",
    level: config.logLevel,
  });
  const clock: DeletionClock = { now: () => new Date() };
  const alerts = new LoggerAlertSink(logger);
  const store = new SupabaseDeletionStore({
    url: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
  });
  const customerData = new SupabaseCustomerDataStore({
    url: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
  });
  const auth = new SupabaseAuthAdminAdapter({
    url: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
  });
  const storage =
    config.storageProvider === "azure"
      ? new AzureStorageAdapter({
          accountName: config.azureStorageAccountName ?? "",
          accountKey: config.azureStorageAccountKey ?? "",
          ...(config.azureStorageAccountUrl === undefined
            ? {}
            : { accountUrl: config.azureStorageAccountUrl }),
        })
      : new SupabaseStorageAdapter({
          url: config.supabaseUrl,
          serviceRoleKey: config.supabaseServiceRoleKey,
        });
  const ledger = new JsonlDeletionLedger(config.ledgerPath);
  const keys = new CustomerKeyRing();
  const hasher = new HmacCustomerReferenceHasher(config.tombstoneHmacKey);
  const accessBlock = new RequestBackedAccessBlock(store);
  const cache = new NoopCache();

  const policy: DeletionPolicy = {
    retry: { baseDelayMs: config.retryBaseMs, maxDelayMs: config.retryMaxMs },
    maxAttempts: config.maxAttempts,
    leaseMs: config.leaseMs,
    storagePrefix: (customerId) => `customers/${customerId}/`,
    backup: {
      dailyBackupRetentionDays: config.dailyBackupRetentionDays,
      pitrEnabled: config.pitrEnabled,
      ...(config.pitrRetentionDays === undefined
        ? {}
        : { pitrRetentionDays: config.pitrRetentionDays }),
      managedBackupSelectiveDelete: false,
    },
    requireAuthAbsence: true,
  };

  const runnerDeps: DeletionRunnerDependencies = {
    store,
    customerData,
    auth,
    storage,
    accessBlock,
    cache,
    keys,
    hasher,
    ledger,
    alerts,
    logger,
    clock,
    workerId: config.workerId,
    policy,
  };

  const gate = new RestoreGate({
    replay: () =>
      replayDeletionLedger({
        ledger,
        store,
        customerData,
        auth,
        alerts,
        clock,
      }),
    alerts,
    clock,
  });

  const worker = createDeletionWorker(runnerDeps, {
    intervalMs: config.intervalMs,
    maxJobsPerCycle: config.maxJobsPerCycle,
  });

  const monitor = new DeletionDeadlineMonitor({
    store,
    alerts,
    clock,
    staleAfterMs: Math.max(config.intervalMs * 3, 60_000),
    backupWarningWindowMs: 24 * 60 * 60 * 1000,
  });

  const healthState: DeletionHealthState = {
    status: "starting",
    workerId: config.workerId,
    restoreBlocked: true,
    activeJobs: 0,
    startedAt: clock.now(),
  };
  const health = createDeletionHealthServer(healthState);

  return new DeletionRuntime({
    config: {
      workerId: config.workerId,
      healthHost: config.healthHost,
      healthPort: config.healthPort,
      intervalMs: config.intervalMs,
      gateRetryMs: config.gateRetryMs,
    },
    gate,
    worker,
    monitor,
    health,
    healthState,
    clock,
    logger,
  });
}
