import {
  createClamAvDocumentScanner,
  createClamAvRunner,
  type ScanCommandRunner,
} from "./clamav-scanner.js";
import { processVaultScanJob, type VaultScanJob, type VaultScanJobResult } from "./scan-worker.js";
import { SupabaseVaultScanStore } from "./supabase-vault-scan-store.js";
import { SupabaseVaultStorage } from "./supabase-vault-storage.js";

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
  const storage = new SupabaseVaultStorage({
    url: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    tempRoot: config.tempRoot,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
    ...(config.maxBytes === undefined ? {} : { maxBytes: config.maxBytes }),
    ...(config.randomId === undefined ? {} : { randomId: config.randomId }),
  });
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
