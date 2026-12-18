import type { WorkerLogLevel } from "./env.js";
import { WORKER_LOG_LEVELS } from "./env.js";

export type MaintenanceWorkerConfig = {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  workerId: string;
  healthHost: string;
  healthPort: number;
  intervalMs: number;
  evidencePurgeLimit: number;
  logLevel: WorkerLogLevel;
};

const WORKER_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,120}$/;

function requireValue(env: Record<string, string | undefined>, name: string): string {
  const value = env[name]?.trim();
  if (value === undefined || value.length === 0) throw new Error(`${name} is required.`);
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
  min: number,
  max: number,
): number {
  const raw = env[name]?.trim();
  const value = raw === undefined || raw.length === 0 ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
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

export function parseMaintenanceWorkerEnv(
  env: Record<string, string | undefined>,
): MaintenanceWorkerConfig {
  const workerId = requireValue(env, "MAINTENANCE_WORKER_ID");
  if (!WORKER_ID_PATTERN.test(workerId)) {
    throw new Error("MAINTENANCE_WORKER_ID must be 1-120 characters of letters, digits, . _ : -");
  }

  return {
    supabaseUrl: normalizeSupabaseUrl(requireValue(env, "SUPABASE_URL")),
    supabaseServiceRoleKey: requireServiceRoleKey(requireValue(env, "SUPABASE_SERVICE_ROLE_KEY")),
    workerId,
    healthHost: env.MAINTENANCE_HEALTH_HOST?.trim() || "127.0.0.1",
    healthPort: parseInteger(env, "MAINTENANCE_HEALTH_PORT", 3_005, 0, 65_535),
    intervalMs: parseInteger(env, "MAINTENANCE_INTERVAL_MS", 60_000, 1_000, 3_600_000),
    evidencePurgeLimit: parseInteger(env, "MAINTENANCE_EVIDENCE_PURGE_LIMIT", 100, 1, 1000),
    logLevel: parseLogLevel(env),
  };
}
