import { AzureBlobClient } from "@formpilot/shared/azure-blob";
import type { SignedUrlIssuer } from "./access.js";

export class AzureBlobSignedUrlIssuer implements SignedUrlIssuer {
  private readonly client: AzureBlobClient;

  constructor(options: { client: AzureBlobClient }) {
    this.client = options.client;
  }

  async createSignedUrl(input: {
    bucket: string;
    objectPath: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: string }> {
    if (!Number.isInteger(input.expiresInSeconds) || input.expiresInSeconds < 1) {
      throw new Error("Signed URL lifetime must be a positive integer.");
    }
    return this.client.createReadSignedUrl({
      container: input.bucket,
      path: input.objectPath,
      expiresInSeconds: input.expiresInSeconds,
    });
  }
}
