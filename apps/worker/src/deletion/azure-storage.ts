import type { StorageVersioningStatus } from "@formpilot/shared/customer-deletion";
import {
  AzureBlobClient,
  AzureBlobError,
  assertBlobContainer,
  assertBlobPath,
} from "@formpilot/shared/azure-blob";
import { StorageApiError } from "./supabase-storage.js";
import type {
  StorageDeletionPort,
  StorageEntry,
  StorageListPage,
  StorageRemoveResult,
} from "./types.js";

export type AzureStorageConfig = {
  accountName: string;
  accountKey: string;
  accountUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
};

/**
 * Azure Blob implementation of the deletion storage port. It deletes only by
 * explicit bucket/container + object path and never logs keys or object paths.
 */
export class AzureStorageAdapter implements StorageDeletionPort {
  private readonly client: AzureBlobClient;

  constructor(config: AzureStorageConfig) {
    this.client = new AzureBlobClient({
      accountName: config.accountName,
      accountKey: config.accountKey,
      ...(config.accountUrl === undefined ? {} : { accountUrl: config.accountUrl }),
      ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
      ...(config.now === undefined ? {} : { now: config.now }),
      ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    });
  }

  async getBucketVersioning(bucket: string): Promise<StorageVersioningStatus> {
    try {
      return await this.client.getContainerVersioning(assertBlobContainer(bucket));
    } catch (error) {
      throw mapError(error);
    }
  }

  async list(input: {
    bucket: string;
    prefix: string;
    cursor?: string;
    limit: number;
  }): Promise<StorageListPage> {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 5000) {
      throw new Error("Storage list limit must be between 1 and 5000.");
    }
    try {
      const result = await this.client.listBlobs({
        container: assertBlobContainer(input.bucket),
        prefix: input.prefix,
        limit: input.limit,
        ...(input.cursor === undefined ? {} : { marker: input.cursor }),
      });
      const entries: StorageEntry[] = result.entries.map((path) => ({ path, kind: "object" }));
      return {
        entries,
        ...(result.nextMarker === undefined ? {} : { nextCursor: result.nextMarker }),
      };
    } catch (error) {
      throw mapError(error);
    }
  }

  async remove(input: {
    bucket: string;
    paths: readonly string[];
  }): Promise<StorageRemoveResult[]> {
    if (input.paths.length === 0) return [];
    if (input.paths.length > 1_000) {
      throw new Error("Storage delete requests are limited to 1000 objects.");
    }

    let container: string;
    try {
      container = assertBlobContainer(input.bucket);
    } catch (error) {
      throw mapError(error);
    }

    const results: StorageRemoveResult[] = [];
    for (const path of input.paths) {
      try {
        const validPath = assertBlobPath(path);
        const present = await this.client.exists({ container, path: validPath });
        if (!present) {
          results.push({ path, status: "absent" });
          continue;
        }
        await this.client.remove({ container, path: validPath });
        results.push({ path, status: "deleted" });
      } catch (error) {
        if (error instanceof AzureBlobError && error.status === 404) {
          results.push({ path, status: "absent" });
        } else if (
          error instanceof AzureBlobError &&
          (error.code === "blob_path_invalid" || error.status === 400)
        ) {
          results.push({ path, status: "failed", errorCode: "storage_delete_invalid_path" });
        } else {
          results.push({ path, status: "failed", errorCode: "storage_delete_failed" });
        }
      }
    }
    return results;
  }

  async exists(input: { bucket: string; path: string }): Promise<boolean> {
    try {
      return await this.client.exists({
        container: assertBlobContainer(input.bucket),
        path: assertBlobPath(input.path),
      });
    } catch (error) {
      throw mapError(error);
    }
  }
}

function mapError(error: unknown): StorageApiError {
  if (error instanceof StorageApiError) return error;
  if (error instanceof AzureBlobError) {
    if (error.status === 401 || error.status === 403) {
      return new StorageApiError(error.status, "storage_unauthorized");
    }
    if (error.status === 404) return new StorageApiError(error.status, "object_not_found");
    if (error.status === 429) return new StorageApiError(error.status, "storage_rate_limited");
    return new StorageApiError(error.status, error.code);
  }
  return new StorageApiError(0, "storage_request_failed");
}
