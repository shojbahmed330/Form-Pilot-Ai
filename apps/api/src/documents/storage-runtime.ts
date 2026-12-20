import { AzureBlobClient, AzureBlobError } from "@formpilot/shared/azure-blob";
import { SupabaseSignedUrlIssuer } from "./supabase-signed-url-issuer.js";
import {
  SupabaseRestClient,
  encodeStoragePath,
  type SupabaseServerConfig,
} from "./supabase-rest.js";

export type DocumentStorageProvider = "supabase" | "azure";

export type DocumentStorageAdapter = {
  upload(input: {
    bucket: string;
    path: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
  download(input: { bucket: string; path: string }): Promise<{
    bytes: Uint8Array;
    contentType?: string;
  }>;
  remove(input: { bucket: string; path: string }): Promise<void>;
  createReadSignedUrl(input: {
    bucket: string;
    path: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: string }>;
};

export type DocumentStorageRuntimeConfig = {
  provider: DocumentStorageProvider;
  storage: DocumentStorageAdapter;
};

export type DocumentStorageRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

export class AzureBlobStorageAdapter implements DocumentStorageAdapter {
  private readonly client: AzureBlobClient;

  constructor(options: { client: AzureBlobClient }) {
    this.client = options.client;
  }

  async upload(input: {
    bucket: string;
    path: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void> {
    await this.client.upload({
      container: input.bucket,
      path: input.path,
      bytes: input.bytes,
      contentType: input.contentType,
    });
  }

  async download(input: { bucket: string; path: string }): Promise<{
    bytes: Uint8Array;
    contentType?: string;
  }> {
    const result = await this.client.download({
      container: input.bucket,
      path: input.path,
    });
    return {
      bytes: result.bytes,
      ...(result.contentType === undefined ? {} : { contentType: result.contentType }),
    };
  }

  async remove(input: { bucket: string; path: string }): Promise<void> {
    await this.client.remove({
      container: input.bucket,
      path: input.path,
    });
  }

  async createReadSignedUrl(input: {
    bucket: string;
    path: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: string }> {
    return this.client.createReadSignedUrl({
      container: input.bucket,
      path: input.path,
      expiresInSeconds: input.expiresInSeconds,
    });
  }
}

export class SupabaseStorageAdapter implements DocumentStorageAdapter {
  private readonly client: SupabaseRestClient;
  private readonly issuer: SupabaseSignedUrlIssuer;

  constructor(options: { supabase: SupabaseServerConfig; now?: () => Date }) {
    this.client = new SupabaseRestClient(options.supabase);
    this.issuer = new SupabaseSignedUrlIssuer({
      ...options.supabase,
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  }

  async upload(input: {
    bucket: string;
    path: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void> {
    await this.client.request(
      `/storage/v1/object/${encodeURIComponent(input.bucket)}/${encodeStoragePath(input.path)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": input.contentType,
          "x-upsert": "false",
          Accept: "application/json",
        },
        body: input.bytes as unknown as BodyInit,
      },
    );
  }

  async download(input: { bucket: string; path: string }): Promise<{
    bytes: Uint8Array;
    contentType?: string;
  }> {
    const response = await this.client.request(
      `/storage/v1/object/${encodeURIComponent(input.bucket)}/${encodeStoragePath(input.path)}`,
      { method: "GET", headers: { Accept: "*/*" } },
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") ?? undefined;
    return contentType === undefined ? { bytes } : { bytes, contentType };
  }

  async remove(input: { bucket: string; path: string }): Promise<void> {
    await this.client.request(`/storage/v1/object/${encodeURIComponent(input.bucket)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ prefixes: [input.path] }),
    });
  }

  async createReadSignedUrl(input: {
    bucket: string;
    path: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: string }> {
    return this.issuer.createSignedUrl({
      bucket: input.bucket,
      objectPath: input.path,
      expiresInSeconds: input.expiresInSeconds,
    });
  }
}

export function parseDocumentStorageProvider(
  env: Record<string, string | undefined>,
): DocumentStorageProvider {
  const raw = env.DOCUMENT_STORAGE_PROVIDER?.trim().toLowerCase() ?? "";
  if (raw.length === 0 || raw === "supabase") return "supabase";
  if (raw === "azure") return "azure";
  throw new Error("DOCUMENT_STORAGE_PROVIDER must be supabase or azure.");
}

export function loadDocumentStorageRuntime(
  env: Record<string, string | undefined>,
  options: DocumentStorageRuntimeOptions = {},
): DocumentStorageRuntimeConfig {
  const provider = parseDocumentStorageProvider(env);

  if (provider === "supabase") {
    const url = env.SUPABASE_URL?.trim() ?? "";
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
    if (url.length === 0 || serviceRoleKey.length === 0) {
      throw new Error(
        "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for Supabase storage.",
      );
    }
    return {
      provider: "supabase",
      storage: new SupabaseStorageAdapter({
        supabase: {
          url,
          serviceRoleKey,
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        },
        ...(options.now === undefined ? {} : { now: options.now }),
      }),
    };
  }

  const accountName = env.AZURE_STORAGE_ACCOUNT_NAME?.trim() ?? "";
  const accountKey = env.AZURE_STORAGE_ACCOUNT_KEY?.trim() ?? "";
  const accountUrl = env.AZURE_STORAGE_ACCOUNT_URL?.trim();

  if (accountName.length === 0 || accountKey.length === 0) {
    throw new Error(
      "AZURE_STORAGE_ACCOUNT_NAME and AZURE_STORAGE_ACCOUNT_KEY are required when DOCUMENT_STORAGE_PROVIDER=azure.",
    );
  }

  const client = new AzureBlobClient({
    accountName,
    accountKey,
    ...(accountUrl === undefined || accountUrl.length === 0 ? {} : { accountUrl }),
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  return {
    provider: "azure",
    storage: new AzureBlobStorageAdapter({ client }),
  };
}

export { AzureBlobError };
