import { isAbsolute } from "node:path";
import type { WorkerLogLevel } from "./env.js";
import { WORKER_LOG_LEVELS } from "./env.js";

export type DeletionWorkerConfig = {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  workerId: string;
  tombstoneHmacKey: string;
  ledgerPath: string;
  healthHost: string;
  healthPort: number;
  intervalMs: number;
  gateRetryMs: number;
  maxJobsPerCycle: number;
  leaseMs: number;
  maxAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
  dailyBackupRetentionDays: number;
  pitrEnabled: boolean;
  pitrRetentionDays?: number;
  logLevel: WorkerLogLevel;
  storageProvider?: "supabase" | "azure";
  azureStorageAccountName?: string;
  azureStorageAccountKey?: string;
  azureStorageAccountUrl?: string;
};

export function parseDeletionWorkerEnv(
  env: Record<string, string | undefined>,
): DeletionWorkerConfig {
  const supabaseUrl = normalizeSupabaseUrl(requireValue(env, "SUPABASE_URL"));
  const supabaseServiceRoleKey = requireServiceRoleKey(
    requireValue(env, "SUPABASE_SERVICE_ROLE_KEY"),
  );
  const workerId = requireValue(env, "DELETION_WORKER_ID");
  const tombstoneHmacKey = requireHmacKey(requireValue(env, "DELETION_TOMBSTONE_HMAC_KEY"));
  const ledgerPath = requireLedgerPath(requireValue(env, "DELETION_LEDGER_PATH"));
  const healthHost = requireValueOrDefault(env, "DELETION_HEALTH_HOST", "127.0.0.1");
  const healthPort = parseInteger(env, "DELETION_HEALTH_PORT", 3_003, 0, 65_535);
  const intervalMs = parseInteger(env, "DELETION_INTERVAL_MS", 5_000, 1);
  const gateRetryMs = parseInteger(env, "DELETION_GATE_RETRY_MS", 30_000, 1);
  const maxJobsPerCycle = parseInteger(env, "DELETION_MAX_JOBS_PER_CYCLE", 10, 1);
  const leaseMs = parseInteger(env, "DELETION_LEASE_MS", 60_000, 1);
  const maxAttempts = parseInteger(env, "DELETION_MAX_ATTEMPTS", 6, 1);
  const retryBaseMs = parseInteger(env, "DELETION_RETRY_BASE_MS", 1_000, 1);
  const retryMaxMs = parseInteger(env, "DELETION_RETRY_MAX_MS", 60_000, retryBaseMs);
  const dailyBackupRetentionDays = parseInteger(env, "DELETION_DAILY_BACKUP_RETENTION_DAYS", 7, 0);
  const pitrEnabled = parseBoolean(env, "DELETION_PITR_ENABLED", false);
  const pitrRetentionDays = parseInteger(
    env,
    "DELETION_PITR_RETENTION_DAYS",
    pitrEnabled ? 7 : 0,
    0,
  );
  const logLevel = parseLogLevel(env);
  const providerRaw = env.DOCUMENT_STORAGE_PROVIDER?.trim().toLowerCase() ?? "";
  const storageProvider =
    providerRaw.length === 0 || providerRaw === "supabase"
      ? "supabase"
      : providerRaw === "azure"
        ? "azure"
        : undefined;
  if (storageProvider === undefined) {
    throw new Error("DOCUMENT_STORAGE_PROVIDER must be supabase or azure.");
  }
  const azureStorageAccountName =
    storageProvider === "azure"
      ? requireAzureAccountName(requireValue(env, "AZURE_STORAGE_ACCOUNT_NAME"))
      : undefined;
  const azureStorageAccountKey =
    storageProvider === "azure"
      ? requireAzureAccountKey(requireValue(env, "AZURE_STORAGE_ACCOUNT_KEY"))
      : undefined;
  const azureStorageAccountUrl =
    storageProvider === "azure" && env.AZURE_STORAGE_ACCOUNT_URL?.trim()
      ? normalizeAzureUrl(env.AZURE_STORAGE_ACCOUNT_URL.trim())
      : undefined;

  return {
    supabaseUrl,
    supabaseServiceRoleKey,
    workerId,
    tombstoneHmacKey,
    ledgerPath,
    healthHost,
    healthPort,
    intervalMs,
    gateRetryMs,
    maxJobsPerCycle,
    leaseMs,
    maxAttempts,
    retryBaseMs,
    retryMaxMs,
    dailyBackupRetentionDays,
    pitrEnabled,
    ...(pitrEnabled ? { pitrRetentionDays } : {}),
    logLevel,
    storageProvider,
    ...(azureStorageAccountName === undefined ? {} : { azureStorageAccountName }),
    ...(azureStorageAccountKey === undefined ? {} : { azureStorageAccountKey }),
    ...(azureStorageAccountUrl === undefined ? {} : { azureStorageAccountUrl }),
  };
}

function requireAzureAccountName(value: string): string {
  if (!/^[a-z0-9]{3,24}$/.test(value)) {
    throw new Error("AZURE_STORAGE_ACCOUNT_NAME must be 3-24 lowercase letters/digits.");
  }
  return value;
}

function requireAzureAccountKey(value: string): string {
  if (value.length < 16 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error("AZURE_STORAGE_ACCOUNT_KEY is invalid.");
  }
  return value;
}

function normalizeAzureUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("AZURE_STORAGE_ACCOUNT_URL must be a valid URL.");
  }
  if (url.protocol !== "https:") {
    throw new Error("AZURE_STORAGE_ACCOUNT_URL must use HTTPS.");
  }
  return url.toString().replace(/\/+$/, "");
}

function requireValue(env: Record<string, string | undefined>, name: string): string {
  const value = env[name]?.trim();

  if (value === undefined || value.length === 0) {
    throw new Error(`${name} is required.`);
  }

  return value;
}

function requireValueOrDefault(
  env: Record<string, string | undefined>,
  name: string,
  fallback: string,
): string {
  const value = env[name]?.trim();
  return value === undefined || value.length === 0 ? fallback : value;
}

function normalizeSupabaseUrl(value: string): string {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL.");
  }

  const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";

  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
    throw new Error("SUPABASE_URL must use HTTPS, except for localhost development.");
  }

  return url.toString().replace(/\/+$/, "");
}

function requireServiceRoleKey(value: string): string {
  if (value.length < 20 || /\s/.test(value)) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is invalid.");
  }

  return value;
}

function requireHmacKey(value: string): string {
  if (value.length < 16 || /\s/.test(value)) {
    throw new Error("DELETION_TOMBSTONE_HMAC_KEY must be at least 16 non-whitespace characters.");
  }

  return value;
}

function requireLedgerPath(value: string): string {
  if (!isAbsolute(value)) {
    throw new Error("DELETION_LEDGER_PATH must be an absolute path.");
  }

  return value;
}

function parseInteger(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  const raw = env[name]?.trim();
  const value = raw === undefined || raw.length === 0 ? fallback : Number(raw);

  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }

  return value;
}

function parseBoolean(
  env: Record<string, string | undefined>,
  name: string,
  fallback: boolean,
): boolean {
  const raw = env[name]?.trim().toLowerCase();

  if (raw === undefined || raw.length === 0) {
    return fallback;
  }

  if (raw === "true" || raw === "1") {
    return true;
  }

  if (raw === "false" || raw === "0") {
    return false;
  }

  throw new Error(`${name} must be true or false.`);
}

function parseLogLevel(env: Record<string, string | undefined>): WorkerLogLevel {
  const value = env.LOG_LEVEL?.trim() ?? "info";

  if (!WORKER_LOG_LEVELS.includes(value as WorkerLogLevel)) {
    throw new Error(`LOG_LEVEL must be one of: ${WORKER_LOG_LEVELS.join(", ")}.`);
  }

  return value as WorkerLogLevel;
}
