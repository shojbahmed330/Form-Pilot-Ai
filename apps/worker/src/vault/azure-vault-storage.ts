import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AzureBlobClient,
  AzureBlobError,
  assertBlobContainer,
  assertBlobPath,
} from "@formpilot/shared/azure-blob";
import type { VaultScanStorage } from "./scan-worker.js";
import { VaultStorageError } from "./supabase-vault-storage.js";

export type AzureVaultStorageConfig = {
  accountName: string;
  accountKey: string;
  accountUrl?: string;
  tempRoot: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  maxBytes?: number;
  randomId?: () => string;
};

const DEFAULT_MAX_BYTES = 52_428_800;

function mapAzureError(error: unknown): VaultStorageError {
  if (error instanceof VaultStorageError) return error;
  if (error instanceof AzureBlobError) {
    if (error.status === 401 || error.status === 403) {
      return new VaultStorageError(error.status, "storage_unauthorized");
    }
    if (error.status === 404) return new VaultStorageError(error.status, "storage_not_found");
    if (error.status === 429) {
      return new VaultStorageError(error.status, "storage_rate_limited");
    }
    return new VaultStorageError(error.status, "storage_request_failed");
  }
  return new VaultStorageError(0, "storage_request_failed");
}

function safeId(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9-]/g, "");
  return sanitized.length === 0 ? randomUUID() : sanitized;
}

/**
 * Azure Blob storage adapter for the vault scanner: downloads quarantine blobs
 * to an isolated temp file, promotes clean objects to the clean container, and
 * never logs object paths, keys, or document bytes.
 */
export class AzureVaultStorage implements VaultScanStorage {
  private readonly client: AzureBlobClient;
  private readonly tempRoot: string;
  private readonly maxBytes: number;
  private readonly randomId: () => string;

  constructor(config: AzureVaultStorageConfig) {
    if (config.tempRoot.trim().length === 0) {
      throw new Error("Vault scan temp root must be a non-empty path.");
    }
    this.client = new AzureBlobClient({
      accountName: config.accountName,
      accountKey: config.accountKey,
      ...(config.accountUrl === undefined ? {} : { accountUrl: config.accountUrl }),
      ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
      ...(config.now === undefined ? {} : { now: config.now }),
      ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    });
    this.tempRoot = config.tempRoot;
    this.maxBytes = config.maxBytes ?? DEFAULT_MAX_BYTES;
    this.randomId = config.randomId ?? randomUUID;
    if (!Number.isInteger(this.maxBytes) || this.maxBytes < 1) {
      throw new Error("Vault storage maxBytes must be a positive integer.");
    }
  }

  async downloadToTemp(input: { bucket: string; path: string }): Promise<{ tempFilePath: string }> {
    let container: string;
    let path: string;
    try {
      container = assertBlobContainer(input.bucket);
      path = assertBlobPath(input.path);
    } catch {
      throw new VaultStorageError(0, "storage_path_invalid");
    }

    let bytes: Uint8Array;
    try {
      const downloaded = await this.client.download({ container, path });
      bytes = downloaded.bytes;
    } catch (error) {
      throw mapAzureError(error);
    }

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
    try {
      await this.client.copy({
        sourceContainer: assertBlobContainer(input.sourceBucket),
        sourcePath: assertBlobPath(input.sourcePath),
        targetContainer: assertBlobContainer(input.targetBucket),
        targetPath: assertBlobPath(input.targetPath),
      });
    } catch (error) {
      if (error instanceof VaultStorageError) throw error;
      if (error instanceof AzureBlobError && error.code === "blob_path_invalid") {
        throw new VaultStorageError(0, "storage_path_invalid");
      }
      if (error instanceof AzureBlobError && error.code === "blob_container_invalid") {
        throw new VaultStorageError(0, "storage_bucket_invalid");
      }
      throw mapAzureError(error);
    }
  }

  async cleanup(tempFilePath: string): Promise<void> {
    try {
      await unlink(tempFilePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw new VaultStorageError(0, "storage_temp_cleanup_failed");
    }
  }
}
