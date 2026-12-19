import type { OpenRouterProvider } from "../ai/openrouter-provider.js";
import { loadDocumentExtractionService } from "../ai/document-extraction.js";
import { SupabaseDocumentRequestRepository } from "../document-requests/supabase-repository.js";
import { AutomationOrchestratorService } from "./engine.js";
import { createLiveOrchestratorAdapters } from "./live-adapters.js";
import { SupabaseAutomationJobRepository } from "./supabase-repository.js";

export type OrchestratorRuntimeOptions = {
  aiProvider?: OpenRouterProvider;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  retryBaseMs?: number;
  retryMaxMs?: number;
};

/**
 * Wires the production orchestrator with live Supabase-backed adapters. The
 * runtime is disabled when Supabase is not configured; a partial Supabase
 * configuration fails startup rather than falling back to in-memory adapters.
 * AI extraction/mapping fails closed unless a server-side OpenRouter provider
 * is configured and customer consent is active.
 */
export function loadOrchestratorRuntime(
  env: Record<string, string | undefined>,
  options: OrchestratorRuntimeOptions = {},
): AutomationOrchestratorService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";

  if (url.length === 0 && serviceRoleKey.length === 0) {
    return undefined;
  }

  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }

  const supabase = {
    url,
    serviceRoleKey,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  };
  const provider = options.aiProvider;
  const extraction =
    provider === undefined
      ? undefined
      : loadDocumentExtractionService(env, provider, {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
          ...(options.now === undefined ? {} : { now: options.now }),
        });

  const repository = new SupabaseAutomationJobRepository(supabase);
  const documentRequestsRepository = new SupabaseDocumentRequestRepository(supabase);
  const adapters = createLiveOrchestratorAdapters({
    supabase,
    documentRequestsRepository,
    ...(extraction === undefined ? {} : { extraction }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });

  return new AutomationOrchestratorService({
    repository,
    adapters,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.retryBaseMs === undefined ? {} : { retryBaseMs: options.retryBaseMs }),
    ...(options.retryMaxMs === undefined ? {} : { retryMaxMs: options.retryMaxMs }),
  });
}
