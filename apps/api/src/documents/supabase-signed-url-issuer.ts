import type { SignedUrlIssuer } from "./access.js";
import {
  assertStorageBucket,
  assertStoragePath,
  encodeStoragePath,
  SupabaseRestClient,
  type SupabaseServerConfig,
} from "./supabase-rest.js";

export type SupabaseSignedUrlIssuerConfig = SupabaseServerConfig & {
  now?: () => Date;
};

/**
 * Issues short-lived Storage signed URLs for clean-vault objects only. The
 * caller has already authorized document access; this class validates the
 * bucket/path shape and never exposes the service-role key in the result.
 */
export class SupabaseSignedUrlIssuer implements SignedUrlIssuer {
  private readonly client: SupabaseRestClient;
  private readonly now: () => Date;

  constructor(config: SupabaseSignedUrlIssuerConfig) {
    this.client = new SupabaseRestClient(config);
    this.now = config.now ?? (() => new Date());
  }

  async createSignedUrl(input: {
    bucket: string;
    objectPath: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: string }> {
    const bucket = assertStorageBucket(input.bucket);
    const objectPath = assertStoragePath(input.objectPath);

    if (!Number.isInteger(input.expiresInSeconds) || input.expiresInSeconds < 1) {
      throw new Error("Signed URL lifetime must be a positive integer.");
    }

    const body = await this.client.json<{ signedURL?: unknown }>(
      `/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encodeStoragePath(objectPath)}`,
      {
        method: "POST",
        body: JSON.stringify({ expiresIn: input.expiresInSeconds }),
      },
    );

    if (typeof body.signedURL !== "string" || body.signedURL.trim().length === 0) {
      throw new Error("Signed URL response did not contain a signed URL.");
    }

    return {
      url: this.resolveSignedUrl(body.signedURL),
      expiresAt: new Date(this.now().getTime() + input.expiresInSeconds * 1_000).toISOString(),
    };
  }

  private resolveSignedUrl(signedUrl: string): string {
    if (signedUrl.startsWith("http://") || signedUrl.startsWith("https://")) {
      return signedUrl;
    }

    if (signedUrl.startsWith("/storage/v1/")) {
      return `${this.client.baseUrl}${signedUrl}`;
    }

    const separator = signedUrl.startsWith("/") ? "" : "/";
    return `${this.client.baseUrl}/storage/v1${separator}${signedUrl}`;
  }
}
