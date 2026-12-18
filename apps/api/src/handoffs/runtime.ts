import { HandoffService } from "./service.js";
import { SupabaseHandoffRepository } from "./supabase-repository.js";

export type HandoffRuntimeOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * Wires the server-only handoff API service when Supabase is configured.
 * Missing configuration leaves handoff routes disabled; partial configuration
 * fails startup. The repository never exposes credentials or OTPs.
 */
export function loadHandoffDependencies(
  env: Record<string, string | undefined>,
  options: HandoffRuntimeOptions = {},
): HandoffService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";

  if (url.length === 0 && serviceRoleKey.length === 0) {
    return undefined;
  }

  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }

  return new HandoffService({
    repository: new SupabaseHandoffRepository({
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    }),
  });
}
