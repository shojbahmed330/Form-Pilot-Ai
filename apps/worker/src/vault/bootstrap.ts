import {
  createClamAvDocumentScanner,
  createClamAvRunner,
  type ScanCommandRunner,
} from "./clamav-scanner.js";
import { processVaultScanJob, type VaultScanJob, type VaultScanJobResult } from "./scan-worker.js";
import { AzureVaultStorage } from "./azure-vault-storage.js";
import { SupabaseVaultScanStore } from "./supabase-vault-scan-store.js";
import { SupabaseVaultStorage } from "./supabase-vault-storage.js";
import type { VaultScanStorage } from "./scan-worker.js";
import type { VaultWorkerConfig } from "../config/vault-env.js";
import { createSafeLogger } from "../observability/logger.js";
import {
  createWorkerHealthServer,
  type WorkerHealthServer,
  type WorkerHealthState,
} from "../runtime/health.js";
import { VaultScanLoop } from "./scan-loop.js";
import { VaultScanRuntime } from "./runtime.js";
import { SupabaseVaultScanQueue } from "./supabase-vault-scan-queue.js";

export type VaultScanProcessorConfig = {
  supabaseUrl: string;
  serviceRoleKey: string;
  tempRoot: string;
  clamavBinary?: string;
  scanTimeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
  scanRunner?: ScanCommandRunner;
  now?: () => Date;
  randomId?: () => string;
  storage?: VaultScanStorage;
  storageProvider?: "supabase" | "azure";
  azureStorageAccountName?: string;
  azureStorageAccountKey?: string;
  azureStorageAccountUrl?: string;
};

/**
 * Composes the production vault scan pipeline: ClamAV document scanner,
 * Supabase Storage quarantine/clean movement, and trusted scan-state RPCs.
 * The caller supplies already-authorized job metadata; this factory does not
 * discover or trust jobs from a client.
 */
export function createVaultScanProcessor(
  config: VaultScanProcessorConfig,
): (job: VaultScanJob) => Promise<VaultScanJobResult> {
  const scanner = createClamAvDocumentScanner({
    runner: config.scanRunner ?? createClamAvRunner(config.clamavBinary),
    ...(config.now === undefined ? {} : { now: config.now }),
  });
  const storage =
    config.storage ??
    (config.storageProvider === "azure"
      ? new AzureVaultStorage({
          accountName: config.azureStorageAccountName ?? "",
          accountKey: config.azureStorageAccountKey ?? "",
          ...(config.azureStorageAccountUrl === undefined
            ? {}
            : { accountUrl: config.azureStorageAccountUrl }),
          tempRoot: config.tempRoot,
          ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
          ...(config.maxBytes === undefined ? {} : { maxBytes: config.maxBytes }),
          ...(config.now === undefined ? {} : { now: config.now }),
          ...(config.randomId === undefined ? {} : { randomId: config.randomId }),
        })
      : new SupabaseVaultStorage({
          url: config.supabaseUrl,
          serviceRoleKey: config.serviceRoleKey,
          tempRoot: config.tempRoot,
          ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
          ...(config.maxBytes === undefined ? {} : { maxBytes: config.maxBytes }),
          ...(config.randomId === undefined ? {} : { randomId: config.randomId }),
        }));
  const store = new SupabaseVaultScanStore({
    url: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
  });

  return (job) =>
    processVaultScanJob(job, {
      scanner,
      storage,
      store,
      ...(config.now === undefined ? {} : { now: config.now }),
      ...(config.scanTimeoutMs === undefined ? {} : { timeoutMs: config.scanTimeoutMs }),
    });
}

export type VaultScanRuntimeOptions = {
  fetchImpl?: typeof fetch;
  scanRunner?: ScanCommandRunner;
  health?: WorkerHealthServer;
  now?: () => Date;
};

/**
 * Wires the full vault scan service: RPC queue, ClamAV pipeline, polling loop,
 * and health server. Tests inject fetch/scanner/health; production uses the
 * parsed environment unchanged.
 */
export function createVaultScanRuntime(
  config: VaultWorkerConfig,
  options: VaultScanRuntimeOptions = {},
): VaultScanRuntime {
  const logger = createSafeLogger({
    service: "worker-vault",
    level: config.logLevel,
  });
  const healthState: WorkerHealthState = {
    status: "starting",
    workerId: config.workerId,
    pool: "vault",
    activeJobs: 0,
    startedAt: options.now?.() ?? new Date(),
  };
  const health = options.health ?? createWorkerHealthServer(healthState);
  const queue = new SupabaseVaultScanQueue({
    url: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
    leaseMs: config.leaseMs,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  });
  const process = createVaultScanProcessor({
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
    tempRoot: config.tempRoot,
    clamavBinary: config.clamavBinary,
    scanTimeoutMs: config.scanTimeoutMs,
    ...(config.storageProvider === undefined ? {} : { storageProvider: config.storageProvider }),
    ...(config.azureStorageAccountName === undefined
      ? {}
      : { azureStorageAccountName: config.azureStorageAccountName }),
    ...(config.azureStorageAccountKey === undefined
      ? {}
      : { azureStorageAccountKey: config.azureStorageAccountKey }),
    ...(config.azureStorageAccountUrl === undefined
      ? {}
      : { azureStorageAccountUrl: config.azureStorageAccountUrl }),
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.scanRunner === undefined ? {} : { scanRunner: options.scanRunner }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const loop = new VaultScanLoop({
    config: {
      workerId: config.workerId,
      maxJobsPerCycle: config.maxJobsPerCycle,
      retryBaseMs: config.retryBaseMs,
      retryMaxMs: config.retryMaxMs,
    },
    queue,
    process,
    logger,
    onActiveJobsChange: (activeJobs) => {
      healthState.activeJobs = activeJobs;
    },
  });

  return new VaultScanRuntime({
    config: {
      workerId: config.workerId,
      healthHost: config.healthHost,
      healthPort: config.healthPort,
      intervalMs: config.intervalMs,
    },
    loop,
    health,
    healthState,
    logger,
  });
}
