import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { VaultScanStorage } from "./scan-worker.js";

export type SupabaseVaultStorageConfig = {
  url: string;
  serviceRoleKey: string;
  tempRoot: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  randomId?: () => string;
};

export class VaultStorageError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`Vault storage request failed with status ${status} (${code}).`);
    this.name = "VaultStorageError";
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_MAX_BYTES = 52_428_800;

/**
 * Server-only Supabase Storage adapter for the vault scanner. It downloads
 * quarantine objects to an isolated temp file, promotes clean objects with the
 * Storage move API, and never logs or returns object paths or the service key.
 */
export class SupabaseVaultStorage implements VaultScanStorage {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly tempRoot: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly randomId: () => string;

  constructor(config: SupabaseVaultStorageConfig) {
    this.baseUrl = normalizeSupabaseUrl(config.url);
    this.serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
    this.tempRoot = requireTempRoot(config.tempRoot);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 60_000;
    this.maxBytes = config.maxBytes ?? DEFAULT_MAX_BYTES;
    this.randomId = config.randomId ?? randomUUID;

    if (!Number.isInteger(this.maxBytes) || this.maxBytes < 1) {
      throw new Error("Vault storage maxBytes must be a positive integer.");
    }
  }

  async downloadToTemp(input: { bucket: string; path: string }): Promise<{ tempFilePath: string }> {
    const bucket = assertStorageBucket(input.bucket);
    const path = assertStoragePath(input.path);
    const response = await this.request(
      `/storage/v1/object/${encodeURIComponent(bucket)}/${encodeStoragePath(path)}`,
      { method: "GET" },
    );
    const declaredLength = response.headers.get("content-length");

    if (declaredLength !== null) {
      const length = Number(declaredLength);

      if (!Number.isInteger(length) || length < 0 || length > this.maxBytes) {
        throw new VaultStorageError(0, "storage_object_too_large");
      }
    }

    const bytes = new Uint8Array(await response.arrayBuffer());

    if (bytes.byteLength === 0) {
      throw new VaultStorageError(0, "storage_object_empty");
    }

    if (bytes.byteLength > this.maxBytes) {
      throw new VaultStorageError(0, "storage_object_too_large");
    }

    await mkdir(this.tempRoot, { recursive: true });
    const tempFilePath = join(this.tempRoot, `vault-scan-${safeId(this.randomId())}.bin`);

    try {
      await writeFile(tempFilePath, bytes, { mode: 0o600, flag: "wx" });
    } catch {
      await unlink(tempFilePath).catch(() => undefined);
      throw new VaultStorageError(0, "storage_temp_write_failed");
    }

    return { tempFilePath };
  }

  async promote(input: {
    sourceBucket: string;
    sourcePath: string;
    targetBucket: string;
    targetPath: string;
  }): Promise<void> {
    const sourceBucket = assertStorageBucket(input.sourceBucket);
    const sourcePath = assertStoragePath(input.sourcePath);
    const targetBucket = assertStorageBucket(input.targetBucket);
    const targetPath = assertStoragePath(input.targetPath);

    await this.request("/storage/v1/object/move", {
      method: "POST",
      body: JSON.stringify({
        bucketId: sourceBucket,
        sourceKey: sourcePath,
        destinationBucket: targetBucket,
        destinationKey: targetPath,
      }),
    });
  }

  async cleanup(tempFilePath: string): Promise<void> {
    try {
      await unlink(tempFilePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }

      throw new VaultStorageError(0, "storage_temp_cleanup_failed");
    }
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("apikey", this.serviceRoleKey);
    headers.set("Authorization", `Bearer ${this.serviceRoleKey}`);

    if (init.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new VaultStorageError(response.status, errorCodeForStatus(response.status));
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
    throw new Error("A Supabase service-role key is required for vault scanning.");
  }

  if (/\s/.test(trimmed)) {
    throw new Error("Supabase service-role key must not contain whitespace.");
  }

  return trimmed;
}

function requireTempRoot(value: string): string {
  const trimmed = value.trim();

  if (trimmed.length === 0) {
    throw new Error("Vault scan temp root must be a non-empty path.");
  }

  return trimmed;
}

function assertStorageBucket(bucket: string): string {
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket)) {
    throw new VaultStorageError(0, "storage_bucket_invalid");
  }

  return bucket;
}

function assertStoragePath(path: string): string {
  if (
    path.trim().length === 0 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((segment) => segment === ".." || segment.length === 0)
  ) {
    throw new VaultStorageError(0, "storage_path_invalid");
  }

  return path;
}

function encodeStoragePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function safeId(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9-]/g, "");
  return sanitized.length === 0 ? randomUUID() : sanitized;
}

function errorCodeForStatus(status: number): string {
  if (status === 401 || status === 403) {
    return "storage_unauthorized";
  }

  if (status === 404) {
    return "storage_not_found";
  }

  if (status === 429) {
    return "storage_rate_limited";
  }

  return "storage_request_failed";
}
