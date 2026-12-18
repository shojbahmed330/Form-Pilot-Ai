export type MaintenanceStore = {
  expireHandoffs(nowIso: string): Promise<number>;
  expireSubmitAuthorizations(nowIso: string): Promise<number>;
  purgeDueEvidence(nowIso: string, limit: number): Promise<number>;
};

export type SupabaseMaintenanceStoreConfig = {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

function normalizeUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL.");
  }
  const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
    throw new Error("SUPABASE_URL must use HTTPS, except for localhost development.");
  }
  return url.toString().replace(/\/+$/, "");
}

function requireKey(value: string): string {
  if (value.length < 20 || /\s/.test(value)) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is invalid.");
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Dedicated maintenance worker store for time-based retention/expiry RPCs.
 * Only trusted service-role RPCs are called; no raw data is logged.
 */
export class SupabaseMaintenanceStore implements MaintenanceStore {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: SupabaseMaintenanceStoreConfig) {
    this.baseUrl = normalizeUrl(config.url);
    this.serviceRoleKey = requireKey(config.serviceRoleKey);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async expireHandoffs(nowIso: string): Promise<number> {
    const result = await this.rpc("/rest/v1/rpc/human_handoff_expire_due", { p_now: nowIso });
    return requireNonNegativeInteger(result.expired, "human_handoff_expire_due");
  }

  async expireSubmitAuthorizations(nowIso: string): Promise<number> {
    const result = await this.rpc("/rest/v1/rpc/submit_authorization_expire_due", {
      p_now: nowIso,
    });
    return requireNonNegativeInteger(result.expired, "submit_authorization_expire_due");
  }

  async purgeDueEvidence(nowIso: string, limit: number): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new Error("Evidence purge limit is invalid.");
    }
    const result = await this.rpc("/rest/v1/rpc/submission_evidence_purge_due", {
      p_limit: limit,
      p_now: nowIso,
    });
    if (result.ok !== true) {
      throw new Error("submission_evidence_purge_due returned an invalid response.");
    }
    return requireNonNegativeInteger(result.purged, "submission_evidence_purge_due");
  }

  private async rpc(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: {
          apikey: this.serviceRoleKey,
          authorization: `Bearer ${this.serviceRoleKey}`,
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new Error("Maintenance RPC failed.");
    }

    if (!response.ok) {
      throw new Error(`Maintenance RPC failed with status ${response.status}.`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(await response.text()) as unknown;
    } catch {
      throw new Error("Maintenance RPC returned invalid JSON.");
    }

    if (!isRecord(parsed)) {
      throw new Error("Maintenance RPC returned an invalid response.");
    }
    return parsed;
  }
}

function requireNonNegativeInteger(value: unknown, operation: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`${operation} returned an invalid count.`);
  }
  return value;
}
