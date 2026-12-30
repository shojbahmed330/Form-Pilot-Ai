import { createHash } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";

export const WORKER_TOKEN_PREFIX = "fpw_";
export const WORKER_TOKEN_RANDOM_BYTES = 32;
// fpw_ + 43 base64url chars = 256 bits of random entropy.
export const WORKER_TOKEN_FORMAT = /^fpw_[A-Za-z0-9_-]{43}$/;

/**
 * Deterministic SHA-256 hash used for database lookup. The plain token is a
 * 256-bit crypto.randomBytes value (not a human password), so SHA-256 with no
 * salt is appropriate: offline brute force is infeasible and the API can look
 * up the exact hash with an index. Plain tokens are never stored.
 */
export function hashWorkerToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export type DbWorkerTokenAuth = {
  kind: "db";
  tokenId: string;
  shopId: string;
  organizationId: string;
  workerId: string | null;
  tokenPrefix: string;
};

export type WorkerTokenServiceOptions = {
  supabase: SupabaseServerConfig;
  now?: () => Date;
  lastUsedThrottleMs?: number;
};

type WorkerTokenLookupRow = {
  id?: unknown;
  shop_id?: unknown;
  organization_id?: unknown;
  worker_id?: unknown;
  token_prefix?: unknown;
  revoked_at?: unknown;
  expires_at?: unknown;
  last_used_at?: unknown;
};

const DEFAULT_LAST_USED_THROTTLE_MS = 60_000;

export class WorkerTokenService {
  private readonly client: SupabaseRestClient;
  private readonly now: () => Date;
  private readonly lastUsedThrottleMs: number;

  constructor(options: WorkerTokenServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.now = options.now ?? (() => new Date());
    this.lastUsedThrottleMs = options.lastUsedThrottleMs ?? DEFAULT_LAST_USED_THROTTLE_MS;
  }

  /**
   * Resolves a shop-scoped `fpw_...` token to its database identity. Returns
   * null for malformed, unknown, revoked, expired or invalid rows. Any database
   * failure also returns null (fail closed) so legacy env tokens can still be
   * checked by the caller while database tokens never bypass validation.
   */
  async authenticate(token: string): Promise<DbWorkerTokenAuth | null> {
    if (typeof token !== "string" || !WORKER_TOKEN_FORMAT.test(token)) return null;
    const tokenHash = hashWorkerToken(token);
    let rows: WorkerTokenLookupRow[];
    try {
      rows = await this.client.json<WorkerTokenLookupRow[]>(
        `/rest/v1/worker_tokens?token_hash=eq.${tokenHash}&select=id,shop_id,organization_id,worker_id,token_prefix,revoked_at,expires_at,last_used_at&limit=1`,
      );
    } catch {
      return null;
    }
    const row = rows[0];
    if (
      row === undefined ||
      !isUuid(row.id) ||
      !isUuid(row.shop_id) ||
      !isUuid(row.organization_id) ||
      typeof row.token_prefix !== "string" ||
      row.token_prefix.length === 0
    ) {
      return null;
    }
    if (row.revoked_at !== null && row.revoked_at !== undefined) return null;
    if (typeof row.expires_at === "string") {
      const expiresMs = Date.parse(row.expires_at);
      if (!Number.isFinite(expiresMs) || expiresMs <= this.now().getTime()) return null;
    }
    if (
      row.worker_id !== null &&
      row.worker_id !== undefined &&
      typeof row.worker_id !== "string"
    ) {
      return null;
    }

    const nowMs = this.now().getTime();
    const lastUsedMs =
      typeof row.last_used_at === "string" ? Date.parse(row.last_used_at) : Number.NaN;
    if (!Number.isFinite(lastUsedMs) || nowMs - lastUsedMs >= this.lastUsedThrottleMs) {
      try {
        await this.client.request(`/rest/v1/worker_tokens?id=eq.${encodeURIComponent(row.id)}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
          body: JSON.stringify({ last_used_at: this.now().toISOString() }),
        });
      } catch {
        // Usage timestamp is best effort; authentication still succeeds.
      }
    }

    return {
      kind: "db",
      tokenId: row.id,
      shopId: row.shop_id,
      organizationId: row.organization_id,
      workerId: typeof row.worker_id === "string" ? row.worker_id : null,
      tokenPrefix: row.token_prefix,
    };
  }
}
