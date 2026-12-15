import type { VaultScanStore } from "./scan-worker.js";

export type SupabaseVaultScanStoreConfig = {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class VaultScanStoreError extends Error {
  readonly status: number;
  readonly operation: string;

  constructor(status: number, operation: string) {
    super(`Document scan store ${operation} failed with status ${status}.`);
    this.name = "VaultScanStoreError";
    this.status = status;
    this.operation = operation;
  }
}

type ScanStateResponse = {
  scan_status?: unknown;
};

/**
 * Trusted scan-state adapter. It calls the service-role-only RPCs that update
 * immutable version scan fields and move the storage object index atomically.
 * Responses are validated; an unexpected shape fails the job closed.
 */
export class SupabaseVaultScanStore implements VaultScanStore {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: SupabaseVaultScanStoreConfig) {
    this.baseUrl = normalizeSupabaseUrl(config.url);
    this.serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async markClean(input: {
    jobId: string;
    documentVersionId: string;
    cleanBucket: string;
    cleanPath: string;
    engine: string;
    checkedAt: string;
  }): Promise<void> {
    assertNonEmpty(input.jobId, "jobId");
    assertNonEmpty(input.documentVersionId, "documentVersionId");
    assertNonEmpty(input.checkedAt, "checkedAt");
    const response = await this.rpc("document_scan_mark_clean", {
      p_document_version_id: input.documentVersionId,
      p_engine: requireEngine(input.engine),
      p_checked_at: input.checkedAt,
      p_clean_bucket: requireCleanBucket(input.cleanBucket),
      p_clean_path: requireCleanPath(input.cleanPath),
    });

    if (response.scan_status !== "clean") {
      throw new VaultScanStoreError(200, "mark_clean_invalid_response");
    }
  }

  async markBlocked(input: {
    jobId: string;
    documentVersionId: string;
    status: "suspicious" | "malicious";
    engine: string;
    checkedAt: string;
  }): Promise<void> {
    assertNonEmpty(input.jobId, "jobId");
    assertNonEmpty(input.documentVersionId, "documentVersionId");
    assertNonEmpty(input.checkedAt, "checkedAt");

    if (input.status !== "suspicious" && input.status !== "malicious") {
      throw new VaultScanStoreError(0, "mark_blocked_status_invalid");
    }

    const response = await this.rpc("document_scan_mark_blocked", {
      p_document_version_id: input.documentVersionId,
      p_status: input.status,
      p_engine: requireEngine(input.engine),
      p_checked_at: input.checkedAt,
    });

    if (response.scan_status !== input.status) {
      throw new VaultScanStoreError(200, "mark_blocked_invalid_response");
    }
  }

  async markError(input: {
    jobId: string;
    documentVersionId: string;
    engine: string;
    checkedAt: string;
  }): Promise<void> {
    assertNonEmpty(input.jobId, "jobId");
    assertNonEmpty(input.documentVersionId, "documentVersionId");
    assertNonEmpty(input.checkedAt, "checkedAt");
    const response = await this.rpc("document_scan_mark_error", {
      p_document_version_id: input.documentVersionId,
      p_engine: requireEngine(input.engine),
      p_checked_at: input.checkedAt,
    });

    if (response.scan_status !== "error") {
      throw new VaultScanStoreError(200, "mark_error_invalid_response");
    }
  }

  private async rpc(
    functionName: string,
    args: Record<string, unknown>,
  ): Promise<ScanStateResponse> {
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
      throw new VaultScanStoreError(response.status, "rpc_request_failed");
    }

    const text = await response.text();

    if (text.trim().length === 0) {
      throw new VaultScanStoreError(response.status, "rpc_empty_response");
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(text);
    } catch {
      throw new VaultScanStoreError(response.status, "rpc_invalid_json");
    }

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new VaultScanStoreError(response.status, "rpc_invalid_response");
    }

    return parsed as ScanStateResponse;
  }
}

function assertNonEmpty(value: string, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new VaultScanStoreError(0, `${name}_required`);
  }
}

function requireEngine(value: string): string {
  assertNonEmpty(value, "scan_engine");
  return value.trim();
}

function requireCleanBucket(value: string): string {
  if (value !== "customer-document-vault") {
    throw new VaultScanStoreError(0, "scan_clean_bucket_invalid");
  }

  return value;
}

function requireCleanPath(value: string): string {
  if (
    value.trim().length === 0 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.split("/").some((segment) => segment === ".." || segment.length === 0)
  ) {
    throw new VaultScanStoreError(0, "scan_clean_path_invalid");
  }

  return value;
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
    throw new Error("A Supabase service-role key is required for vault scanning.");
  }

  if (/\s/.test(trimmed)) {
    throw new Error("Supabase service-role key must not contain whitespace.");
  }

  return trimmed;
}
