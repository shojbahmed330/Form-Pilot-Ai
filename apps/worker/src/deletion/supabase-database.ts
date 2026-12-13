import type { CustomerId } from "@formpilot/shared/domain-ids";
import type {
  CustomerDataStore,
  PurgeCounts,
  ResidualDataReport,
  StorageTargetSeed,
} from "./types.js";

export type SupabaseDatabaseConfig = {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class DatabaseAdminError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`Database RPC failed with status ${status} (${code}).`);
    this.name = "DatabaseAdminError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Trusted database adapter for the deletion lifecycle. All operations are
 * service-role RPCs scoped to one permanent customer ID. No tenant parameter is
 * accepted, so a caller cannot widen or redirect the deletion scope.
 */
export class SupabaseCustomerDataStore implements CustomerDataStore {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: SupabaseDatabaseConfig) {
    this.baseUrl = normalizeSupabaseUrl(config.url);
    this.serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async revokeShopAccess(
    customerId: CustomerId,
  ): Promise<{ revokedGrants: number; closedLinks: number }> {
    const body = await this.rpc("customer_deletion_revoke_access", {
      p_customer_id: customerId,
    });

    return {
      revokedGrants: readInteger(body, "revoked_grants"),
      closedLinks: readInteger(body, "closed_links"),
    };
  }

  async listAuthUserIds(customerId: CustomerId): Promise<string[]> {
    const body = await this.rpc("customer_deletion_auth_user_ids", {
      p_customer_id: customerId,
    });
    const ids = readArray(body, "auth_user_ids");

    return ids.map((id) => {
      if (typeof id !== "string" || id.trim().length === 0) {
        throw new Error("Auth user ID list contained an invalid identifier.");
      }

      return id;
    });
  }

  async listStorageBuckets(customerId: CustomerId): Promise<string[]> {
    const body = await this.rpc("customer_deletion_storage_buckets", {
      p_customer_id: customerId,
    });
    const buckets = readArray(body, "buckets");

    return buckets.map((bucket) => {
      if (typeof bucket !== "string" || bucket.trim().length === 0) {
        throw new Error("Storage bucket list contained an invalid bucket.");
      }

      return bucket;
    });
  }

  async listStorageTargets(customerId: CustomerId): Promise<StorageTargetSeed[]> {
    const body = await this.rpc("customer_deletion_storage_targets", {
      p_customer_id: customerId,
    });
    const targets = readArray(body, "targets");

    return targets.map((target) => {
      const record = asRecord(target);
      const bucket = record.bucket;
      const objectPath = record.object_path;

      if (typeof bucket !== "string" || bucket.trim().length === 0) {
        throw new Error("Storage target is missing a bucket.");
      }

      if (typeof objectPath !== "string" || objectPath.trim().length === 0) {
        throw new Error("Storage target is missing an object path.");
      }

      return { bucket, objectPath };
    });
  }

  async purgeCustomerData(customerId: CustomerId): Promise<PurgeCounts> {
    const body = await this.rpc("customer_deletion_purge", {
      p_customer_id: customerId,
    });

    return readCounts(body);
  }

  async verifyNoCustomerData(customerId: CustomerId): Promise<ResidualDataReport> {
    const body = await this.rpc("customer_deletion_verify", {
      p_customer_id: customerId,
    });
    const counts = readCounts(body);

    return {
      ...counts,
      total: Object.values(counts).reduce((sum, value) => sum + value, 0),
    };
  }

  private async rpc(functionName: string, args: Record<string, unknown>): Promise<unknown> {
    const headers = new Headers();
    headers.set("apikey", this.serviceRoleKey);
    headers.set("Authorization", `Bearer ${this.serviceRoleKey}`);
    headers.set("Content-Type", "application/json");
    headers.set("Accept", "application/json");

    const response = await this.fetchImpl(`${this.baseUrl}/rest/v1/rpc/${functionName}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new DatabaseAdminError(response.status, "database_rpc_failed");
    }

    const text = await response.text();

    if (text.trim().length === 0) {
      throw new Error(`Database RPC ${functionName} returned an empty response.`);
    }

    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Database RPC ${functionName} returned invalid JSON.`);
    }
  }
}

function readCounts(value: unknown): PurgeCounts {
  const record = asRecord(value);

  return {
    profileFields: readInteger(record, "profile_fields"),
    profileVersions: readInteger(record, "profile_versions"),
    grants: readInteger(record, "grants"),
    links: readInteger(record, "links"),
    identities: readInteger(record, "identities"),
    documents: readInteger(record, "documents"),
  };
}

function readInteger(value: unknown, key: string): number {
  const record = asRecord(value);
  const candidate = record[key];

  if (typeof candidate !== "number" || !Number.isInteger(candidate) || candidate < 0) {
    throw new Error(`Database response field ${key} must be a non-negative integer.`);
  }

  return candidate;
}

function readArray(value: unknown, key: string): unknown[] {
  const record = asRecord(value);
  const candidate = record[key];

  if (!Array.isArray(candidate)) {
    throw new Error(`Database response field ${key} must be an array.`);
  }

  return candidate;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Database response must be an object.");
  }

  return value as Record<string, unknown>;
}

function normalizeSupabaseUrl(value: string): string {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error("Supabase URL must be a valid URL.");
  }

  const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";

  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
    throw new Error("Supabase URL must use HTTPS, except for localhost development.");
  }

  return url.toString().replace(/\/+$/, "");
}

function requireServiceRoleKey(value: string): string {
  const trimmed = value.trim();

  if (trimmed.length < 20) {
    throw new Error("A Supabase service-role key is required for server-side deletion.");
  }

  if (/\s/.test(trimmed)) {
    throw new Error("Supabase service-role key must not contain whitespace.");
  }

  return trimmed;
}
