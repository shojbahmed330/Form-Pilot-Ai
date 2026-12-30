import { DocumentUploadService } from "./upload-service.js";
import { loadDocumentStorageRuntime } from "./storage-runtime.js";

export type DocumentUploadRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

/**
 * Virus scanning is disabled by default because the Vault/ClamAV worker is not
 * deployed. Set DOCUMENT_SCAN_ENABLED=true only when that worker is running.
 */
export function parseDocumentScanEnabled(env: Record<string, string | undefined>): boolean {
  return env.DOCUMENT_SCAN_ENABLED?.trim().toLowerCase() === "true";
}

/**
 * Wires API-mediated document upload when Supabase (auth/database) and the
 * selected storage provider are configured. Missing Supabase config leaves the
 * upload route disabled; partial configuration fails startup.
 */
export function loadDocumentUploadService(
  env: Record<string, string | undefined>,
  options: DocumentUploadRuntimeOptions = {},
): DocumentUploadService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";

  if (url.length === 0 && serviceRoleKey.length === 0) {
    return undefined;
  }
  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }

  const runtime = loadDocumentStorageRuntime(env, {
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });

  return new DocumentUploadService({
    supabase: {
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    },
    storage: runtime.storage,
    scanEnabled: parseDocumentScanEnabled(env),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}
