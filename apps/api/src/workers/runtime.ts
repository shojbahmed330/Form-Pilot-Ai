import { loadDocumentStorageRuntime } from "../documents/storage-runtime.js";
import type { WorkerRouteDeps } from "./routes.js";
import { parseJobTokenIssuerEnv } from "./job-token-issuer.js";
import { WorkerApiService } from "./service.js";
import { WorkerTokenAdminService } from "./token-admin-service.js";
import { WorkerTokenService } from "./token-service.js";

export type WorkerApiRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

/**
 * Wires API-mediated worker endpoints when Supabase, a shared worker control
 * token, and an Ed25519 job-token signing key are configured. Missing config
 * leaves the internal worker routes disabled; partial config fails startup
 * rather than running with an unintended fallback.
 */
export function loadWorkerApiDependencies(
  env: Record<string, string | undefined>,
  options: WorkerApiRuntimeOptions = {},
): WorkerRouteDeps | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const workerApiToken = env.WORKER_API_TOKEN?.trim() ?? "";
  const privateKeyConfigured = (env.WORKER_JOB_TOKEN_PRIVATE_KEY?.trim() ?? "").length > 0;

  if (
    url.length === 0 &&
    serviceRoleKey.length === 0 &&
    workerApiToken.length === 0 &&
    !privateKeyConfigured
  ) {
    return undefined;
  }

  if (
    url.length === 0 ||
    serviceRoleKey.length === 0 ||
    workerApiToken.length === 0 ||
    !privateKeyConfigured
  ) {
    throw new Error(
      "SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, WORKER_API_TOKEN, and WORKER_JOB_TOKEN_PRIVATE_KEY must be configured together.",
    );
  }

  if (workerApiToken.length < 32 || /\s/.test(workerApiToken)) {
    throw new Error("WORKER_API_TOKEN must be at least 32 characters without whitespace.");
  }

  // Optional per-shop worker tokens (comma/whitespace separated). The primary
  // WORKER_API_TOKEN stays supported; each extra token lets a shop PC have its
  // own revocable credential without changing the shared worker protocol.
  const extraTokensRaw = env.WORKER_API_TOKENS?.trim() ?? "";
  const workerApiTokens = [
    ...new Set(
      extraTokensRaw
        .split(/[\s,]+/)
        .map((token) => token.trim())
        .filter((token) => token.length > 0),
    ),
  ];
  for (const token of workerApiTokens) {
    if (token.length < 32 || /\s/.test(token)) {
      throw new Error(
        "WORKER_API_TOKENS entries must be at least 32 characters without whitespace.",
      );
    }
  }

  const issuer = parseJobTokenIssuerEnv(env, options);
  if (issuer === undefined) {
    return undefined;
  }

  const storage = loadDocumentStorageRuntime(env, {
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const service = new WorkerApiService({
    supabase: {
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    },
    issuer,
    ...(options.now === undefined ? {} : { now: options.now }),
    loadObject: (input) =>
      storage.storage.download({
        bucket: input.bucket,
        path: input.path,
      }),
  });

  const supabase = {
    url,
    serviceRoleKey,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  };
  const tokenService = new WorkerTokenService({
    supabase,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  // Legacy env tokens stay enabled by default so existing workers keep running.
  // Set WORKER_LEGACY_TOKENS_ENABLED=false after all shops migrate to DB tokens.
  const legacyWorkerTokensEnabled =
    env.WORKER_LEGACY_TOKENS_ENABLED?.trim().toLowerCase() !== "false";

  return {
    service,
    issuer,
    workerApiToken,
    ...(workerApiTokens.length === 0 ? {} : { workerApiTokens }),
    tokenService,
    legacyWorkerTokensEnabled,
  };
}

export function loadWorkerTokenAdminService(
  env: Record<string, string | undefined>,
  options: { fetchImpl?: typeof fetch; now?: () => Date } = {},
): WorkerTokenAdminService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (url.length === 0 && serviceRoleKey.length === 0) return undefined;
  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }
  return new WorkerTokenAdminService({
    supabase: {
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    },
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}
