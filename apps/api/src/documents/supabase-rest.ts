export type SupabaseServerConfig = {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class SupabaseRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`Supabase request failed with status ${status} (${code}).`);
    this.name = "SupabaseRequestError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Minimal server-only Supabase REST client. The service-role key is sent only
 * in headers and is never included in a URL, error message, or log payload.
 */
export class SupabaseRestClient {
  readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: SupabaseServerConfig) {
    this.baseUrl = normalizeSupabaseUrl(config.url);
    this.serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async request(path: string, init: RequestInit = {}, allowErrorStatus = false): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("apikey", this.serviceRoleKey);
    headers.set("Authorization", `Bearer ${this.serviceRoleKey}`);

    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }

    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok && !(allowErrorStatus && response.status < 500)) {
      throw new SupabaseRequestError(response.status, errorCodeForStatus(response.status));
    }

    return response;
  }

  async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.request(path, init);
    const text = await response.text();

    if (text.trim().length === 0) {
      throw new Error("Supabase response was empty.");
    }

    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error("Supabase response was not valid JSON.");
    }
  }
}

export function normalizeSupabaseUrl(value: string): string {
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

export function requireServiceRoleKey(value: string): string {
  const trimmed = value.trim();

  if (trimmed.length < 20) {
    throw new Error("A Supabase service-role key is required for server-side document access.");
  }

  if (/\s/.test(trimmed)) {
    throw new Error("Supabase service-role key must not contain whitespace.");
  }

  return trimmed;
}

export function encodeStoragePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function assertStorageBucket(bucket: string): string {
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket)) {
    throw new Error("Storage bucket name is invalid.");
  }

  return bucket;
}

export function assertStoragePath(path: string): string {
  if (
    path.trim().length === 0 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((segment) => segment === ".." || segment.length === 0)
  ) {
    throw new Error("Storage object path is invalid.");
  }

  return path;
}

function errorCodeForStatus(status: number): string {
  if (status === 401 || status === 403) {
    return "supabase_unauthorized";
  }

  if (status === 404) {
    return "supabase_not_found";
  }

  if (status === 429) {
    return "supabase_rate_limited";
  }

  return "supabase_request_failed";
}
