import { isUuid } from "@formpilot/shared/ids";
import { requireStaff } from "../auth/guards.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";
import {
  DEFAULT_QRPRINT_BASE_URL,
  DEFAULT_QRPRINT_PUBLIC_BASE_URL,
  normalizeQrPrintBaseUrl,
  normalizeQrPrintPublicBaseUrl,
  QrPrintApiError,
  QrPrintClient,
  rebaseQrPrintPublicUrl,
} from "./client.js";
import { decryptQrPrintSecret, encryptQrPrintSecret } from "./crypto.js";
import {
  PHOTO_QUANTITIES,
  QRPRINT_ORDER_STATUSES,
  type PhotoQuantity,
  type QrPrintOrderData,
  type QrPrintClientSettingsResult,
  type QrPrintOrderStatus,
  type QrPrintPrintLinkData,
  type QrPrintSettingsData,
  type QrPrintSettingsInput,
  type QrPrintShopCredentials,
  type QrPrintSummaryData,
} from "./types.js";
import {
  normalizeQrPrintEventHeader,
  parseQrPrintWebhookPayload,
  verifyQrPrintSignature,
} from "./webhook.js";

const MAX_PRICE_TAKA = 100_000;
const DHAKA_DATE_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Dhaka",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function dhakaDate(now: Date): string {
  return DHAKA_DATE_FORMAT.format(now);
}

export function normalizeWebhookBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("QRPRINT_WEBHOOK_BASE_URL must be a valid URL.");
  }
  const localHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
    throw new Error(
      "QRPRINT_WEBHOOK_BASE_URL must use HTTPS (HTTP is allowed only for localhost development).",
    );
  }
  if (
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0 ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new Error(
      "QRPRINT_WEBHOOK_BASE_URL must be an origin without path, credentials, query, or fragment.",
    );
  }
  return url.origin;
}

export type QrPrintOverview = {
  shop: { id: string; name: string };
  connected: boolean;
  connection: {
    qrprintShopId: string;
    customerUrl: string;
    connectedAt: string;
    webhookConfigured: boolean;
  } | null;
  summary: QrPrintSummaryData | null;
  orders: Array<QrPrintOrderData & { source: "live" | "local" }>;
  ordersSource: "live" | "local" | "none";
  settings: QrPrintSettingsData | null;
  webhookConfigured: boolean;
  warnings: string[];
};

export type QrPrintConnectionView = {
  qrprintShopId: string;
  customerUrl: string;
  connectedAt: string;
  webhookConfigured: boolean;
};

export type QrPrintConnectResult = {
  shop: { id: string; name: string };
  connection: QrPrintConnectionView;
  /** Returned exactly once at connect time; never stored or shown again. */
  pairingToken: string;
  warnings: string[];
};

export type QrPrintSettingsUpdateResult = {
  settings: QrPrintSettingsData;
  webhookConfigured: boolean;
  warnings: string[];
};

export type QrPrintCustomerUrlMigrationResult = {
  checked: number;
  migrated: number;
  failed: number;
};

export type QrPrintServiceOptions = {
  supabase: SupabaseServerConfig;
  baseUrl?: string;
  /** Customer-facing base for QR/poster/customer page/share links (default https://print.livocal.tech). */
  publicBaseUrl?: string;
  adminToken?: string;
  storageKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  webhookBaseUrl?: string;
  now?: () => Date;
  summaryCacheMs?: number;
  ordersCacheMs?: number;
  settingsCacheMs?: number;
};

type ShopRow = {
  id: string;
  name: string;
  status: string;
};

type QrPrintLinkRow = {
  shop_id: string;
  organization_id: string;
  qrprint_shop_id: string;
  customer_url: string;
  api_key_encrypted: string;
  webhook_secret_encrypted: string | null;
  connected_by_member_id: string | null;
  created_at: string;
  updated_at: string;
};

type QrPrintOrderRow = {
  order_id: string;
  kind: string;
  status: string;
  count: number;
  pages: number;
  copies: number;
  ai_used: boolean;
  price_taka: number | string;
  ordered_at: string | null;
  qrprint_updated_at: string | null;
};

const DEFAULT_QRPRINT_WEBHOOK_PATH = "/hooks/qrprint";

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function normalizePrice(value: unknown, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > MAX_PRICE_TAKA
  ) {
    throw new ApiError(
      "validation_error",
      `${label} ০-এর বেশি এবং সর্বোচ্চ ${MAX_PRICE_TAKA} টাকার মধ্যে হতে হবে।`,
    );
  }
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(rounded - value) > 1e-6) {
    throw new ApiError("validation_error", `${label}-এ সর্বোচ্চ ২ দশমিক ঘর থাকতে পারে।`);
  }
  return rounded;
}

/**
 * Validates price inputs: positive numbers, only the allowed photo quantities
 * (4, 8, 12, 16, 20, 24), no unknown keys.
 */
export function validateQrPrintSettingsInput(input: unknown): QrPrintSettingsInput {
  const record = asRecord(input);
  if (record === null) {
    throw new ApiError("validation_error", "দামের তথ্য সঠিকভাবে দিন।");
  }
  const allowedTop = new Set([
    "pricesTaka",
    "docBwPriceTaka",
    "docColourPriceTaka",
    "aiEditPriceTaka",
  ]);
  for (const key of Object.keys(record)) {
    if (!allowedTop.has(key)) {
      throw new ApiError("validation_error", "অজানা দামের ঘর পাঠানো হয়েছে।");
    }
  }
  const pricesRaw = asRecord(record.pricesTaka);
  if (pricesRaw === null) {
    throw new ApiError("validation_error", "ছবির দামের তালিকা দিন।");
  }
  for (const key of Object.keys(pricesRaw)) {
    if (!(PHOTO_QUANTITIES as readonly string[]).includes(key)) {
      throw new ApiError("validation_error", "ছবির সংখ্যা শুধু ৪, ৮, ১২, ১৬, ২০ বা ২৪ হতে পারে।");
    }
  }
  const pricesTaka = {} as Record<PhotoQuantity, number>;
  for (const quantity of PHOTO_QUANTITIES) {
    if (pricesRaw[quantity] === undefined) {
      throw new ApiError("validation_error", `${quantity} কপি ছবির দাম দিন।`);
    }
    pricesTaka[quantity] = normalizePrice(pricesRaw[quantity], `${quantity} কপি ছবির দাম`);
  }
  return {
    pricesTaka,
    docBwPriceTaka: normalizePrice(record.docBwPriceTaka, "সাদা-কালো ডকুমেন্টের দাম"),
    docColourPriceTaka: normalizePrice(record.docColourPriceTaka, "রঙিন ডকুমেন্টের দাম"),
    aiEditPriceTaka: normalizePrice(record.aiEditPriceTaka, "AI এডিটের দাম"),
  };
}

function readConnectInput(raw: unknown): { shopName?: string; replace: boolean } {
  if (raw === undefined || raw === null) return { replace: false };
  const record = asRecord(raw);
  if (record === null) {
    throw new ApiError("validation_error", "অনুরোধ সঠিকভাবে পাঠানো হয়নি।");
  }
  for (const key of Object.keys(record)) {
    if (key !== "shopName" && key !== "replace") {
      throw new ApiError("validation_error", "অজানা তথ্য পাঠানো হয়েছে।");
    }
  }
  let replace = false;
  if (record.replace !== undefined) {
    if (typeof record.replace !== "boolean") {
      throw new ApiError("validation_error", "replace সত্য বা মিথ্যা হতে হবে।");
    }
    replace = record.replace;
  }
  if (record.shopName === undefined) return { replace };
  if (typeof record.shopName !== "string") {
    throw new ApiError("validation_error", "দোকানের নাম সঠিকভাবে দিন।");
  }
  const shopName = record.shopName.trim();
  if (shopName.length === 0 || shopName.length > 120 || hasControlCharacter(shopName)) {
    throw new ApiError("validation_error", "দোকানের নাম ১ থেকে ১২০ অক্ষরের হতে হবে।");
  }
  return { shopName, replace };
}

function readPrintLinkInput(raw: unknown): { ttlMinutes: number } {
  if (raw === undefined || raw === null) return { ttlMinutes: 30 };
  const record = asRecord(raw);
  if (record === null) {
    throw new ApiError("validation_error", "অনুরোধ সঠিকভাবে পাঠানো হয়নি।");
  }
  for (const key of Object.keys(record)) {
    if (key !== "ttlMinutes") {
      throw new ApiError("validation_error", "অজানা তথ্য পাঠানো হয়েছে।");
    }
  }
  if (record.ttlMinutes === undefined) return { ttlMinutes: 30 };
  const ttl = record.ttlMinutes;
  if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 1 || ttl > 1440) {
    throw new ApiError("validation_error", "লিংকের মেয়াদ ১ থেকে ১৪৪০ মিনিটের মধ্যে হতে হবে।");
  }
  return { ttlMinutes: ttl };
}

function requireQrPrintManager(principal: Principal | null): StaffPrincipal {
  const staff = requireStaff(principal);
  if (staff.role !== "owner" && staff.role !== "admin") {
    throw new ApiError("forbidden", "QR Print ম্যানেজমেন্ট শুধু Owner ও Admin ব্যবহার করতে পারেন।");
  }
  if (!isUuid(staff.tenantId)) {
    throw new ApiError("forbidden", "Organization context is missing.");
  }
  return staff;
}

function normalizeStoredStatus(value: string): QrPrintOrderStatus {
  return (QRPRINT_ORDER_STATUSES as readonly string[]).includes(value)
    ? (value as QrPrintOrderStatus)
    : "pending";
}

export class QrPrintService {
  private readonly supabase: SupabaseRestClient;
  private readonly qrPrint: QrPrintClient;
  private readonly publicBaseUrl: string;
  private readonly adminConfigured: boolean;
  private readonly storageKey: string | undefined;
  private readonly webhookBaseUrl: string | undefined;
  private readonly now: () => Date;
  private readonly summaryCacheMs: number;
  private readonly ordersCacheMs: number;
  private readonly settingsCacheMs: number;
  private readonly cache = new Map<string, { expiresAt: number; value: unknown }>();

  constructor(options: QrPrintServiceOptions) {
    this.supabase = new SupabaseRestClient(options.supabase);
    const adminToken = options.adminToken?.trim() ?? "";
    this.adminConfigured = adminToken.length > 0;
    this.qrPrint = new QrPrintClient({
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
      ...(this.adminConfigured ? { adminToken } : {}),
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
    this.publicBaseUrl = normalizeQrPrintPublicBaseUrl(
      options.publicBaseUrl ?? DEFAULT_QRPRINT_PUBLIC_BASE_URL,
    );

    const rawStorageKey = (options.storageKey ?? options.adminToken)?.trim() ?? "";
    if (rawStorageKey.length > 0 && rawStorageKey.length < 16) {
      throw new Error("QR Print storage key must be at least 16 characters.");
    }
    this.storageKey = rawStorageKey.length >= 16 ? rawStorageKey : undefined;
    this.webhookBaseUrl =
      options.webhookBaseUrl === undefined
        ? undefined
        : normalizeWebhookBaseUrl(options.webhookBaseUrl);
    this.now = options.now ?? (() => new Date());
    this.summaryCacheMs = options.summaryCacheMs ?? 15_000;
    this.ordersCacheMs = options.ordersCacheMs ?? 15_000;
    this.settingsCacheMs = options.settingsCacheMs ?? 30_000;
  }

  // ---------------------------------------------------------------------------
  // Staff management operations
  // ---------------------------------------------------------------------------

  async getOverview(principal: Principal | null, shopId: string): Promise<QrPrintOverview> {
    const staff = requireQrPrintManager(principal);
    const shop = await this.requireShop(staff, shopId);
    const link = await this.loadLink(shop.id);
    if (link === null) {
      return {
        shop: { id: shop.id, name: shop.name },
        connected: false,
        connection: null,
        summary: null,
        orders: [],
        ordersSource: "none",
        settings: null,
        webhookConfigured: false,
        warnings: [],
      };
    }

    const connection: QrPrintConnectionView = {
      qrprintShopId: link.qrprint_shop_id,
      customerUrl: this.toPublicCustomerUrl(link.customer_url),
      connectedAt: link.created_at,
      webhookConfigured: link.webhook_secret_encrypted !== null,
    };
    const warnings: string[] = [];
    if (!connection.webhookConfigured) {
      warnings.push(
        "ওয়েবহুক এখনো সেট হয়নি। দাম সেটিংস সেভ করলে ওয়েবহুক চালু করার চেষ্টা করা হবে।",
      );
    }

    let apiKey: string;
    try {
      apiKey = this.decrypt(link.api_key_encrypted);
    } catch {
      throw new ApiError(
        "dependency_unavailable",
        "সংরক্ষিত QR Print কী পড়া যাচ্ছে না। Owner/Admin কী রোটেট করুন।",
      );
    }

    const [summaryResult, ordersResult, settingsResult] = await Promise.allSettled([
      this.cached(`${link.qrprint_shop_id}:summary`, this.summaryCacheMs, () =>
        this.qrPrint.getSummary(apiKey, link.qrprint_shop_id),
      ),
      this.cached(`${link.qrprint_shop_id}:orders`, this.ordersCacheMs, () =>
        this.qrPrint.listOrders(apiKey, link.qrprint_shop_id, {
          date: dhakaDate(this.now()),
          limit: 100,
        }),
      ),
      this.cached(`${link.qrprint_shop_id}:settings`, this.settingsCacheMs, () =>
        this.qrPrint.getSettings(apiKey, link.qrprint_shop_id),
      ),
    ]);

    let summary: QrPrintSummaryData | null = null;
    if (summaryResult.status === "fulfilled") {
      summary = summaryResult.value;
    } else {
      warnings.push(this.warningFor(summaryResult.reason, "আজকের সারসংক্ষেপ আনা যায়নি।"));
    }

    let settings: QrPrintSettingsData | null = null;
    if (settingsResult.status === "fulfilled") {
      settings = settingsResult.value;
    } else {
      warnings.push(this.warningFor(settingsResult.reason, "দাম সেটিংস আনা যায়নি।"));
    }

    let orders: Array<QrPrintOrderData & { source: "live" | "local" }> = [];
    let ordersSource: "live" | "local" | "none" = "none";
    if (ordersResult.status === "fulfilled") {
      orders = ordersResult.value.map((order) => ({ ...order, source: "live" as const }));
      ordersSource = "live";
    } else {
      warnings.push(
        this.warningFor(
          ordersResult.reason,
          "লাইভ অর্ডার তালিকা আনা যায়নি; FormPilot-এ সংরক্ষিত অর্ডার দেখানো হচ্ছে।",
        ),
      );
      try {
        const local = await this.loadLocalOrders(shop.id);
        orders = local;
        ordersSource = local.length > 0 ? "local" : "none";
      } catch {
        // Local ledger is best-effort in the fallback path.
      }
    }

    return {
      shop: { id: shop.id, name: shop.name },
      connected: true,
      connection,
      summary,
      orders,
      ordersSource,
      settings,
      webhookConfigured: connection.webhookConfigured,
      warnings,
    };
  }

  async connect(
    principal: Principal | null,
    shopId: string,
    rawInput: unknown,
    requestWebhookBaseUrl?: string,
  ): Promise<QrPrintConnectResult> {
    const staff = requireQrPrintManager(principal);
    this.requireAdmin();
    this.requireStorageKey();
    const input = readConnectInput(rawInput);
    const shop = await this.requireShop(staff, shopId);
    if (shop.status !== "active") {
      throw new ApiError("validation_error", "বন্ধ দোকানের জন্য QR Print চালু করা যাবে না।");
    }
    const existing = await this.loadLink(shop.id);
    if (existing !== null && !input.replace) {
      throw new ApiError("conflict", "এই দোকান আগে থেকেই QR Print-এর সাথে যুক্ত আছে।");
    }

    const shopName = input.shopName ?? shop.name.trim().slice(0, 120);
    let created: QrPrintShopCredentials;
    try {
      created = await this.qrPrint.createShop(shopName);
    } catch (error) {
      throw this.mapQrPrintError(error);
    }

    const nowIso = this.now().toISOString();
    const storageKey = this.requireStorageKey();
    const customerUrl = this.toPublicCustomerUrl(created.customerUrl);
    const row: QrPrintLinkRow = {
      shop_id: shop.id,
      organization_id: staff.tenantId,
      qrprint_shop_id: created.shopId,
      customer_url: customerUrl,
      api_key_encrypted: encryptQrPrintSecret(created.apiKey, storageKey),
      webhook_secret_encrypted: null,
      connected_by_member_id: staff.memberId ?? null,
      created_at: existing?.created_at ?? nowIso,
      updated_at: nowIso,
    };
    await this.upsertLink(row);
    this.invalidateCache(created.shopId);
    if (existing !== null) this.invalidateCache(existing.qrprint_shop_id);

    const warnings: string[] = [];
    let webhookConfigured = false;
    const webhookBase = this.webhookBaseUrl ?? requestWebhookBaseUrl;
    if (webhookBase === undefined) {
      warnings.push(
        "ওয়েবহুক URL সেট করা যায়নি। QRPRINT_WEBHOOK_BASE_URL (পাবলিক HTTPS API ঠিকানা) সেট করে সেটিংস সেভ করুন।",
      );
    } else {
      const configured = await this.configureWebhook(created.apiKey, created.shopId, webhookBase);
      if (configured.webhookSecret !== null) {
        await this.storeWebhookSecret(shop.id, configured.webhookSecret);
        webhookConfigured = true;
      } else if (configured.warning !== null) {
        warnings.push(configured.warning);
      }
    }

    return {
      shop: { id: shop.id, name: shop.name },
      connection: {
        qrprintShopId: created.shopId,
        customerUrl,
        connectedAt: nowIso,
        webhookConfigured,
      },
      pairingToken: created.pairingToken,
      warnings,
    };
  }

  async rotateKey(principal: Principal | null, shopId: string): Promise<{ ok: true }> {
    const staff = requireQrPrintManager(principal);
    this.requireAdmin();
    const shop = await this.requireShop(staff, shopId);
    const link = await this.requireLink(shop.id);
    const storageKey = this.requireStorageKey();
    let rotated: { apiKey: string };
    try {
      rotated = await this.qrPrint.rotateApiKey(link.qrprint_shop_id);
    } catch (error) {
      throw this.mapQrPrintError(error);
    }
    await this.patchLink(shop.id, {
      api_key_encrypted: encryptQrPrintSecret(rotated.apiKey, storageKey),
      updated_at: this.now().toISOString(),
    });
    this.invalidateCache(link.qrprint_shop_id);
    return { ok: true };
  }

  async updateSettings(
    principal: Principal | null,
    shopId: string,
    rawInput: unknown,
    requestWebhookBaseUrl?: string,
  ): Promise<QrPrintSettingsUpdateResult> {
    const staff = requireQrPrintManager(principal);
    const input = validateQrPrintSettingsInput(rawInput);
    const shop = await this.requireShop(staff, shopId);
    const link = await this.requireLink(shop.id);
    const apiKey = this.decrypt(link.api_key_encrypted);
    const warnings: string[] = [];

    const webhookBase = this.webhookBaseUrl ?? requestWebhookBaseUrl;
    let webhookUrl: string | undefined =
      webhookBase === undefined ? undefined : this.webhookUrlFor(webhookBase);

    if (webhookUrl === undefined) {
      try {
        const current = await this.qrPrint.getSettings(apiKey, link.qrprint_shop_id);
        if (current.webhookUrl !== null) webhookUrl = current.webhookUrl;
      } catch {
        warnings.push(
          "ওয়েবহুক URL কনফিগার করা নেই (QRPRINT_WEBHOOK_BASE_URL)। তাই ওয়েবহুক সেট করা যায়নি।",
        );
      }
    }

    let updated: QrPrintClientSettingsResult;
    try {
      updated = await this.qrPrint.updateSettings(apiKey, link.qrprint_shop_id, {
        ...input,
        ...(webhookUrl === undefined ? {} : { webhookUrl }),
      });
    } catch (error) {
      throw this.mapQrPrintError(error);
    }
    this.invalidateCache(link.qrprint_shop_id);

    let webhookConfigured = link.webhook_secret_encrypted !== null;
    if (updated.webhookSecret !== null) {
      await this.storeWebhookSecret(shop.id, updated.webhookSecret);
      webhookConfigured = true;
    } else if (webhookUrl !== undefined && !webhookConfigured) {
      warnings.push(
        "ওয়েবহুক URL পাঠানো হয়েছে, কিন্তু QR Print থেকে webhook_secret পাওয়া যায়নি। আবার সেভ করে দেখুন।",
      );
    }

    return {
      settings: updated.settings,
      webhookConfigured,
      warnings,
    };
  }

  async createPrintLink(
    principal: Principal | null,
    shopId: string,
    rawInput: unknown,
  ): Promise<QrPrintPrintLinkData> {
    const staff = requireQrPrintManager(principal);
    const input = readPrintLinkInput(rawInput);
    const shop = await this.requireShop(staff, shopId);
    const link = await this.requireLink(shop.id);
    const apiKey = this.decrypt(link.api_key_encrypted);
    try {
      const created = await this.qrPrint.createPrintLink(
        apiKey,
        link.qrprint_shop_id,
        input.ttlMinutes,
      );
      return { ...created, printUrl: this.toPublicCustomerUrl(created.printUrl) };
    } catch (error) {
      throw this.mapQrPrintError(error);
    }
  }

  /**
   * Rewrites previously saved QR Print customer URLs (for example old
   * qr-print-cloud.onrender.com/s/shop-xxxx/ rows) to the configured public
   * base. Called once at API startup so shop owners do not have to reconnect or
   * edit anything manually. Safe and idempotent; already-canonical rows are
   * left untouched.
   */
  async migrateLegacyCustomerUrls(): Promise<QrPrintCustomerUrlMigrationResult> {
    type LinkUrlRow = { shop_id?: unknown; customer_url?: unknown };
    let rows: LinkUrlRow[] | null;
    try {
      rows = await this.supabaseJson<LinkUrlRow[]>(
        "GET",
        "/rest/v1/qrprint_shop_links?select=shop_id,customer_url&limit=5000",
      );
    } catch {
      return { checked: 0, migrated: 0, failed: 1 };
    }
    let checked = 0;
    let migrated = 0;
    let failed = 0;
    for (const row of rows ?? []) {
      if (typeof row.shop_id !== "string" || typeof row.customer_url !== "string") continue;
      checked += 1;
      let next: string;
      try {
        next = this.toPublicCustomerUrl(row.customer_url);
      } catch {
        failed += 1;
        continue;
      }
      if (next === row.customer_url) continue;
      try {
        await this.patchLink(row.shop_id, {
          customer_url: next,
          updated_at: this.now().toISOString(),
        });
        migrated += 1;
      } catch {
        failed += 1;
      }
    }
    return { checked, migrated, failed };
  }

  // ---------------------------------------------------------------------------
  // QR Print webhook (server-to-server, HMAC verified over the raw body)
  // ---------------------------------------------------------------------------

  async handleWebhook(input: {
    eventHeader: string | string[] | undefined;
    signatureHeader: string | undefined;
    rawBody: Buffer;
  }): Promise<{ ok: true }> {
    if (this.storageKey === undefined) {
      throw new ApiError("dependency_unavailable", "QR Print ওয়েবহুক এখনো কনফিগার করা হয়নি।");
    }
    const eventHeader = normalizeQrPrintEventHeader(input.eventHeader);
    if (eventHeader === null) {
      throw new ApiError("validation_error", "Invalid QR Print event header.");
    }
    if (input.rawBody.length === 0 || input.rawBody.length > 16_384) {
      throw new ApiError("validation_error", "Invalid QR Print payload.");
    }
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(input.rawBody.toString("utf8"));
    } catch {
      throw new ApiError("validation_error", "Invalid QR Print payload.");
    }
    const payload = parseQrPrintWebhookPayload(parsedBody, eventHeader);
    if (payload === null) {
      throw new ApiError("validation_error", "Invalid QR Print payload.");
    }

    const links = await this.supabaseJson<QrPrintLinkRow[]>(
      "GET",
      `/rest/v1/qrprint_shop_links?select=*&qrprint_shop_id=eq.${encodeURIComponent(payload.qrprintShopId)}&limit=1`,
    );
    const link = links?.[0];
    if (link === undefined) {
      throw new ApiError("not_found", "QR Print shop is not linked.");
    }
    if (link.webhook_secret_encrypted === null) {
      throw new ApiError("unauthenticated", "Invalid webhook signature.");
    }
    let webhookSecret: string;
    try {
      webhookSecret = decryptQrPrintSecret(link.webhook_secret_encrypted, this.storageKey);
    } catch {
      throw new ApiError("unauthenticated", "Invalid webhook signature.");
    }
    if (!verifyQrPrintSignature(webhookSecret, input.rawBody, input.signatureHeader)) {
      throw new ApiError("unauthenticated", "Invalid webhook signature.");
    }

    const order = payload.order;
    const row = {
      shop_id: link.shop_id,
      organization_id: link.organization_id,
      qrprint_shop_id: link.qrprint_shop_id,
      order_id: order.orderId,
      kind: order.kind,
      status: order.status,
      count: order.count,
      pages: order.pages,
      copies: order.copies,
      ai_used: order.aiUsed,
      price_taka: order.priceTaka,
      ordered_at: order.createdAt,
      qrprint_updated_at: order.updatedAt,
      last_event: payload.event,
    };

    let response: Response;
    try {
      response = await this.supabase.request(
        "/rest/v1/qrprint_orders?on_conflict=order_id",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify(row),
        },
        true,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Order could not be stored.");
    }
    if (!response.ok) {
      throw new ApiError("dependency_unavailable", "Order could not be stored.");
    }
    this.invalidateCache(link.qrprint_shop_id);
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  private async configureWebhook(
    apiKey: string,
    qrprintShopId: string,
    webhookBaseUrl: string,
  ): Promise<{ webhookSecret: string | null; warning: string | null }> {
    try {
      const current = await this.qrPrint.getSettings(apiKey, qrprintShopId);
      const updated = await this.qrPrint.updateSettings(apiKey, qrprintShopId, {
        pricesTaka: current.pricesTaka,
        docBwPriceTaka: current.docBwPriceTaka,
        docColourPriceTaka: current.docColourPriceTaka,
        aiEditPriceTaka: current.aiEditPriceTaka,
        webhookUrl: this.webhookUrlFor(webhookBaseUrl),
      });
      this.invalidateCache(qrprintShopId);
      if (updated.webhookSecret === null) {
        return {
          webhookSecret: null,
          warning:
            "ওয়েবহুক URL সেট হয়েছে, কিন্তু QR Print থেকে webhook_secret পাওয়া যায়নি। দাম সেটিংস সেভ করলে আবার চেষ্টা হবে।",
        };
      }
      return { webhookSecret: updated.webhookSecret, warning: null };
    } catch (error) {
      this.invalidateCache(qrprintShopId);
      return {
        webhookSecret: null,
        warning: `ওয়েবহুক সেট করা যায়নি। ${this.mapQrPrintError(error).message}`,
      };
    }
  }

  private webhookUrlFor(baseUrl: string): string {
    return `${baseUrl.replace(/\/+$/, "")}${DEFAULT_QRPRINT_WEBHOOK_PATH}`;
  }

  private requireAdmin(): void {
    if (!this.adminConfigured) {
      throw new ApiError(
        "dependency_unavailable",
        "QR Print অ্যাডমিন টোকেন কনফিগার করা নেই। সার্ভারে QRPRINT_ADMIN_TOKEN সেট করুন।",
      );
    }
  }

  private requireStorageKey(): string {
    if (this.storageKey === undefined) {
      throw new ApiError(
        "dependency_unavailable",
        "QR Print সংরক্ষণ কী কনফিগার করা নেই। সার্ভারে QRPRINT_STORAGE_KEY অথবা QRPRINT_ADMIN_TOKEN সেট করুন।",
      );
    }
    return this.storageKey;
  }

  private decrypt(payload: string): string {
    const key = this.requireStorageKey();
    try {
      return decryptQrPrintSecret(payload, key);
    } catch {
      throw new ApiError(
        "dependency_unavailable",
        "সংরক্ষিত QR Print কী পড়া যাচ্ছে না। Owner/Admin কী রোটেট করুন।",
      );
    }
  }

  private mapQrPrintError(error: unknown): ApiError {
    if (error instanceof ApiError) return error;
    if (error instanceof QrPrintApiError) {
      switch (error.kind) {
        case "not_configured":
          return new ApiError(
            "dependency_unavailable",
            "QR Print অ্যাডমিন টোকেন কনফিগার করা নেই। সার্ভারে QRPRINT_ADMIN_TOKEN সেট করুন।",
          );
        case "timeout":
          return new ApiError(
            "dependency_unavailable",
            "QR Print সার্ভার সময়মতো সাড়া দেয়নি (সম্ভবত Render ফ্রি প্ল্যানে ঘুমিয়ে ছিল)। ৩০–৬০ সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।",
          );
        case "network":
          return new ApiError(
            "dependency_unavailable",
            "QR Print সার্ভারের সাথে সংযোগ করা যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।",
          );
        case "invalid_response":
          return new ApiError(
            "dependency_unavailable",
            "QR Print সার্ভার থেকে সঠিক তথ্য পাওয়া যায়নি। একটু পরে আবার চেষ্টা করুন।",
          );
        case "http":
          if (error.status === 502 || error.status === 503 || error.status === 504) {
            return new ApiError(
              "dependency_unavailable",
              "QR Print সার্ভার এখন ঘুম থেকে জাগছে বা সাময়িকভাবে ব্যস্ত (Render ফ্রি প্ল্যান)। ৩০–৬০ সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।",
            );
          }
          if (error.status === 401 || error.status === 403) {
            return new ApiError(
              "dependency_unavailable",
              "QR Print সংযোগের চাবি কাজ করছে না। Owner/Admin কী রোটেট করুন।",
            );
          }
          if (error.status === 404) {
            return new ApiError(
              "dependency_unavailable",
              "QR Print-এ দোকানটি পাওয়া যায়নি। দোকানটি নতুন করে যুক্ত করতে হতে পারে।",
            );
          }
          if (error.status === 429) {
            return new ApiError(
              "rate_limited",
              "QR Print অনেক বেশি অনুরোধ পেয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।",
            );
          }
          if (error.status === 400 || error.status === 422) {
            return new ApiError(
              "validation_error",
              "QR Print অনুরোধটি গ্রহণ করেনি। তথ্যগুলো যাচাই করে আবার চেষ্টা করুন।",
            );
          }
          return new ApiError(
            "dependency_unavailable",
            "QR Print সার্ভিসে সাময়িক সমস্যা হচ্ছে। একটু পরে আবার চেষ্টা করুন।",
          );
        default:
          return new ApiError(
            "dependency_unavailable",
            "QR Print সার্ভিসে সমস্যা হচ্ছে। একটু পরে আবার চেষ্টা করুন।",
          );
      }
    }
    return new ApiError(
      "dependency_unavailable",
      "QR Print সার্ভিসে সমস্যা হচ্ছে। একটু পরে আবার চেষ্টা করুন।",
    );
  }

  private warningFor(error: unknown, prefix: string): string {
    if (error instanceof QrPrintApiError || error instanceof ApiError) {
      return `${prefix} ${this.mapQrPrintError(error).message}`;
    }
    return prefix;
  }

  private async supabaseJson<T>(
    method: string,
    path: string,
    options: { body?: unknown; prefer?: string } = {},
  ): Promise<T | null> {
    let response: Response;
    try {
      response = await this.supabase.request(
        path,
        {
          method,
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
          ...(options.prefer === undefined ? {} : { headers: { Prefer: options.prefer } }),
        },
        true,
      );
    } catch {
      throw new ApiError(
        "dependency_unavailable",
        "ডাটাবেসে সংযোগ করা যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।",
      );
    }
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 404) {
        throw new ApiError(
          "dependency_unavailable",
          "QR Print ডাটাবেস এখনো প্রস্তুত নয় (মাইগ্রেশন বাকি)। অ্যাডমিনকে মাইগ্রেশন প্রয়োগ করতে বলুন।",
        );
      }
      throw new ApiError(
        "dependency_unavailable",
        "QR Print তথ্য সংরক্ষণ করা যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।",
      );
    }
    if (text.trim().length === 0) return null;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError(
        "dependency_unavailable",
        "QR Print তথ্য সংরক্ষণ করা যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।",
      );
    }
  }

  private async requireShop(staff: StaffPrincipal, shopId: string): Promise<ShopRow> {
    if (!isUuid(shopId)) {
      throw new ApiError("not_found", "দোকান পাওয়া যায়নি।");
    }
    const rows = await this.supabaseJson<ShopRow[]>(
      "GET",
      `/rest/v1/shops?select=id,name,status&id=eq.${shopId}&organization_id=eq.${staff.tenantId}&limit=1`,
    );
    const shop = rows?.[0];
    if (shop === undefined) {
      throw new ApiError("not_found", "দোকান পাওয়া যায়নি বা এই দোকানের অনুমতি নেই।");
    }
    return shop;
  }

  private toPublicCustomerUrl(value: string): string {
    return rebaseQrPrintPublicUrl(value, this.publicBaseUrl);
  }

  private async loadLink(shopId: string): Promise<QrPrintLinkRow | null> {
    const rows = await this.supabaseJson<QrPrintLinkRow[]>(
      "GET",
      `/rest/v1/qrprint_shop_links?select=*&shop_id=eq.${shopId}&limit=1`,
    );
    return rows?.[0] ?? null;
  }

  private async requireLink(shopId: string): Promise<QrPrintLinkRow> {
    const link = await this.loadLink(shopId);
    if (link === null) {
      throw new ApiError("not_found", "এই দোকান এখনো QR Print-এর সাথে যুক্ত হয়নি।");
    }
    return link;
  }

  private async upsertLink(row: QrPrintLinkRow): Promise<void> {
    await this.supabaseJson("POST", "/rest/v1/qrprint_shop_links", {
      body: row,
      prefer: "resolution=merge-duplicates,return=minimal",
    });
  }

  private async patchLink(shopId: string, patch: Record<string, unknown>): Promise<void> {
    await this.supabaseJson("PATCH", `/rest/v1/qrprint_shop_links?shop_id=eq.${shopId}`, {
      body: patch,
      prefer: "return=minimal",
    });
  }

  private async storeWebhookSecret(shopId: string, webhookSecret: string): Promise<void> {
    const storageKey = this.requireStorageKey();
    await this.patchLink(shopId, {
      webhook_secret_encrypted: encryptQrPrintSecret(webhookSecret, storageKey),
      updated_at: this.now().toISOString(),
    });
  }

  private async loadLocalOrders(
    shopId: string,
  ): Promise<Array<QrPrintOrderData & { source: "local" }>> {
    const rows = await this.supabaseJson<QrPrintOrderRow[]>(
      "GET",
      `/rest/v1/qrprint_orders?select=order_id,kind,status,count,pages,copies,ai_used,price_taka,ordered_at,qrprint_updated_at&shop_id=eq.${shopId}&order=created_at.desc&limit=100`,
    );
    return (rows ?? []).map((row) => ({
      orderId: row.order_id,
      kind: row.kind,
      status: normalizeStoredStatus(row.status),
      count: row.count,
      pages: row.pages,
      copies: row.copies,
      aiUsed: row.ai_used === true,
      priceTaka: Number(row.price_taka) || 0,
      createdAt: row.ordered_at,
      updatedAt: row.qrprint_updated_at,
      source: "local" as const,
    }));
  }

  private async cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const nowMs = this.now().getTime();
    const hit = this.cache.get(key);
    if (hit !== undefined && hit.expiresAt > nowMs) return hit.value as T;
    const value = await loader();
    if (ttlMs > 0) {
      this.cache.set(key, { expiresAt: nowMs + ttlMs, value });
      if (this.cache.size > 500) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
    }
    return value;
  }

  private invalidateCache(qrprintShopId: string): void {
    const prefix = `${qrprintShopId}:`;
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(prefix)) this.cache.delete(key);
    }
  }
}

function readOptionalTrimmed(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : undefined;
}

export function loadQrPrintService(
  env: Record<string, string | undefined>,
): QrPrintService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (url.length === 0 || serviceRoleKey.length === 0) return undefined;

  const adminToken = readOptionalTrimmed(env.QRPRINT_ADMIN_TOKEN);
  const storageKey = readOptionalTrimmed(env.QRPRINT_STORAGE_KEY) ?? adminToken;
  if (storageKey !== undefined && storageKey.length < 16) {
    throw new Error("QRPRINT_STORAGE_KEY (or QRPRINT_ADMIN_TOKEN) must be at least 16 characters.");
  }
  const baseUrl = normalizeQrPrintBaseUrl(
    readOptionalTrimmed(env.QRPRINT_BASE_URL) ?? DEFAULT_QRPRINT_BASE_URL,
  );
  const publicBaseUrl = normalizeQrPrintPublicBaseUrl(
    readOptionalTrimmed(env.QRPRINT_PUBLIC_BASE_URL) ?? DEFAULT_QRPRINT_PUBLIC_BASE_URL,
  );
  const webhookBaseRaw = readOptionalTrimmed(env.QRPRINT_WEBHOOK_BASE_URL);
  const webhookBaseUrl =
    webhookBaseRaw === undefined ? undefined : normalizeWebhookBaseUrl(webhookBaseRaw);

  return new QrPrintService({
    supabase: { url, serviceRoleKey },
    baseUrl,
    publicBaseUrl,
    ...(adminToken === undefined ? {} : { adminToken }),
    ...(storageKey === undefined ? {} : { storageKey }),
    ...(webhookBaseUrl === undefined ? {} : { webhookBaseUrl }),
  });
}
