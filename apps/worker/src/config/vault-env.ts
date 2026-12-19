import { isAbsolute } from "node:path";
import type { WorkerLogLevel } from "./env.js";
import { WORKER_LOG_LEVELS } from "./env.js";

export type VaultWorkerConfig = {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  workerId: string;
  tempRoot: string;
  healthHost: string;
  healthPort: number;
  intervalMs: number;
  maxJobsPerCycle: number;
  leaseMs: number;
  clamavBinary: string;
  scanTimeoutMs: number;
  retryBaseMs: number;
  retryMaxMs: number;
  logLevel: WorkerLogLevel;
  storageProvider?: "supabase" | "azure";
  azureStorageAccountName?: string;
  azureStorageAccountKey?: string;
  azureStorageAccountUrl?: string;
};

const WORKER_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,120}$/;

export function parseVaultWorkerEnv(env: Record<string, string | undefined>): VaultWorkerConfig {
  const supabaseUrl = normalizeSupabaseUrl(requireValue(env, "SUPABASE_URL"));
  const supabaseServiceRoleKey = requireServiceRoleKey(
    requireValue(env, "SUPABASE_SERVICE_ROLE_KEY"),
  );
  const workerId = requireWorkerId(requireValue(env, "VAULT_WORKER_ID"));
  const tempRoot = requireAbsolutePath(requireValue(env, "VAULT_SCAN_TEMP_DIR"));
  const healthHost = requireValueOrDefault(env, "VAULT_HEALTH_HOST", "127.0.0.1");
  const healthPort = parseInteger(env, "VAULT_HEALTH_PORT", 3_004, 0, 65_535);
  const intervalMs = parseInteger(env, "VAULT_SCAN_INTERVAL_MS", 3_000, 250, 600_000);
  const maxJobsPerCycle = parseInteger(env, "VAULT_SCAN_BATCH_SIZE", 2, 1, 20);
  const leaseMs = parseInteger(env, "VAULT_SCAN_LEASE_MS", 120_000, 1_000, 3_600_000);
  const clamavBinary = requireNonEmpty(env, "CLAMAV_BINARY", "clamscan");
  const scanTimeoutMs = parseInteger(env, "VAULT_SCAN_TIMEOUT_MS", 60_000, 1_000, 600_000);
  const retryBaseMs = parseInteger(env, "VAULT_SCAN_RETRY_BASE_MS", 2_000, 100, 600_000);
  const retryMaxMs = parseInteger(env, "VAULT_SCAN_RETRY_MAX_MS", 300_000, retryBaseMs, 3_600_000);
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
      ? normalizeHttpsUrl(env.AZURE_STORAGE_ACCOUNT_URL.trim(), "AZURE_STORAGE_ACCOUNT_URL")
      : undefined;

  return {
    supabaseUrl,
    supabaseServiceRoleKey,
    workerId,
    tempRoot,
    healthHost,
    healthPort,
    intervalMs,
    maxJobsPerCycle,
    leaseMs,
    clamavBinary,
    scanTimeoutMs,
    retryBaseMs,
    retryMaxMs,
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

function normalizeHttpsUrl(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL.`);
  }
  if (url.protocol !== "https:") {
    throw new Error(`${name} must use HTTPS.`);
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

function requireNonEmpty(
  env: Record<string, string | undefined>,
  name: string,
  fallback: string,
): string {
  const raw = env[name];

  if (raw === undefined) {
    return fallback;
  }

  const value = raw.trim();

  if (value.length === 0) {
    throw new Error(`${name} must not be empty.`);
  }

  return value;
}

function requireWorkerId(value: string): string {
  if (!WORKER_ID_PATTERN.test(value)) {
    throw new Error("VAULT_WORKER_ID must be 1-120 characters of letters, digits, . _ : -");
  }

  return value;
}

function requireAbsolutePath(value: string): string {
  if (!isAbsolute(value)) {
    throw new Error("VAULT_SCAN_TEMP_DIR must be an absolute path.");
  }

  return value;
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

function parseLogLevel(env: Record<string, string | undefined>): WorkerLogLevel {
  const value = env.LOG_LEVEL?.trim() ?? "info";

  if (!WORKER_LOG_LEVELS.includes(value as WorkerLogLevel)) {
    throw new Error(`LOG_LEVEL must be one of: ${WORKER_LOG_LEVELS.join(", ")}.`);
  }

  return value as WorkerLogLevel;
}
