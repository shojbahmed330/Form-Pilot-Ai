const AZURE_API_VERSION = "2023-11-03";
const CONTAINER_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
const ACCOUNT_PATTERN = /^[a-z0-9]{3,24}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export type AzureBlobClientConfig = {
  accountName: string;
  accountKey: string;
  accountUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
};

export class AzureBlobError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message = "Azure Blob request failed.") {
    super(message);
    this.name = "AzureBlobError";
    this.status = status;
    this.code = code;
  }
}

export function assertBlobContainer(value: string): string {
  if (!CONTAINER_PATTERN.test(value)) {
    throw new AzureBlobError(0, "blob_container_invalid");
  }
  return value;
}

export function assertBlobPath(value: string): string {
  if (
    value.trim().length === 0 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.split("/").some((segment) => segment.length === 0 || segment === ".." || segment === ".")
  ) {
    throw new AzureBlobError(0, "blob_path_invalid");
  }
  return value;
}

function encodeBlobPath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function validateAccountKey(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 16 || !BASE64_PATTERN.test(trimmed)) {
    throw new AzureBlobError(0, "azure_storage_key_invalid");
  }
  try {
    const decoded = atob(trimmed);
    if (decoded.length < 16) throw new Error("short");
  } catch {
    throw new AzureBlobError(0, "azure_storage_key_invalid");
  }
  return trimmed;
}

function normalizeAccountUrl(value: string | undefined, accountName: string): string {
  const raw = value?.trim() || `https://${accountName}.blob.core.windows.net`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AzureBlobError(0, "azure_storage_url_invalid");
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new AzureBlobError(0, "azure_storage_url_invalid");
  }
  if (
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    throw new AzureBlobError(0, "azure_storage_url_invalid");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function hmacSha256Base64(keyBase64: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    base64ToBytes(keyBase64),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return bytesToBase64(new Uint8Array(signature));
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function toAzureDate(date: Date): string {
  return date.toUTCString();
}

function toSasDate(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function parseListResponse(xml: string): { entries: string[]; nextMarker?: string } {
  const entries: string[] = [];
  const blobPattern = /<Blob>([\s\S]*?)<\/Blob>/g;
  let match: RegExpExecArray | null;
  while ((match = blobPattern.exec(xml)) !== null) {
    const nameMatch = /<Name>([\s\S]*?)<\/Name>/.exec(match[1] ?? "");
    if (nameMatch?.[1] !== undefined) {
      entries.push(decodeXml(nameMatch[1]));
    }
  }
  const markerMatch = /<NextMarker>([\s\S]*?)<\/NextMarker>/.exec(xml);
  const marker = markerMatch?.[1] === undefined ? "" : decodeXml(markerMatch[1]).trim();
  return marker.length === 0 ? { entries } : { entries, nextMarker: marker };
}

/**
 * Minimal Azure Blob Storage REST client using Shared Key authentication.
 * It avoids SDK dependencies and keeps all network calls mockable through
 * fetch. The account key is never logged, returned, or placed in URLs; short-
 * lived read URLs use per-object service SAS signatures.
 */
export class AzureBlobClient {
  readonly accountName: string;
  private readonly accountKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly timeoutMs: number;

  constructor(config: AzureBlobClientConfig) {
    if (!ACCOUNT_PATTERN.test(config.accountName)) {
      throw new AzureBlobError(0, "azure_storage_account_invalid");
    }
    this.accountName = config.accountName;
    this.accountKey = validateAccountKey(config.accountKey);
    this.baseUrl = normalizeAccountUrl(config.accountUrl, config.accountName);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.now = config.now ?? (() => new Date());
    this.timeoutMs = config.timeoutMs ?? 30_000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 500 || this.timeoutMs > 120_000) {
      throw new AzureBlobError(0, "azure_storage_timeout_invalid");
    }
  }

  async download(input: { container: string; path: string }): Promise<{
    bytes: Uint8Array;
    contentType?: string;
  }> {
    const container = assertBlobContainer(input.container);
    const path = assertBlobPath(input.path);
    const response = await this.request("GET", container, path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") ?? undefined;
    return contentType === undefined ? { bytes } : { bytes, contentType };
  }

  async upload(input: {
    container: string;
    path: string;
    bytes: Uint8Array;
    contentType?: string;
  }): Promise<void> {
    const container = assertBlobContainer(input.container);
    const path = assertBlobPath(input.path);
    if (input.bytes.byteLength === 0) {
      throw new AzureBlobError(0, "blob_empty");
    }
    await this.request("PUT", container, path, {
      body: input.bytes,
      contentType: input.contentType ?? "application/octet-stream",
      extraHeaders: { "x-ms-blob-type": "BlockBlob" },
    });
  }

  async copy(input: {
    sourceContainer: string;
    sourcePath: string;
    targetContainer: string;
    targetPath: string;
    contentType?: string;
  }): Promise<void> {
    const downloaded = await this.download({
      container: input.sourceContainer,
      path: input.sourcePath,
    });
    await this.upload({
      container: input.targetContainer,
      path: input.targetPath,
      bytes: downloaded.bytes,
      ...(input.contentType === undefined
        ? downloaded.contentType === undefined
          ? {}
          : { contentType: downloaded.contentType }
        : { contentType: input.contentType }),
    });
  }

  async remove(input: { container: string; path: string }): Promise<void> {
    const container = assertBlobContainer(input.container);
    const path = assertBlobPath(input.path);
    const response = await this.rawRequest("DELETE", container, path);
    if (!response.ok && response.status !== 404) {
      throw new AzureBlobError(response.status, "blob_delete_failed");
    }
  }

  async exists(input: { container: string; path: string }): Promise<boolean> {
    const container = assertBlobContainer(input.container);
    const path = assertBlobPath(input.path);
    const response = await this.rawRequest("HEAD", container, path);
    if (response.status === 200) return true;
    if (response.status === 404) return false;
    throw new AzureBlobError(response.status, "blob_head_failed");
  }

  async listBlobs(input: {
    container: string;
    prefix?: string;
    limit?: number;
    marker?: string;
  }): Promise<{ entries: string[]; nextMarker?: string }> {
    const container = assertBlobContainer(input.container);
    const limit = input.limit ?? 1000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 5000) {
      throw new AzureBlobError(0, "blob_list_limit_invalid");
    }
    const query = new URLSearchParams({
      restype: "container",
      comp: "list",
      maxresults: String(limit),
    });
    if (input.prefix !== undefined && input.prefix.length > 0) {
      query.set("prefix", input.prefix);
    }
    if (input.marker !== undefined && input.marker.length > 0) {
      query.set("marker", input.marker);
    }
    const response = await this.rawRequest("GET", container, undefined, query);
    const xml = await response.text();
    if (!response.ok) {
      throw new AzureBlobError(response.status, "blob_list_failed");
    }
    return parseListResponse(xml);
  }

  async getContainerVersioning(
    container: string,
  ): Promise<"disabled" | "enabled" | "suspended" | "unknown"> {
    assertBlobContainer(container);
    const query = new URLSearchParams({ restype: "service", comp: "properties" });
    const response = await this.rawRequest("GET", undefined, undefined, query);
    if (!response.ok) {
      throw new AzureBlobError(response.status, "blob_service_properties_failed");
    }
    const xml = await response.text();
    const match = /<VersioningEnabled>([^<]+)<\/VersioningEnabled>/i.exec(xml);
    if (match?.[1] === undefined) return "unknown";
    return match[1].trim().toLowerCase() === "true" ? "enabled" : "disabled";
  }

  async createReadSignedUrl(input: {
    container: string;
    path: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: string }> {
    const container = assertBlobContainer(input.container);
    const path = assertBlobPath(input.path);
    if (
      !Number.isInteger(input.expiresInSeconds) ||
      input.expiresInSeconds < 1 ||
      input.expiresInSeconds > 86_400
    ) {
      throw new AzureBlobError(0, "sas_ttl_invalid");
    }
    const now = this.now();
    const expiresAt = new Date(now.getTime() + input.expiresInSeconds * 1000);
    const startedAt = new Date(now.getTime() - 60_000);
    const signedStart = toSasDate(startedAt);
    const signedExpiry = toSasDate(expiresAt);
    const canonicalizedResource = `/blob/${this.accountName}/${container}/${path}`;
    const stringToSign = [
      "r",
      signedStart,
      signedExpiry,
      canonicalizedResource,
      "",
      "",
      "https",
      AZURE_API_VERSION,
      "b",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ].join("\n");
    const signature = await hmacSha256Base64(this.accountKey, stringToSign);
    const query = new URLSearchParams({
      sp: "r",
      st: signedStart,
      se: signedExpiry,
      spr: "https",
      sv: AZURE_API_VERSION,
      sr: "b",
      sig: signature,
    });
    return {
      url: `${this.baseUrl}/${container}/${encodeBlobPath(path)}?${query.toString()}`,
      expiresAt: expiresAt.toISOString(),
    };
  }

  private async request(
    method: string,
    container: string,
    path: string,
    options: {
      body?: Uint8Array;
      contentType?: string;
      extraHeaders?: Record<string, string>;
    } = {},
  ): Promise<Response> {
    const response = await this.rawRequest(method, container, path, undefined, options);
    if (!response.ok) {
      throw new AzureBlobError(response.status, errorCodeForStatus(response.status));
    }
    return response;
  }

  private async rawRequest(
    method: string,
    container: string | undefined,
    path: string | undefined,
    query?: URLSearchParams,
    options: {
      body?: Uint8Array;
      contentType?: string;
      extraHeaders?: Record<string, string>;
    } = {},
  ): Promise<Response> {
    const url = new URL(this.baseUrl);
    let pathname = url.pathname.replace(/\/+$/, "");
    if (container !== undefined) {
      pathname += `/${container}`;
      if (path !== undefined) pathname += `/${encodeBlobPath(path)}`;
    }
    if (query !== undefined) url.search = query.toString();
    url.pathname = pathname.length === 0 ? "/" : pathname;

    const headers = new Headers(options.extraHeaders);
    const now = this.now();
    headers.set("x-ms-date", toAzureDate(now));
    headers.set("x-ms-version", AZURE_API_VERSION);
    if (options.contentType !== undefined) headers.set("content-type", options.contentType);
    if (options.body !== undefined) {
      headers.set("content-length", String(options.body.byteLength));
    }

    const authorization = await this.buildSharedKeyAuthorization(
      method,
      url,
      container,
      path,
      headers,
      options.body?.byteLength ?? 0,
    );
    headers.set("authorization", authorization);

    try {
      return await this.fetchImpl(url.toString(), {
        method,
        headers,
        ...(options.body === undefined ? {} : { body: options.body as unknown as BodyInit }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new AzureBlobError(0, "azure_storage_unavailable");
    }
  }

  private async buildSharedKeyAuthorization(
    method: string,
    url: URL,
    container: string | undefined,
    path: string | undefined,
    headers: Headers,
    contentLength: number,
  ): Promise<string> {
    const xmsHeaders: Array<[string, string]> = [];
    headers.forEach((value, key) => {
      if (key.toLowerCase().startsWith("x-ms-")) {
        xmsHeaders.push([key.toLowerCase(), value.trim().replace(/\r?\n/g, " ")]);
      }
    });
    xmsHeaders.sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0));
    const canonicalizedHeaders = xmsHeaders.map(([key, value]) => `${key}:${value}\n`).join("");

    const canonicalPath = container ? `/${container}${path ? `/${path}` : ""}` : "/";
    const canonicalizedResource = `/${this.accountName}${canonicalPath}`;
    const queryEntries: Record<string, string[]> = {};
    for (const [key, value] of url.searchParams.entries()) {
      const lower = key.toLowerCase();
      const bucket = queryEntries[lower] ?? [];
      bucket.push(value);
      queryEntries[lower] = bucket;
    }
    let canonicalQuery = "";
    for (const key of Object.keys(queryEntries).sort()) {
      const values = queryEntries[key]!.sort();
      canonicalQuery += `\n${key}:${values.join(",")}`;
    }

    const stringToSign = [
      method.toUpperCase(),
      headers.get("content-encoding") ?? "",
      headers.get("content-language") ?? "",
      contentLength > 0 ? String(contentLength) : "",
      headers.get("content-md5") ?? "",
      headers.get("content-type") ?? "",
      "",
      headers.get("if-modified-since") ?? "",
      headers.get("if-match") ?? "",
      headers.get("if-none-match") ?? "",
      headers.get("if-unmodified-since") ?? "",
      headers.get("range") ?? "",
      canonicalizedHeaders,
      `${canonicalizedResource}${canonicalQuery}`,
    ].join("\n");
    const signature = await hmacSha256Base64(this.accountKey, stringToSign);
    return `SharedKey ${this.accountName}:${signature}`;
  }
}

function errorCodeForStatus(status: number): string {
  if (status === 401 || status === 403) return "azure_storage_unauthorized";
  if (status === 404) return "blob_not_found";
  if (status === 409) return "blob_conflict";
  if (status === 429) return "azure_storage_rate_limited";
  return "azure_storage_request_failed";
}
