import { readFileSync } from "node:fs";

export type WorkerApiRuntimeConfig = {
  baseUrl: string;
  token: string;
  timeoutMs: number;
};

function readTimeout(value: string | undefined): number {
  const raw = value?.trim();
  if (raw === undefined || raw.length === 0) return 10_000;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 500 || parsed > 60_000) {
    throw new Error("WORKER_API_TIMEOUT_MS must be an integer between 500 and 60000.");
  }
  return parsed;
}

function normalizeBaseUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("WORKER_API_BASE_URL must be a valid URL.");
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new Error("WORKER_API_BASE_URL must use HTTPS except localhost development.");
  }
  if (
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    throw new Error("WORKER_API_BASE_URL must not contain credentials, query, or fragment.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function readTokenFile(path: string, readFile: (path: string) => string): string {
  let raw: string;
  try {
    raw = readFile(path);
  } catch {
    throw new Error("WORKER_API_TOKEN_FILE could not be read.");
  }
  const token = raw.trim();
  if (token.length < 32 || /\s/.test(token)) {
    throw new Error("Worker API token file content is invalid.");
  }
  return token;
}

/**
 * Loads API-mediation settings without placing the worker control token in an
 * environment variable value. The token is read from a mounted secret file.
 */
export function parseWorkerApiRuntimeConfig(
  env: Record<string, string | undefined>,
  options: { readFile?: (path: string) => string } = {},
): WorkerApiRuntimeConfig | undefined {
  const baseUrlRaw = env.WORKER_API_BASE_URL?.trim() ?? "";
  const tokenFile = env.WORKER_API_TOKEN_FILE?.trim() ?? "";
  const timeoutMs = readTimeout(env.WORKER_API_TIMEOUT_MS);

  if (baseUrlRaw.length === 0 && tokenFile.length === 0) {
    return undefined;
  }
  if (baseUrlRaw.length === 0 || tokenFile.length === 0) {
    throw new Error("WORKER_API_BASE_URL and WORKER_API_TOKEN_FILE must be configured together.");
  }

  const readFile = options.readFile ?? ((path: string) => readFileSync(path, "utf8"));
  return {
    baseUrl: normalizeBaseUrl(baseUrlRaw),
    token: readTokenFile(tokenFile, readFile),
    timeoutMs,
  };
}
