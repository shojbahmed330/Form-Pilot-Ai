import type { DocumentAccessDependencies } from "../app.js";
import { AzureBlobSignedUrlIssuer } from "./azure-signed-url-issuer.js";
import { loadDocumentStorageRuntime } from "./storage-runtime.js";
import { SupabaseDocumentAccessRepository } from "./supabase-repository.js";
import { SupabaseSignedUrlIssuer } from "./supabase-signed-url-issuer.js";

export type DocumentAccessRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

/**
 * Wires the server-only document access adapters when Supabase is configured.
 * Missing configuration leaves the route disabled (503) instead of silently
 * enabling an unauthenticated or in-memory path. A half-configured environment
 * fails startup so a deployment cannot run with an unintended fallback.
 */
export function loadDocumentAccessDependencies(
  env: Record<string, string | undefined>,
  options: DocumentAccessRuntimeOptions = {},
): DocumentAccessDependencies | undefined {
  const url = env.SUPABASE_URL?.trim();
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if ((url ?? "").length === 0 && (serviceRoleKey ?? "").length === 0) {
    return undefined;
  }

  if ((url ?? "").length === 0 || (serviceRoleKey ?? "").length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }

  const config = {
    url: url!,
    serviceRoleKey: serviceRoleKey!,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  };

  const storage = loadDocumentStorageRuntime(env, {
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });

  return {
    repository: new SupabaseDocumentAccessRepository(config),
    issuer:
      storage.provider === "azure"
        ? new AzureBlobSignedUrlIssuer({ client: storage.client })
        : new SupabaseSignedUrlIssuer({
            ...config,
            ...(options.now === undefined ? {} : { now: options.now }),
          }),
  };
}
