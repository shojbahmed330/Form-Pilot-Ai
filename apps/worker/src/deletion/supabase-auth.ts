import type { AuthDeletionPort, AuthDeletionResult } from "./types.js";

export type SupabaseAuthConfig = {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class AuthAdminError extends Error {
  readonly status: number;

  constructor(status: number, operation: string) {
    super(`Auth admin ${operation} failed with status ${status}.`);
    this.name = "AuthAdminError";
    this.status = status;
  }
}

/**
 * Privileged Auth admin adapter. Deleting the Auth user invalidates its
 * sessions and refresh tokens. Supabase's documented admin sign-out operation
 * requires a user JWT, so this adapter relies on user deletion for durable
 * revocation and the database pending request for immediate blocking.
 */
export class SupabaseAuthAdminAdapter implements AuthDeletionPort {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: SupabaseAuthConfig) {
    this.baseUrl = normalizeSupabaseUrl(config.url);
    this.serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async deleteUser(authUserId: string): Promise<AuthDeletionResult> {
    const response = await this.request(
      `/auth/v1/admin/users/${encodeURIComponent(authUserId)}`,
      { method: "DELETE" },
      true,
    );

    if (response.ok) {
      return "deleted";
    }

    if (response.status === 404) {
      return "already_absent";
    }

    throw new AuthAdminError(response.status, "deleteUser");
  }

  async isUserAbsent(authUserId: string): Promise<boolean> {
    const response = await this.request(
      `/auth/v1/admin/users/${encodeURIComponent(authUserId)}`,
      { method: "GET" },
      true,
    );

    if (response.status === 404) {
      return true;
    }

    if (response.ok) {
      return false;
    }

    throw new AuthAdminError(response.status, "getUser");
  }

  private async request(
    path: string,
    init: RequestInit,
    allowErrorStatus = false,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("apikey", this.serviceRoleKey);
    headers.set("Authorization", `Bearer ${this.serviceRoleKey}`);

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok && !(allowErrorStatus && response.status < 500)) {
      throw new AuthAdminError(response.status, "request");
    }

    return response;
  }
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
