import { buildDocumentRequestQrUrl } from "@formpilot/shared/requirements";
import { DocumentRequestService, type DocumentRequestResumeSink } from "./service.js";
import { SupabaseDocumentRequestRepository } from "./supabase-repository.js";

export type DocumentRequestRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  resumeSink?: DocumentRequestResumeSink;
};

/**
 * Wires the server-only Step 2 document-request service when Supabase and the
 * public portal QR base URL are configured. A missing configuration leaves the
 * routes disabled rather than falling back to an in-memory repository; a
 * partially configured environment fails startup.
 */
export function loadDocumentRequestDependencies(
  env: Record<string, string | undefined>,
  options: DocumentRequestRuntimeOptions = {},
): DocumentRequestService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const qrBaseUrl = env.DOCUMENT_REQUEST_QR_BASE_URL?.trim() ?? "";

  if (url.length === 0 && serviceRoleKey.length === 0 && qrBaseUrl.length === 0) {
    return undefined;
  }

  if (url.length === 0 || serviceRoleKey.length === 0 || qrBaseUrl.length === 0) {
    throw new Error(
      "SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and DOCUMENT_REQUEST_QR_BASE_URL must be configured together.",
    );
  }

  // Reuse the shared URL validator so the runtime and token issuance enforce
  // the same HTTPS/localhost rules.
  buildDocumentRequestQrUrl(qrBaseUrl, "a".repeat(43));

  const repository = new SupabaseDocumentRequestRepository({
    url,
    serviceRoleKey,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  });

  return new DocumentRequestService({
    repository,
    qrBaseUrl,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.resumeSink === undefined ? {} : { resumeSink: options.resumeSink }),
  });
}
