import type { SignedUrlIssuer } from "./access.js";
import type { DocumentStorageAdapter } from "./storage-runtime.js";

/**
 * Provider-independent signed read URL issuer backed by the selected document
 * storage adapter (Supabase Storage or Azure Blob private service SAS).
 */
export class StorageSignedUrlIssuer implements SignedUrlIssuer {
  private readonly storage: DocumentStorageAdapter;

  constructor(options: { storage: DocumentStorageAdapter }) {
    this.storage = options.storage;
  }

  async createSignedUrl(input: {
    bucket: string;
    objectPath: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: string }> {
    if (!Number.isInteger(input.expiresInSeconds) || input.expiresInSeconds < 1) {
      throw new Error("Signed URL lifetime must be a positive integer.");
    }
    return this.storage.createReadSignedUrl({
      bucket: input.bucket,
      path: input.objectPath,
      expiresInSeconds: input.expiresInSeconds,
    });
  }
}

export { StorageSignedUrlIssuer as AzureBlobSignedUrlIssuer };
