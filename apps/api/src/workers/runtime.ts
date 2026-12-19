import { loadDocumentStorageRuntime } from "../documents/storage-runtime.js";
import type { WorkerRouteDeps } from "./routes.js";
import { parseJobTokenIssuerEnv } from "./job-token-issuer.js";
import { WorkerApiService } from "./service.js";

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
    ...(storage.provider === "azure"
      ? {
          loadObject: (input) =>
            storage.client.download({
              container: input.bucket,
              path: input.path,
            }),
        }
      : {}),
  });

  return {
    service,
    issuer,
    workerApiToken,
  };
}
