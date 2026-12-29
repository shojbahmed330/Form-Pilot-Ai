import { createHmac, timingSafeEqual } from "node:crypto";
import { QRPRINT_ORDER_STATUSES, type QrPrintOrderData, type QrPrintOrderStatus } from "./types.js";

const EVENT_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export type QrPrintWebhookPayload = {
  event: string;
  qrprintShopId: string;
  order: QrPrintOrderData;
};

/**
 * Verifies `X-QRPrint-Signature: sha256=<hex>` over the exact raw request body
 * using the shop's stored webhook secret. Uses a constant-time comparison.
 */
export function verifyQrPrintSignature(
  secret: string,
  rawBody: Buffer,
  signatureHeader: string | undefined,
): boolean {
  if (typeof signatureHeader !== "string" || secret.length === 0) return false;
  const match = /^sha256=([0-9a-fA-F]{64})$/.exec(signatureHeader.trim());
  if (match === null || match[1] === undefined) return false;
  const provided = Buffer.from(match[1], "hex");
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function normalizeQrPrintEventHeader(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  return EVENT_PATTERN.test(trimmed) ? trimmed : null;
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readNonEmptyString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return null;
  if (hasControlCharacter(trimmed)) return null;
  return trimmed;
}

function readOrderId(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return readNonEmptyString(value, 128);
}

function readNonNegativeInt(value: unknown, fallback: number): number | null {
  if (value === undefined || value === null) return fallback;
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num)) return null;
  return num;
}

function readPrice(value: unknown): number | null {
  if (value === undefined || value === null) return 0;
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
}

function readIso(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/**
 * Validates a QR Print webhook body:
 * `{event, shop_id, order:{order_id, kind, status, count, pages, copies, ai_used,
 * price_taka, created_at, updated_at}, sent_at}`.
 */
export function parseQrPrintWebhookPayload(
  rawBody: unknown,
  eventHeader: string,
): QrPrintWebhookPayload | null {
  const record = readRecord(rawBody);
  if (record === null) return null;

  const bodyEvent = typeof record.event === "string" ? record.event.trim().toLowerCase() : "";
  if (bodyEvent.length === 0 || !EVENT_PATTERN.test(bodyEvent) || bodyEvent !== eventHeader) {
    return null;
  }

  const qrprintShopId = readNonEmptyString(record.shop_id ?? record.shopId, 128);
  if (qrprintShopId === null) return null;

  const order = readRecord(record.order);
  if (order === null) return null;

  const orderId = readOrderId(order.order_id ?? order.orderId);
  if (orderId === null) return null;

  const statusRaw = typeof order.status === "string" ? order.status.trim().toLowerCase() : "";
  if (!(QRPRINT_ORDER_STATUSES as readonly string[]).includes(statusRaw)) return null;

  const count = readNonNegativeInt(order.count, 0);
  const pages = readNonNegativeInt(order.pages, 0);
  const copies = readNonNegativeInt(order.copies, 0);
  const priceTaka = readPrice(order.price_taka ?? order.priceTaka);
  if (count === null || pages === null || copies === null || priceTaka === null) return null;

  const aiUsedRaw = order.ai_used ?? order.aiUsed;
  if (aiUsedRaw !== undefined && typeof aiUsedRaw !== "boolean") return null;

  const kind = readNonEmptyString(order.kind, 40) ?? "unknown";

  return {
    event: bodyEvent,
    qrprintShopId,
    order: {
      orderId,
      kind,
      status: statusRaw as QrPrintOrderStatus,
      count,
      pages,
      copies,
      aiUsed: aiUsedRaw === true,
      priceTaka,
      createdAt: readIso(order.created_at ?? order.createdAt),
      updatedAt: readIso(order.updated_at ?? order.updatedAt),
    },
  };
}
