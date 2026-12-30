import { randomBytes } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import {
  normalizeSupabaseUrl,
  requireServiceRoleKey,
  SupabaseRestClient,
  type SupabaseServerConfig,
} from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";
import {
  hashWorkerToken,
  WORKER_TOKEN_FORMAT,
  WORKER_TOKEN_PREFIX,
  WORKER_TOKEN_RANDOM_BYTES,
} from "./token-service.js";

export type WorkerTokenSummary = {
  id: string;
  shopId: string;
  workerId: string | null;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  active: boolean;
};

export type WorkerTokenShop = {
  id: string;
  name: string;
  status: string;
  organizationId: string;
  organizationName: string;
  tokens: WorkerTokenSummary[];
};

export type WorkerTokenListResult = {
  shops: WorkerTokenShop[];
};

export type CreatedWorkerToken = {
  token: string;
  record: WorkerTokenSummary;
};

export type WorkerTokenAdminServiceOptions = {
  supabase: SupabaseServerConfig;
  now?: () => Date;
  randomBytesImpl?: (size: number) => Buffer;
};

type RawTokenRow = {
  id: string;
  shop_id: string;
  organization_id: string;
  worker_id: string | null;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  expires_at: string | null;
};

const TOKEN_SELECT =
  "id,shop_id,organization_id,worker_id,token_prefix,created_at,last_used_at,revoked_at,expires_at";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

function parseTokenRow(value: unknown): RawTokenRow | null {
  if (!isRecord(value)) return null;
  const {
    id,
    shop_id: shopId,
    organization_id: organizationId,
    worker_id: workerId,
    token_prefix: tokenPrefix,
    created_at: createdAt,
    last_used_at: lastUsedAt,
    revoked_at: revokedAt,
    expires_at: expiresAt,
  } = value;
  if (
    typeof id !== "string" ||
    !isUuid(id) ||
    typeof shopId !== "string" ||
    !isUuid(shopId) ||
    typeof organizationId !== "string" ||
    !isUuid(organizationId) ||
    typeof tokenPrefix !== "string" ||
    tokenPrefix.length === 0 ||
    typeof createdAt !== "string" ||
    !Number.isFinite(Date.parse(createdAt))
  ) {
    return null;
  }
  if (workerId !== null && workerId !== undefined && typeof workerId !== "string") return null;
  return {
    id,
    shop_id: shopId,
    organization_id: organizationId,
    worker_id: typeof workerId === "string" && workerId.trim().length > 0 ? workerId.trim() : null,
    token_prefix: tokenPrefix,
    created_at: createdAt,
    last_used_at: optionalIso(lastUsedAt),
    revoked_at: optionalIso(revokedAt),
    expires_at: optionalIso(expiresAt),
  };
}

function parseTokenRows(value: unknown): RawTokenRow[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseTokenRow).filter((row): row is RawTokenRow => row !== null);
}

function toSummary(row: RawTokenRow, nowMs: number): WorkerTokenSummary {
  const expiresMs = row.expires_at === null ? null : Date.parse(row.expires_at);
  const revoked = row.revoked_at !== null;
  const expired = expiresMs !== null && expiresMs <= nowMs;
  return {
    id: row.id,
    shopId: row.shop_id,
    workerId: row.worker_id,
    prefix: row.token_prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    expiresAt: row.expires_at,
    active: !revoked && !expired,
  };
}

function validateUuid(value: unknown, message: string): string {
  if (typeof value !== "string" || !isUuid(value)) {
    throw new ApiError("validation_error", message);
  }
  return value;
}

/**
 * Server-side Super Admin service for shop-scoped worker tokens. Tokens are
 * generated here with crypto.randomBytes (never Math.random), only the SHA-256
 * hash and a short display prefix are stored, and the plaintext token is
 * returned exactly once from createToken/rotateToken.
 */
export class WorkerTokenAdminService {
  private readonly client: SupabaseRestClient;
  private readonly fetchImpl: typeof fetch;
  private readonly serviceRoleKey: string;
  private readonly now: () => Date;
  private readonly randomBytesImpl: (size: number) => Buffer;

  constructor(options: WorkerTokenAdminServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.fetchImpl = options.supabase.fetchImpl ?? fetch;
    this.serviceRoleKey = requireServiceRoleKey(options.supabase.serviceRoleKey);
    // Validate once (throws on invalid Supabase URL).
    normalizeSupabaseUrl(options.supabase.url);
    this.now = options.now ?? (() => new Date());
    this.randomBytesImpl = options.randomBytesImpl ?? ((size) => randomBytes(size));
  }

  /**
   * Verifies the caller's Supabase access token through the existing
   * platform_current_super_admin() RPC. Only an active Platform Super Admin
   * returns a value; everyone else gets null (route responds 403).
   */
  async resolveSuperAdmin(accessToken: string): Promise<{ authUserId: string } | null> {
    if (typeof accessToken !== "string" || accessToken.trim().length === 0) return null;
    let response: Response;
    try {
      response = await this.fetchImpl(
        `${this.client.baseUrl}/rest/v1/rpc/platform_current_super_admin`,
        {
          method: "POST",
          headers: {
            apikey: this.serviceRoleKey,
            Authorization: `Bearer ${accessToken.trim()}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: "{}",
          signal: AbortSignal.timeout(15_000),
        },
      );
    } catch {
      return null;
    }
    if (!response.ok) return null;
    let raw: unknown;
    try {
      raw = (await response.json()) as unknown;
    } catch {
      return null;
    }
    if (
      !isRecord(raw) ||
      raw.is_super_admin !== true ||
      typeof raw.auth_user_id !== "string" ||
      !isUuid(raw.auth_user_id)
    ) {
      return null;
    }
    return { authUserId: raw.auth_user_id };
  }

  async listShopsWithTokens(): Promise<WorkerTokenListResult> {
    let shopsRaw: unknown;
    let organizationsRaw: unknown;
    let tokensRaw: unknown;
    try {
      [shopsRaw, organizationsRaw, tokensRaw] = await Promise.all([
        this.client.json<unknown>(
          "/rest/v1/shops?select=id,name,status,organization_id&order=name.asc",
        ),
        this.client.json<unknown>("/rest/v1/organizations?select=id,name&order=name.asc"),
        this.client.json<unknown>(
          `/rest/v1/worker_tokens?select=${TOKEN_SELECT}&order=created_at.desc&limit=5000`,
        ),
      ]);
    } catch {
      throw new ApiError("dependency_unavailable", "Worker token data is unavailable.");
    }

    const organizations = new Map<string, string>();
    if (Array.isArray(organizationsRaw)) {
      for (const item of organizationsRaw) {
        if (
          isRecord(item) &&
          typeof item.id === "string" &&
          isUuid(item.id) &&
          typeof item.name === "string"
        ) {
          organizations.set(item.id, item.name);
        }
      }
    }

    const nowMs = this.now().getTime();
    const tokensByShop = new Map<string, WorkerTokenSummary[]>();
    for (const row of parseTokenRows(tokensRaw)) {
      const list = tokensByShop.get(row.shop_id) ?? [];
      list.push(toSummary(row, nowMs));
      tokensByShop.set(row.shop_id, list);
    }

    const shops: WorkerTokenShop[] = [];
    if (Array.isArray(shopsRaw)) {
      for (const item of shopsRaw) {
        if (
          !isRecord(item) ||
          typeof item.id !== "string" ||
          !isUuid(item.id) ||
          typeof item.organization_id !== "string" ||
          !isUuid(item.organization_id) ||
          typeof item.name !== "string"
        ) {
          continue;
        }
        const tokens = tokensByShop.get(item.id) ?? [];
        tokens.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        shops.push({
          id: item.id,
          name: item.name,
          status: typeof item.status === "string" ? item.status : "active",
          organizationId: item.organization_id,
          organizationName: organizations.get(item.organization_id) ?? "—",
          tokens,
        });
      }
    }
    shops.sort(
      (a, b) =>
        a.organizationName.localeCompare(b.organizationName, "bn") ||
        a.name.localeCompare(b.name, "bn"),
    );
    return { shops };
  }

  async createToken(input: {
    shopId: string;
    createdBy: string;
    workerId?: string | null;
  }): Promise<CreatedWorkerToken> {
    const shopId = validateUuid(input.shopId, "Shop ID is invalid.");
    const createdBy = validateUuid(input.createdBy, "Super Admin identity is invalid.");
    let workerId: string | null = null;
    if (input.workerId !== undefined && input.workerId !== null) {
      if (typeof input.workerId !== "string") {
        throw new ApiError("validation_error", "Worker ID is invalid.");
      }
      const trimmed = input.workerId.trim();
      if (trimmed.length > 120) {
        throw new ApiError("validation_error", "Worker ID is invalid.");
      }
      workerId = trimmed.length > 0 ? trimmed : null;
    }

    let shopsRaw: unknown;
    try {
      shopsRaw = await this.client.json<unknown>(
        `/rest/v1/shops?id=eq.${shopId}&select=id,organization_id&limit=1`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Shop lookup is unavailable.");
    }
    const shop = Array.isArray(shopsRaw) ? shopsRaw[0] : undefined;
    if (
      !isRecord(shop) ||
      typeof shop.id !== "string" ||
      typeof shop.organization_id !== "string" ||
      !isUuid(shop.organization_id)
    ) {
      throw new ApiError("not_found", "Shop was not found.");
    }

    const generated = this.generateToken();
    const inserted = await this.insertToken({
      shopId,
      organizationId: shop.organization_id,
      workerId,
      tokenHash: generated.hash,
      tokenPrefix: generated.prefix,
      createdBy,
    });
    return { token: generated.token, record: toSummary(inserted, this.now().getTime()) };
  }

  async revokeToken(input: { tokenId: string; revokedBy: string }): Promise<WorkerTokenSummary> {
    const tokenId = validateUuid(input.tokenId, "Token ID is invalid.");
    const revokedBy = validateUuid(input.revokedBy, "Super Admin identity is invalid.");
    const existing = await this.fetchTokenRow(tokenId);
    if (existing === null) throw new ApiError("not_found", "Worker token was not found.");
    if (existing.revoked_at !== null) return toSummary(existing, this.now().getTime());

    try {
      const updated = await this.client.json<unknown>(
        `/rest/v1/worker_tokens?id=eq.${encodeURIComponent(tokenId)}&revoked_at=is.null&select=${TOKEN_SELECT}`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation", "Content-Type": "application/json" },
          body: JSON.stringify({ revoked_at: this.now().toISOString(), revoked_by: revokedBy }),
        },
      );
      const row = parseTokenRow(Array.isArray(updated) ? updated[0] : undefined);
      if (row !== null) return toSummary(row, this.now().getTime());
    } catch {
      throw new ApiError("dependency_unavailable", "Worker token could not be revoked.");
    }
    const refreshed = await this.fetchTokenRow(tokenId);
    if (refreshed !== null && refreshed.revoked_at !== null) {
      return toSummary(refreshed, this.now().getTime());
    }
    throw new ApiError("dependency_unavailable", "Worker token could not be revoked.");
  }

  async rotateToken(input: { tokenId: string; createdBy: string }): Promise<CreatedWorkerToken> {
    const tokenId = validateUuid(input.tokenId, "Token ID is invalid.");
    const createdBy = validateUuid(input.createdBy, "Super Admin identity is invalid.");
    const existing = await this.fetchTokenRow(tokenId);
    if (existing === null) throw new ApiError("not_found", "Worker token was not found.");

    const generated = this.generateToken();
    const inserted = await this.insertToken({
      shopId: existing.shop_id,
      organizationId: existing.organization_id,
      workerId: existing.worker_id,
      tokenHash: generated.hash,
      tokenPrefix: generated.prefix,
      createdBy,
    });

    if (existing.revoked_at === null) {
      try {
        await this.client.request(`/rest/v1/worker_tokens?id=eq.${encodeURIComponent(tokenId)}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
          body: JSON.stringify({ revoked_at: this.now().toISOString(), revoked_by: createdBy }),
        });
      } catch {
        // Never leave two active tokens after a failed rotation: revoke the new one too.
        try {
          await this.client.request(
            `/rest/v1/worker_tokens?id=eq.${encodeURIComponent(inserted.id)}`,
            {
              method: "PATCH",
              headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
              body: JSON.stringify({
                revoked_at: this.now().toISOString(),
                revoked_by: createdBy,
              }),
            },
          );
        } catch {
          // Best effort cleanup; the caller still receives an error.
        }
        throw new ApiError("dependency_unavailable", "Worker token could not be rotated.");
      }
    }

    return { token: generated.token, record: toSummary(inserted, this.now().getTime()) };
  }

  private generateToken(): { token: string; hash: string; prefix: string } {
    const bytes = this.randomBytesImpl(WORKER_TOKEN_RANDOM_BYTES);
    if (!Buffer.isBuffer(bytes) || bytes.length !== WORKER_TOKEN_RANDOM_BYTES) {
      throw new Error("Worker token random generator returned invalid bytes.");
    }
    const token = `${WORKER_TOKEN_PREFIX}${bytes.toString("base64url")}`;
    if (!WORKER_TOKEN_FORMAT.test(token)) {
      throw new Error("Worker token generator produced an invalid token.");
    }
    return {
      token,
      hash: hashWorkerToken(token),
      // fpw_ + first 8 random chars: enough to recognize, useless to authenticate.
      prefix: token.slice(0, 12),
    };
  }

  private async insertToken(input: {
    shopId: string;
    organizationId: string;
    workerId: string | null;
    tokenHash: string;
    tokenPrefix: string;
    createdBy: string;
  }): Promise<RawTokenRow> {
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/worker_tokens", {
        method: "POST",
        headers: { Prefer: "return=representation", "Content-Type": "application/json" },
        body: JSON.stringify({
          shop_id: input.shopId,
          organization_id: input.organizationId,
          worker_id: input.workerId,
          token_hash: input.tokenHash,
          token_prefix: input.tokenPrefix,
          created_by: input.createdBy,
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Worker token could not be created.");
    }
    const row = parseTokenRow(Array.isArray(raw) ? raw[0] : undefined);
    if (row === null) {
      throw new ApiError("dependency_unavailable", "Worker token response was invalid.");
    }
    return row;
  }

  private async fetchTokenRow(tokenId: string): Promise<RawTokenRow | null> {
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>(
        `/rest/v1/worker_tokens?id=eq.${encodeURIComponent(tokenId)}&select=${TOKEN_SELECT}&limit=1`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Worker token lookup is unavailable.");
    }
    return parseTokenRow(Array.isArray(raw) ? raw[0] : undefined);
  }
}
