import { supabase } from "../lib/supabase";

export class QrPrintDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QrPrintDataError";
  }
}

export const QRPRINT_PHOTO_QUANTITIES = ["4", "8", "12", "16", "20", "24"] as const;
export type QrPrintPhotoQuantity = (typeof QRPRINT_PHOTO_QUANTITIES)[number];

export type QrPrintSummary = {
  date: string;
  orders: number;
  byStatus: Record<string, number>;
  incomeTaka: number;
  incomeQueuedTaka: number;
  photos: number;
  docPages: number;
  aiEdits: number;
  aiIncomeTaka: number;
};

export type QrPrintOrderItem = {
  orderId: string;
  kind: string;
  status: string;
  count: number;
  pages: number;
  copies: number;
  aiUsed: boolean;
  priceTaka: number;
  createdAt: string | null;
  updatedAt: string | null;
  source: "live" | "local";
};

export type QrPrintSettings = {
  pricesTaka: Record<QrPrintPhotoQuantity, number>;
  docBwPriceTaka: number;
  docColourPriceTaka: number;
  aiEditPriceTaka: number;
  webhookUrl: string | null;
};

export type QrPrintSettingsInput = {
  pricesTaka: Record<QrPrintPhotoQuantity, number>;
  docBwPriceTaka: number;
  docColourPriceTaka: number;
  aiEditPriceTaka: number;
};

export type QrPrintConnection = {
  qrprintShopId: string;
  customerUrl: string;
  connectedAt: string;
  webhookConfigured: boolean;
};

export type QrPrintOverview = {
  shop: { id: string; name: string };
  connected: boolean;
  connection: QrPrintConnection | null;
  summary: QrPrintSummary | null;
  orders: QrPrintOrderItem[];
  ordersSource: "live" | "local" | "none";
  settings: QrPrintSettings | null;
  webhookConfigured: boolean;
  warnings: string[];
};

export type QrPrintConnectResult = {
  shop: { id: string; name: string };
  connection: QrPrintConnection;
  pairingToken: string;
  warnings: string[];
};

export type QrPrintSettingsResult = {
  settings: QrPrintSettings | null;
  webhookConfigured: boolean;
  warnings: string[];
};

export type QrPrintPrintLink = {
  printUrl: string;
  expiresAt: string | null;
};

function readApiBaseUrl(): string {
  const raw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (raw.length === 0) {
    throw new QrPrintDataError("Backend API is not configured for this environment.");
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new QrPrintDataError("Backend API is not configured for this environment.");
  }
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))
  ) {
    throw new QrPrintDataError("Backend API is not configured for this environment.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function qrPrintRequest(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Record<string, unknown> | null> {
  const apiBase = readApiBaseUrl();
  if (supabase === null) {
    throw new QrPrintDataError("Supabase is not configured for this environment.");
  }
  const { data, error } = await supabase.auth.getSession();
  if (error !== null || data.session === null) {
    throw new QrPrintDataError("সেশন শেষ হয়ে গেছে। আবার সাইন ইন করুন।");
  }

  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        Accept: "application/json",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    throw new QrPrintDataError("QR Print সার্ভারে সংযোগ করা যায়নি। একটু পরে আবার চেষ্টা করুন।");
  }

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const json =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  if (!response.ok) {
    const errorRecord =
      json !== null &&
      typeof json.error === "object" &&
      json.error !== null &&
      !Array.isArray(json.error)
        ? (json.error as Record<string, unknown>)
        : null;
    const message =
      typeof errorRecord?.message === "string" && errorRecord.message.trim().length > 0
        ? errorRecord.message
        : response.status === 429
          ? "অনেক বেশি অনুরোধ পাঠানো হয়েছে। একটু পরে চেষ্টা করুন।"
          : "QR Print অনুরোধটি সম্পন্ন হয়নি। একটু পরে আবার চেষ্টা করুন।";
    throw new QrPrintDataError(message);
  }
  return json;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function bool(value: unknown): boolean {
  return value === true;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function parseConnection(value: unknown): QrPrintConnection | null {
  const record = asRecord(value);
  if (record === null) return null;
  const qrprintShopId = str(record.qrprintShopId);
  const customerUrl = str(record.customerUrl);
  if (qrprintShopId.length === 0 || customerUrl.length === 0) return null;
  return {
    qrprintShopId,
    customerUrl,
    connectedAt: str(record.connectedAt),
    webhookConfigured: bool(record.webhookConfigured),
  };
}

function parseSummary(value: unknown): QrPrintSummary | null {
  const record = asRecord(value);
  if (record === null) return null;
  const byStatusRecord = asRecord(record.byStatus) ?? {};
  const byStatus: Record<string, number> = {};
  for (const [key, raw] of Object.entries(byStatusRecord)) {
    byStatus[key] = num(raw);
  }
  return {
    date: str(record.date),
    orders: num(record.orders),
    byStatus,
    incomeTaka: num(record.incomeTaka),
    incomeQueuedTaka: num(record.incomeQueuedTaka),
    photos: num(record.photos),
    docPages: num(record.docPages),
    aiEdits: num(record.aiEdits),
    aiIncomeTaka: num(record.aiIncomeTaka),
  };
}

function parseSettings(value: unknown): QrPrintSettings | null {
  const record = asRecord(value);
  if (record === null) return null;
  const pricesRecord = asRecord(record.pricesTaka) ?? {};
  const pricesTaka = {} as Record<QrPrintPhotoQuantity, number>;
  for (const quantity of QRPRINT_PHOTO_QUANTITIES) {
    pricesTaka[quantity] = num(pricesRecord[quantity]);
  }
  const webhookUrlRaw = record.webhookUrl;
  return {
    pricesTaka,
    docBwPriceTaka: num(record.docBwPriceTaka),
    docColourPriceTaka: num(record.docColourPriceTaka),
    aiEditPriceTaka: num(record.aiEditPriceTaka),
    webhookUrl:
      typeof webhookUrlRaw === "string" && webhookUrlRaw.length > 0 ? webhookUrlRaw : null,
  };
}

function parseOrder(value: unknown): QrPrintOrderItem | null {
  const record = asRecord(value);
  if (record === null) return null;
  const orderId = str(record.orderId);
  if (orderId.length === 0) return null;
  return {
    orderId,
    kind: str(record.kind, "unknown"),
    status: str(record.status, "pending"),
    count: num(record.count),
    pages: num(record.pages),
    copies: num(record.copies),
    aiUsed: bool(record.aiUsed),
    priceTaka: num(record.priceTaka),
    createdAt: typeof record.createdAt === "string" ? record.createdAt : null,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : null,
    source: record.source === "local" ? "local" : "live",
  };
}

export async function getQrPrintOverview(shopId: string): Promise<QrPrintOverview> {
  const body = await qrPrintRequest(
    `/v1/staff/qrprint/shops/${encodeURIComponent(shopId)}/overview`,
  );
  if (body === null) throw new QrPrintDataError("QR Print তথ্য পাওয়া যায়নি।");
  const shopRecord = asRecord(body.shop);
  const orders = Array.isArray(body.orders)
    ? body.orders
        .map((entry) => parseOrder(entry))
        .filter((entry): entry is QrPrintOrderItem => entry !== null)
    : [];
  const ordersSourceRaw = body.ordersSource;
  const ordersSource =
    ordersSourceRaw === "live" || ordersSourceRaw === "local" || ordersSourceRaw === "none"
      ? ordersSourceRaw
      : "none";
  return {
    shop: { id: str(shopRecord?.id, shopId), name: str(shopRecord?.name) },
    connected: bool(body.connected),
    connection: parseConnection(body.connection),
    summary: parseSummary(body.summary),
    orders,
    ordersSource,
    settings: parseSettings(body.settings),
    webhookConfigured: bool(body.webhookConfigured),
    warnings: stringList(body.warnings),
  };
}

export async function connectQrPrintShop(
  shopId: string,
  input: { shopName?: string; replace?: boolean },
): Promise<QrPrintConnectResult> {
  const body = await qrPrintRequest(
    `/v1/staff/qrprint/shops/${encodeURIComponent(shopId)}/connect`,
    {
      method: "POST",
      body: input,
    },
  );
  const connection = parseConnection(body?.connection);
  const pairingToken = str(body?.pairingToken);
  if (body === null || connection === null || pairingToken.length === 0) {
    throw new QrPrintDataError("QR Print সংযোগের সঠিক তথ্য পাওয়া যায়নি। আবার চেষ্টা করুন।");
  }
  const shopRecord = asRecord(body.shop);
  return {
    shop: { id: str(shopRecord?.id, shopId), name: str(shopRecord?.name) },
    connection,
    pairingToken,
    warnings: stringList(body.warnings),
  };
}

export async function rotateQrPrintApiKey(shopId: string): Promise<void> {
  await qrPrintRequest(`/v1/staff/qrprint/shops/${encodeURIComponent(shopId)}/rotate-key`, {
    method: "POST",
    body: {},
  });
}

export async function saveQrPrintSettings(
  shopId: string,
  settings: QrPrintSettingsInput,
): Promise<QrPrintSettingsResult> {
  const body = await qrPrintRequest(
    `/v1/staff/qrprint/shops/${encodeURIComponent(shopId)}/settings`,
    {
      method: "PUT",
      body: settings,
    },
  );
  if (body === null) throw new QrPrintDataError("দাম সেভ করা যায়নি। আবার চেষ্টা করুন।");
  return {
    settings: parseSettings(body.settings),
    webhookConfigured: bool(body.webhookConfigured),
    warnings: stringList(body.warnings),
  };
}

export async function createQrPrintLink(
  shopId: string,
  ttlMinutes: number,
): Promise<QrPrintPrintLink> {
  const body = await qrPrintRequest(
    `/v1/staff/qrprint/shops/${encodeURIComponent(shopId)}/print-link`,
    {
      method: "POST",
      body: { ttlMinutes },
    },
  );
  const printUrl = str(body?.printUrl);
  if (body === null || printUrl.length === 0) {
    throw new QrPrintDataError("প্রিন্ট লিংক তৈরি করা যায়নি। আবার চেষ্টা করুন।");
  }
  return {
    printUrl,
    expiresAt: typeof body.expiresAt === "string" ? body.expiresAt : null,
  };
}
