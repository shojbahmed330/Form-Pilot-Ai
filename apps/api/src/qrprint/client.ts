import {
  PHOTO_QUANTITIES,
  QRPRINT_ORDER_STATUSES,
  type PhotoQuantity,
  type QrPrintClientSettingsResult,
  type QrPrintOrderData,
  type QrPrintOrderStatus,
  type QrPrintPrintLinkData,
  type QrPrintSettingsData,
  type QrPrintSettingsInput,
  type QrPrintShopCredentials,
  type QrPrintShopInfo,
  type QrPrintSummaryData,
} from "./types.js";

// Central customer-facing QR Print domain (QR codes, posters, customer pages,
// share/print links). Override with QRPRINT_PUBLIC_BASE_URL when the domain changes.
export const DEFAULT_QRPRINT_PUBLIC_BASE_URL = "https://print.livocal.tech";

// Server-to-server QR Print API base. Defaults to the canonical domain too.
// If the internal API is still reachable only through the old Render host
// (qr-print-cloud.onrender.com), the owner may set QRPRINT_BASE_URL to that
// host explicitly for internal calls; it is intentionally not hardcoded here
// because customer-facing links always use QRPRINT_PUBLIC_BASE_URL.
export const DEFAULT_QRPRINT_BASE_URL = DEFAULT_QRPRINT_PUBLIC_BASE_URL;

export type QrPrintApiErrorKind =
  | "not_configured"
  | "timeout"
  | "network"
  | "http"
  | "invalid_response";

/**
 * Error raised by the QR Print client. Messages never contain API keys, admin
 * tokens, pairing tokens, webhook secrets, or request/response bodies.
 */
export class QrPrintApiError extends Error {
  readonly kind: QrPrintApiErrorKind;
  readonly status: number | null;

  constructor(kind: QrPrintApiErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = "QrPrintApiError";
    this.kind = kind;
    this.status = status;
  }
}

export type QrPrintClientConfig = {
  baseUrl?: string;
  adminToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

export function normalizeQrPrintBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("QR Print base URL must be a valid URL.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHostname(url.hostname))) {
    throw new Error("QR Print base URL must use HTTPS (HTTP is allowed only for localhost tests).");
  }
  if (
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new Error("QR Print base URL must not contain credentials, query, or fragment.");
  }
  return url.toString().replace(/\/+$/, "");
}

export function normalizeQrPrintPublicBaseUrl(value: string): string {
  const normalized = normalizeQrPrintBaseUrl(value);
  const url = new URL(normalized);
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("QR Print public base URL must be an origin without path.");
  }
  return url.origin;
}

/**
 * Converts any customer-facing URL returned by QR Print (customer page, print
 * share link, or an old value saved in the database) to the canonical public
 * base while keeping path, query and hash (e.g. /s/shop-xxxx/?pl=token).
 * This guarantees the old host can never leak into a QR code or link.
 */
export function rebaseQrPrintPublicUrl(value: string, publicBaseUrl: string): string {
  const base = normalizeQrPrintPublicBaseUrl(publicBaseUrl);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new QrPrintApiError("invalid_response", "QR Print returned an invalid customer URL.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHostname(url.hostname))) {
    throw new QrPrintApiError("invalid_response", "QR Print returned an invalid customer URL.");
  }
  return `${base}${url.pathname}${url.search}${url.hash}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function readNumber(record: Record<string, unknown>, keys: string[], fallback: number): number {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function readNonNegativeInt(record: Record<string, unknown>, keys: string[]): number {
  const value = readNumber(record, keys, 0);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function readBoolean(record: Record<string, unknown>, keys: string[]): boolean {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
  }
  return false;
}

function readIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function parseHttpUrl(value: string, label: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new QrPrintApiError("invalid_response", `QR Print returned an invalid ${label}.`);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHostname(url.hostname))) {
    throw new QrPrintApiError("invalid_response", `QR Print returned an invalid ${label}.`);
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new QrPrintApiError("invalid_response", `QR Print returned an invalid ${label}.`);
  }
  return url.toString();
}

function requireSecretString(record: Record<string, unknown>, keys: string[]): string {
  const value = readString(record, keys);
  if (value === null || value.length < 6) {
    throw new QrPrintApiError("invalid_response", "QR Print returned an incomplete shop response.");
  }
  return value;
}

function parseSettingsRecord(record: Record<string, unknown>): QrPrintSettingsData {
  const pricesSource = asRecord(record.prices_taka) ?? asRecord(record.pricesTaka) ?? {};
  const pricesTaka = {} as Record<PhotoQuantity, number>;
  for (const quantity of PHOTO_QUANTITIES) {
    pricesTaka[quantity] = Math.max(
      0,
      readNumber(pricesSource, [quantity], readNumber(record, [`price_${quantity}`], 0)),
    );
  }
  const webhookUrl = readString(record, ["webhook_url", "webhookUrl"]);
  return {
    pricesTaka,
    docBwPriceTaka: Math.max(0, readNumber(record, ["doc_bw_price_taka", "docBwPriceTaka"], 0)),
    docColourPriceTaka: Math.max(
      0,
      readNumber(record, ["doc_colour_price_taka", "docColourPriceTaka"], 0),
    ),
    aiEditPriceTaka: Math.max(0, readNumber(record, ["ai_edit_price_taka", "aiEditPriceTaka"], 0)),
    webhookUrl,
  };
}

function normalizeOrderStatus(value: unknown): QrPrintOrderStatus {
  return typeof value === "string" && (QRPRINT_ORDER_STATUSES as readonly string[]).includes(value)
    ? (value as QrPrintOrderStatus)
    : "pending";
}

function parseOrder(raw: unknown): QrPrintOrderData | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const rawId = record.order_id ?? record.orderId ?? record.id;
  const orderId =
    typeof rawId === "string"
      ? rawId.trim()
      : typeof rawId === "number" && Number.isFinite(rawId)
        ? String(rawId)
        : "";
  if (orderId.length === 0) return null;
  return {
    orderId,
    kind: readString(record, ["kind"]) ?? "unknown",
    status: normalizeOrderStatus(record.status),
    count: readNonNegativeInt(record, ["count"]),
    pages: readNonNegativeInt(record, ["pages"]),
    copies: readNonNegativeInt(record, ["copies"]),
    aiUsed: readBoolean(record, ["ai_used", "aiUsed"]),
    priceTaka: Math.max(0, readNumber(record, ["price_taka", "priceTaka"], 0)),
    createdAt: readIsoDate(record.created_at ?? record.createdAt),
    updatedAt: readIsoDate(record.updated_at ?? record.updatedAt),
  };
}

function parseSummary(raw: unknown): QrPrintSummaryData {
  const record = asRecord(raw);
  if (record === null) {
    throw new QrPrintApiError("invalid_response", "QR Print returned an invalid summary.");
  }
  const byStatusSource = asRecord(record.by_status) ?? asRecord(record.byStatus) ?? {};
  const byStatus: Record<string, number> = {};
  for (const [key, value] of Object.entries(byStatusSource)) {
    if (typeof value === "number" && Number.isFinite(value)) byStatus[key] = Math.max(0, value);
  }
  return {
    date: readString(record, ["date"]) ?? "",
    orders: Math.max(0, readNonNegativeInt(record, ["orders"])),
    byStatus,
    incomeTaka: Math.max(0, readNumber(record, ["income_taka", "incomeTaka"], 0)),
    incomeQueuedTaka: Math.max(
      0,
      readNumber(record, ["income_queued_taka", "incomeQueuedTaka"], 0),
    ),
    photos: Math.max(0, readNonNegativeInt(record, ["photos"])),
    docPages: Math.max(0, readNonNegativeInt(record, ["doc_pages", "docPages"])),
    aiEdits: Math.max(0, readNonNegativeInt(record, ["ai_edits", "aiEdits"])),
    aiIncomeTaka: Math.max(0, readNumber(record, ["ai_income_taka", "aiIncomeTaka"], 0)),
  };
}

type RequestOptions = {
  admin?: boolean;
  apiKey?: string;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
};

/**
 * Server-side client for the external QR Print API. Credentials are sent only
 * in request headers and are never included in thrown error messages.
 */
export class QrPrintClient {
  private readonly baseUrl: string;
  private readonly adminToken: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: QrPrintClientConfig = {}) {
    this.baseUrl = normalizeQrPrintBaseUrl(config.baseUrl ?? DEFAULT_QRPRINT_BASE_URL);
    const token = config.adminToken?.trim() ?? "";
    this.adminToken = token.length > 0 ? token : undefined;
    this.fetchImpl = config.fetchImpl ?? fetch;
    // QR Print itself runs on a free Render instance that can take tens of
    // seconds to wake from sleep, so allow a generous timeout.
    const timeoutMs = config.timeoutMs ?? 45_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
      throw new Error("QR Print client timeout must be between 100ms and 120000ms.");
    }
    this.timeoutMs = timeoutMs;
  }

  hasAdminToken(): boolean {
    return this.adminToken !== undefined;
  }

  private async request(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<unknown> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (options.query !== undefined) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = { Accept: "application/json" };
    if (options.admin === true) {
      if (this.adminToken === undefined) {
        throw new QrPrintApiError("not_configured", "QR Print admin token is not configured.");
      }
      headers["X-Admin-Token"] = this.adminToken;
    }
    if (options.apiKey !== undefined) {
      headers.Authorization = `Bearer ${options.apiKey}`;
    }
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method,
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: "error",
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        throw new QrPrintApiError("timeout", "QR Print request timed out.");
      }
      throw new QrPrintApiError("network", "QR Print request failed.");
    }

    if (!response.ok) {
      throw new QrPrintApiError(
        "http",
        `QR Print request failed with status ${response.status}.`,
        response.status,
      );
    }

    const text = await response.text();
    if (text.trim().length === 0) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new QrPrintApiError("invalid_response", "QR Print returned invalid JSON.");
    }
  }

  private shopPath(shopId: string, suffix = ""): string {
    const encoded = encodeURIComponent(shopId);
    return `/api/v1/shops/${encoded}${suffix}`;
  }

  async createShop(shopName: string): Promise<QrPrintShopCredentials> {
    const raw = await this.request("POST", "/api/v1/shops", {
      admin: true,
      body: { shop_name: shopName },
    });
    const record = asRecord(raw);
    if (record === null) {
      throw new QrPrintApiError("invalid_response", "QR Print returned an invalid shop response.");
    }
    const shopId = readString(record, ["shop_id", "shopId", "id"]);
    const customerUrlRaw = readString(record, ["customer_url", "customerUrl"]);
    if (shopId === null || customerUrlRaw === null) {
      throw new QrPrintApiError("invalid_response", "QR Print returned an incomplete shop.");
    }
    return {
      shopId,
      customerUrl: parseHttpUrl(customerUrlRaw, "customer URL"),
      pairingToken: requireSecretString(record, ["pairing_token", "pairingToken"]),
      apiKey: requireSecretString(record, ["api_key", "apiKey"]),
    };
  }

  async rotateApiKey(shopId: string): Promise<{ apiKey: string }> {
    const raw = await this.request("POST", this.shopPath(shopId, "/api-key"), { admin: true });
    const record = asRecord(raw);
    if (record === null) {
      throw new QrPrintApiError(
        "invalid_response",
        "QR Print returned an invalid rotate response.",
      );
    }
    return { apiKey: requireSecretString(record, ["api_key", "apiKey"]) };
  }

  async getShop(apiKey: string, shopId: string): Promise<QrPrintShopInfo> {
    const raw = await this.request("GET", this.shopPath(shopId), { apiKey });
    const record = asRecord(raw);
    if (record === null) {
      throw new QrPrintApiError(
        "invalid_response",
        "QR Print returned an invalid shop info response.",
      );
    }
    const nested = asRecord(record.shop) ?? record;
    return {
      shopId: readString(nested, ["shop_id", "shopId", "id"]) ?? shopId,
      shopName: readString(nested, ["shop_name", "shopName", "name"]),
    };
  }

  async getSettings(apiKey: string, shopId: string): Promise<QrPrintSettingsData> {
    const raw = await this.request("GET", this.shopPath(shopId, "/settings"), { apiKey });
    const record = asRecord(raw);
    if (record === null) {
      throw new QrPrintApiError("invalid_response", "QR Print returned invalid settings.");
    }
    const nested = asRecord(record.settings) ?? record;
    return parseSettingsRecord(nested);
  }

  async updateSettings(
    apiKey: string,
    shopId: string,
    input: QrPrintSettingsInput & { webhookUrl?: string },
  ): Promise<QrPrintClientSettingsResult> {
    const raw = await this.request("PUT", this.shopPath(shopId, "/settings"), {
      apiKey,
      body: {
        prices_taka: input.pricesTaka,
        doc_bw_price_taka: input.docBwPriceTaka,
        doc_colour_price_taka: input.docColourPriceTaka,
        ai_edit_price_taka: input.aiEditPriceTaka,
        ...(input.webhookUrl === undefined ? {} : { webhook_url: input.webhookUrl }),
      },
    });
    const record = asRecord(raw) ?? {};
    const nested = asRecord(record.settings) ?? asRecord(record.shop) ?? record;
    const parsed = parseSettingsRecord(nested);
    const webhookSecret =
      readString(record, ["webhook_secret", "webhookSecret"]) ??
      readString(nested, ["webhook_secret", "webhookSecret"]);
    return {
      settings: {
        ...parsed,
        ...(parsed.webhookUrl === null && input.webhookUrl !== undefined
          ? { webhookUrl: input.webhookUrl }
          : {}),
      },
      webhookSecret: webhookSecret !== null && webhookSecret.length >= 6 ? webhookSecret : null,
    };
  }

  async listOrders(
    apiKey: string,
    shopId: string,
    options: { date?: string; limit?: number } = {},
  ): Promise<QrPrintOrderData[]> {
    const raw = await this.request("GET", this.shopPath(shopId, "/orders"), {
      apiKey,
      query: { date: options.date, limit: options.limit ?? 100 },
    });
    const record = asRecord(raw);
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(record?.orders)
        ? record.orders
        : Array.isArray(record?.data)
          ? record.data
          : null;
    if (list === null) {
      throw new QrPrintApiError("invalid_response", "QR Print returned an invalid order list.");
    }
    return list
      .map((entry) => parseOrder(entry))
      .filter((entry): entry is QrPrintOrderData => entry !== null);
  }

  async getSummary(apiKey: string, shopId: string): Promise<QrPrintSummaryData> {
    const raw = await this.request("GET", this.shopPath(shopId, "/summary"), { apiKey });
    return parseSummary(asRecord(raw)?.summary ?? raw);
  }

  async createPrintLink(
    apiKey: string,
    shopId: string,
    ttlMinutes: number,
  ): Promise<QrPrintPrintLinkData> {
    const raw = await this.request("POST", this.shopPath(shopId, "/print-link"), {
      apiKey,
      body: { ttl_minutes: ttlMinutes },
    });
    const record = asRecord(raw);
    if (record === null) {
      throw new QrPrintApiError("invalid_response", "QR Print returned an invalid print link.");
    }
    const printUrlRaw = readString(record, ["print_url", "printUrl", "url"]);
    if (printUrlRaw === null) {
      throw new QrPrintApiError("invalid_response", "QR Print returned an invalid print link.");
    }
    return {
      printUrl: parseHttpUrl(printUrlRaw, "print URL"),
      expiresAt: readIsoDate(record.expires_at ?? record.expiresAt),
    };
  }
}
