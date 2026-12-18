import { AuditArchiveService } from "./service.js";
import { SupabaseAuditArchiveRepository } from "./supabase-repository.js";

export function loadAuditArchiveDependencies(
  env: Record<string, string | undefined>,
  options: { fetchImpl?: typeof fetch; now?: () => Date } = {},
): AuditArchiveService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";

  if (url.length === 0 && serviceRoleKey.length === 0) return undefined;
  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }

  return new AuditArchiveService({
    repository: new SupabaseAuditArchiveRepository({
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}
