import type { StorageVersioningStatus } from "@formpilot/shared/customer-deletion";
import type {
  StorageDeletionPort,
  StorageEntry,
  StorageListPage,
  StorageRemoveResult,
} from "./types.js";

export type SupabaseStorageConfig = {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class StorageApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`Storage API request failed with status ${status} (${code}).`);
    this.name = "StorageApiError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Minimal Storage REST adapter. It uses the service-role key only on the
 * server and never places it in a URL. Deleting through this adapter removes
 * objects via the Storage API; it never writes to `storage.objects` directly.
 */
export class SupabaseStorageAdapter implements StorageDeletionPort {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: SupabaseStorageConfig) {
    this.baseUrl = normalizeSupabaseUrl(config.url);
    this.serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async getBucketVersioning(bucket: string): Promise<StorageVersioningStatus> {
    const response = await this.request(`/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
      method: "GET",
    });
    const body = (await response.json()) as Record<string, unknown>;
    const raw = body.versioning_status ?? body.versioningStatus;

    if (typeof raw !== "string") {
      return "unknown";
    }

    switch (raw.toUpperCase()) {
      case "DISABLED":
        return "disabled";
      case "ENABLED":
        return "enabled";
      case "SUSPENDED":
        return "suspended";
      default:
        return "unknown";
    }
  }

  async list(input: {
    bucket: string;
    prefix: string;
    cursor?: string;
    limit: number;
  }): Promise<StorageListPage> {
    const offset = input.cursor === undefined ? 0 : Number.parseInt(input.cursor, 10);

    if (!Number.isInteger(offset) || offset < 0) {
      throw new Error("Storage cursor must be a non-negative integer offset.");
    }

    const response = await this.request(
      `/storage/v1/object/list/${encodeURIComponent(input.bucket)}`,
      {
        method: "POST",
        body: JSON.stringify({
          prefix: input.prefix,
          limit: input.limit,
          offset,
          sortBy: { column: "name", order: "asc" },
        }),
      },
    );
    const body = (await response.json()) as unknown;

    if (!Array.isArray(body)) {
      throw new Error("Storage list response was not an array.");
    }

    const entries: StorageEntry[] = body.map((item) => {
      const record = asRecord(item);
      const name = String(record.name ?? "");

      if (name.length === 0) {
        throw new Error("Storage list entry is missing a name.");
      }

      const isFolder = record.id === null || record.metadata === null;
      const path = joinStoragePath(input.prefix, name);

      return { path, kind: isFolder ? "folder" : "object" };
    });

    const page: StorageListPage = { entries };

    if (entries.length === input.limit) {
      page.nextCursor = String(offset + entries.length);
    }

    return page;
  }

  async remove(input: {
    bucket: string;
    paths: readonly string[];
  }): Promise<StorageRemoveResult[]> {
    if (input.paths.length === 0) {
      return [];
    }

    if (input.paths.length > 1_000) {
      throw new Error("Storage delete requests are limited to 1000 objects.");
    }

    let response: Response;

    try {
      response = await this.request(
        `/storage/v1/object/${encodeURIComponent(input.bucket)}`,
        {
          method: "DELETE",
          body: JSON.stringify({ prefixes: [...input.paths] }),
        },
        true,
      );
    } catch (error) {
      if (error instanceof StorageApiError) {
        return this.resolveFailedBatch(input.bucket, input.paths);
      }

      throw error;
    }

    if (!response.ok) {
      return this.resolveFailedBatch(input.bucket, input.paths);
    }

    const body = await readJsonIfPresent(response);
    const deletedNames = new Set<string>();

    if (Array.isArray(body)) {
      for (const item of body) {
        const record = asRecord(item);

        if (typeof record.name === "string") {
          deletedNames.add(record.name);
        }
      }
    }

    return input.paths.map((path) => ({
      path,
      status: deletedNames.size === 0 || deletedNames.has(path) ? "deleted" : "absent",
    }));
  }

  async exists(input: { bucket: string; path: string }): Promise<boolean> {
    const response = await this.request(
      `/storage/v1/object/${encodeURIComponent(input.bucket)}/${encodeStoragePath(input.path)}`,
      { method: "HEAD" },
      true,
    );

    if (response.status === 200) {
      return true;
    }

    if (response.status === 404) {
      return false;
    }

    // Supabase Storage (observed on local 3.x) returns HTTP 400 with an empty
    // body for a missing object instead of 404. Treat only the empty-body case
    // as absent; an error payload is still a failure.
    if (response.status === 400) {
      const body = await response.text();

      if (body.trim().length === 0) {
        return false;
      }
    }

    throw new StorageApiError(response.status, "object_head_failed");
  }

  private async resolveFailedBatch(
    bucket: string,
    paths: readonly string[],
  ): Promise<StorageRemoveResult[]> {
    const results: StorageRemoveResult[] = [];

    for (const path of paths) {
      let present: boolean;

      try {
        present = await this.exists({ bucket, path });
      } catch {
        return paths.map((candidate) => ({
          path: candidate,
          status: "failed" as const,
          errorCode: "storage_delete_failed",
        }));
      }

      results.push(
        present
          ? { path, status: "failed", errorCode: "storage_delete_failed" }
          : { path, status: "absent" },
      );
    }

    return results;
  }

  private async request(
    path: string,
    init: RequestInit,
    allowErrorStatus = false,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("apikey", this.serviceRoleKey);
    headers.set("Authorization", `Bearer ${this.serviceRoleKey}`);
    headers.set("Accept", "application/json");

    if (init.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok && !(allowErrorStatus && response.status < 500)) {
      throw new StorageApiError(response.status, errorCodeForStatus(response.status));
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

function joinStoragePath(prefix: string, name: string): string {
  const normalized = prefix.length === 0 || prefix.endsWith("/") ? prefix : `${prefix}/`;
  return `${normalized}${name}`;
}

function encodeStoragePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Storage response entry was not an object.");
  }

  return value as Record<string, unknown>;
}

async function readJsonIfPresent(response: Response): Promise<unknown> {
  const text = await response.text();

  if (text.trim().length === 0) {
    return undefined;
  }

  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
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
