import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { SessionResolver } from "../auth/session.js";
import type { StaffPrincipal } from "../auth/principal.js";
import {
  DEFAULT_QRPRINT_BASE_URL,
  DEFAULT_QRPRINT_PUBLIC_BASE_URL,
  QrPrintApiError,
  QrPrintClient,
} from "./client.js";
import { QrPrintService, loadQrPrintService } from "./service.js";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const ORG2_ID = "22222222-2222-4222-8222-222222222222";
const SHOP_ID = "33333333-3333-4333-8333-333333333333";
const MEMBER_ID = "44444444-4444-4444-8444-444444444444";
const QRPRINT_ORIGIN = "https://qrprint.test";
const PUBLIC_ORIGIN = "https://print.livocal.tech";
const LEGACY_ORIGIN = "https://qr-print-cloud.onrender.com";
const SUPABASE_ORIGIN = "https://supabase.test";
const ADMIN_TOKEN = "test-admin-token-0123456789";
const STORAGE_KEY = "test-storage-key-0123456789abcdef";
const SERVICE_ROLE_KEY = "test-service-role-key-0123456789";

type FakeShop = {
  shopId: string;
  shopName: string;
  pairingToken: string;
  apiKey: string;
  customerUrl: string;
  webhookSecret: string | null;
  settings: {
    prices_taka: Record<string, number>;
    doc_bw_price_taka: number;
    doc_colour_price_taka: number;
    ai_edit_price_taka: number;
    webhook_url: string | null;
  };
  orders: Array<Record<string, unknown>>;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * In-memory fake of both the external QR Print API and the Supabase REST
 * endpoints the service uses. Exercised through a single injected fetch so the
 * real QrPrintClient, service, routes, Fastify raw-body webhook parser and
 * crypto run end-to-end without any network access.
 */
class FakeWorld {
  readonly adminToken = ADMIN_TOKEN;
  readonly serviceRoleKey = SERVICE_ROLE_KEY;
  readonly qrprintOrigin = QRPRINT_ORIGIN;
  readonly shops = new Map<string, FakeShop>();
  readonly links = new Map<string, Record<string, unknown>>();
  readonly orders = new Map<string, Record<string, unknown>>();
  readonly printLinks = new Map<string, { qrprintShopId: string; used: boolean }>();
  readonly requestCounts = { summary: 0, orders: 0, settingsGet: 0, settingsPut: 0 };
  failQrPrint = false;
  /** Simulates QR Print returning links with the legacy Render hostname. */
  useLegacyHost = false;
  private shopCounter = 0;
  private keyCounter = 0;
  private tokenCounter = 0;

  readonly supabaseShops = [
    { id: SHOP_ID, name: "Test Print Shop", status: "active", organization_id: ORG_ID },
  ];

  fetchImpl: typeof fetch = async (input, init) => {
    const target =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(target);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    const bodyText = typeof init?.body === "string" ? init.body : "";
    if (url.origin === SUPABASE_ORIGIN) return this.handleSupabase(url, method, headers, bodyText);
    if (url.origin === QRPRINT_ORIGIN || url.origin === PUBLIC_ORIGIN) {
      return this.handleQrPrint(url, method, headers, bodyText);
    }
    return new Response("not found", { status: 404 });
  };

  private handleQrPrint(url: URL, method: string, headers: Headers, bodyText: string): Response {
    if (this.failQrPrint) throw new TypeError("fetch failed");
    const path = url.pathname;

    const customerMatch = /^\/shop\/([^/]+)$/.exec(path);
    if (method === "GET" && customerMatch !== null) {
      const shop = this.shops.get(decodeURIComponent(customerMatch[1] ?? ""));
      if (shop === undefined) return new Response("shop not found", { status: 404 });
      return new Response(
        `<html><body><h1>${shop.shopName}</h1>${JSON.stringify(shop.settings.prices_taka)}` +
          `<p>bw=${shop.settings.doc_bw_price_taka} colour=${shop.settings.doc_colour_price_taka} ai=${shop.settings.ai_edit_price_taka}</p></body></html>`,
        { status: 200, headers: { "Content-Type": "text/html" } },
      );
    }

    const printMatch = /^\/print\/([^/]+)$/.exec(path);
    if (method === "GET" && printMatch !== null) {
      const link = this.printLinks.get(decodeURIComponent(printMatch[1] ?? ""));
      if (link === undefined) return new Response("print link not found", { status: 404 });
      if (link.used) return new Response("print link already used", { status: 410 });
      link.used = true;
      return new Response("print page (one-time)", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    }

    if (path === "/api/v1/shops" && method === "POST") {
      if (headers.get("x-admin-token") !== this.adminToken)
        return jsonResponse({ message: "admin required" }, 401);
      const body = JSON.parse(bodyText) as { shop_name: string };
      this.shopCounter += 1;
      const shopId = `qrp_shop_${this.shopCounter}`;
      const shop: FakeShop = {
        shopId,
        shopName: body.shop_name,
        pairingToken: `pair_${this.shopCounter}_${"x".repeat(12)}`,
        apiKey: `qrp_live_${this.shopCounter}_${"k".repeat(16)}`,
        customerUrl: `${this.useLegacyHost ? LEGACY_ORIGIN : QRPRINT_ORIGIN}/shop/${shopId}`,
        webhookSecret: null,
        settings: {
          prices_taka: { "4": 20, "8": 40, "12": 55, "16": 70, "20": 85, "24": 100 },
          doc_bw_price_taka: 5,
          doc_colour_price_taka: 20,
          ai_edit_price_taka: 2,
          webhook_url: null,
        },
        orders: [],
      };
      this.shops.set(shopId, shop);
      return jsonResponse(
        {
          shop_id: shop.shopId,
          customer_url: shop.customerUrl,
          pairing_token: shop.pairingToken,
          api_key: shop.apiKey,
        },
        201,
      );
    }

    const shopMatch =
      /^\/api\/v1\/shops\/([^/]+)(\/api-key|\/settings|\/orders|\/summary|\/print-link)?$/.exec(
        path,
      );
    if (shopMatch === null) return new Response("not found", { status: 404 });
    const shop = this.shops.get(decodeURIComponent(shopMatch[1] ?? ""));
    if (shop === undefined) return jsonResponse({ message: "shop not found" }, 404);
    const suffix = shopMatch[2] ?? "";

    if (suffix === "/api-key" && method === "POST") {
      if (headers.get("x-admin-token") !== this.adminToken)
        return jsonResponse({ message: "admin required" }, 401);
      this.keyCounter += 1;
      shop.apiKey = `qrp_live_rotated_${this.keyCounter}_${"r".repeat(12)}`;
      return jsonResponse({ shop_id: shop.shopId, api_key: shop.apiKey });
    }

    if (headers.get("authorization") !== `Bearer ${shop.apiKey}`) {
      return jsonResponse({ message: "invalid api key" }, 401);
    }

    if (suffix === "" && method === "GET") {
      return jsonResponse({ shop_id: shop.shopId, shop_name: shop.shopName });
    }

    if (suffix === "/settings" && method === "GET") {
      this.requestCounts.settingsGet += 1;
      return jsonResponse({ ...shop.settings });
    }

    if (suffix === "/settings" && method === "PUT") {
      this.requestCounts.settingsPut += 1;
      const body = JSON.parse(bodyText) as Record<string, unknown>;
      const prices = body.prices_taka;
      if (typeof prices === "object" && prices !== null && !Array.isArray(prices)) {
        const clean: Record<string, number> = {};
        for (const [key, value] of Object.entries(prices)) {
          if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
            return jsonResponse({ message: "invalid prices" }, 422);
          }
          clean[key] = value;
        }
        shop.settings.prices_taka = clean;
      }
      for (const [apiKey, field] of [
        ["doc_bw_price_taka", "doc_bw_price_taka"],
        ["doc_colour_price_taka", "doc_colour_price_taka"],
        ["ai_edit_price_taka", "ai_edit_price_taka"],
      ] as const) {
        const value = body[apiKey];
        if (typeof value === "number") shop.settings[field] = value;
      }
      let newSecret: string | null = null;
      if (typeof body.webhook_url === "string" && body.webhook_url.length > 0) {
        shop.settings.webhook_url = body.webhook_url;
        if (shop.webhookSecret === null) {
          this.tokenCounter += 1;
          shop.webhookSecret = `whsec_${this.tokenCounter}_${"w".repeat(16)}`;
          newSecret = shop.webhookSecret;
        }
      }
      return jsonResponse({
        ok: true,
        ...shop.settings,
        ...(newSecret === null ? {} : { webhook_secret: newSecret }),
      });
    }

    if (suffix === "/orders" && method === "GET") {
      this.requestCounts.orders += 1;
      return jsonResponse({ orders: shop.orders });
    }

    if (suffix === "/summary" && method === "GET") {
      this.requestCounts.summary += 1;
      const byStatus: Record<string, number> = {};
      let income = 0;
      for (const order of shop.orders) {
        const status = String(order.status);
        byStatus[status] = (byStatus[status] ?? 0) + 1;
        if (status === "done") income += Number(order.price_taka ?? 0);
      }
      return jsonResponse({
        date: "2026-12-29",
        orders: shop.orders.length,
        by_status: byStatus,
        income_taka: income,
        income_queued_taka: 0,
        photos: 0,
        doc_pages: 0,
        ai_edits: 0,
        ai_income_taka: 0,
      });
    }

    if (suffix === "/print-link" && method === "POST") {
      const body = JSON.parse(bodyText) as { ttl_minutes: number };
      if (!Number.isInteger(body.ttl_minutes) || body.ttl_minutes < 1 || body.ttl_minutes > 1440) {
        return jsonResponse({ message: "invalid ttl" }, 422);
      }
      this.tokenCounter += 1;
      const token = `pl_${this.tokenCounter}_${"t".repeat(10)}`;
      this.printLinks.set(token, { qrprintShopId: shop.shopId, used: false });
      return jsonResponse({
        print_url: `${this.useLegacyHost ? LEGACY_ORIGIN : QRPRINT_ORIGIN}/print/${token}`,
        expires_at: new Date(Date.now() + body.ttl_minutes * 60_000).toISOString(),
      });
    }

    return new Response("not found", { status: 404 });
  }

  private handleSupabase(url: URL, method: string, headers: Headers, bodyText: string): Response {
    if (headers.get("apikey") !== this.serviceRoleKey) {
      return jsonResponse({ message: "unauthorized" }, 401);
    }
    const parts = url.pathname.split("/").filter((part) => part.length > 0);
    const table = parts[2] ?? "";
    const eq = (name: string): string | null => {
      const value = url.searchParams.get(name);
      return value !== null && value.startsWith("eq.") ? value.slice(3) : null;
    };

    if (table === "shops" && method === "GET") {
      const id = eq("id");
      const organizationId = eq("organization_id");
      const rows = this.supabaseShops.filter(
        (shop) =>
          (id === null || shop.id === id) &&
          (organizationId === null || shop.organization_id === organizationId),
      );
      return jsonResponse(rows);
    }

    if (table === "qrprint_shop_links") {
      if (method === "GET") {
        const shopId = eq("shop_id");
        const qrprintShopId = eq("qrprint_shop_id");
        const rows = [...this.links.values()].filter(
          (row) =>
            (shopId === null || row.shop_id === shopId) &&
            (qrprintShopId === null || row.qrprint_shop_id === qrprintShopId),
        );
        return jsonResponse(rows);
      }
      if (method === "POST") {
        const row = JSON.parse(bodyText) as Record<string, unknown>;
        this.links.set(String(row.shop_id), row);
        return new Response(null, { status: 201 });
      }
      if (method === "PATCH") {
        const shopId = eq("shop_id");
        const row = this.links.get(shopId ?? "");
        if (row !== undefined) {
          Object.assign(row, JSON.parse(bodyText) as Record<string, unknown>);
        }
        return new Response(null, { status: 204 });
      }
    }

    if (table === "qrprint_orders") {
      if (method === "GET") {
        const shopId = eq("shop_id");
        const rows = [...this.orders.values()]
          .filter((row) => shopId === null || row.shop_id === shopId)
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        return jsonResponse(rows);
      }
      if (method === "POST") {
        const row = JSON.parse(bodyText) as Record<string, unknown>;
        const orderId = String(row.order_id);
        const existing = this.orders.get(orderId);
        const now = new Date().toISOString();
        this.orders.set(orderId, {
          ...(existing ?? { created_at: now }),
          ...row,
          updated_at: now,
        });
        return new Response(null, { status: 201 });
      }
    }

    return jsonResponse({ message: "not found" }, 404);
  }
}

function staff(role: StaffPrincipal["role"], tenantId: string): StaffPrincipal {
  return { type: "staff", userId: "user-1", memberId: MEMBER_ID, tenantId, role };
}

const sessionResolver: SessionResolver = async (request) => {
  const header = request.headers.authorization ?? "";
  if (header === "Bearer owner-token") return staff("owner", ORG_ID);
  if (header === "Bearer admin2-token") return staff("admin", ORG2_ID);
  if (header === "Bearer operator-token") return staff("operator", ORG_ID);
  return null;
};

function authHeaders(token: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    host: "api.formpilot.test",
    "x-forwarded-proto": "https",
  };
}

describe("QR Print integration acceptance", () => {
  let world: FakeWorld;
  let service: QrPrintService;
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    world = new FakeWorld();
    service = new QrPrintService({
      supabase: {
        url: SUPABASE_ORIGIN,
        serviceRoleKey: world.serviceRoleKey,
        fetchImpl: world.fetchImpl,
      },
      baseUrl: QRPRINT_ORIGIN,
      adminToken: world.adminToken,
      storageKey: STORAGE_KEY,
      fetchImpl: world.fetchImpl,
      summaryCacheMs: 10_000,
      ordersCacheMs: 10_000,
      settingsCacheMs: 10_000,
    });
    app = buildApp({ logger: false, sessionResolver, qrPrint: service });
  });

  afterEach(async () => {
    await app.close();
  });

  async function connectShop() {
    return app.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/connect`,
      headers: authHeaders("owner-token"),
      payload: { shopName: "Test Print Shop" },
    });
  }

  async function settingsPayload(overrides: Record<string, unknown> = {}) {
    return {
      pricesTaka: { "4": 25, "8": 45, "12": 60, "16": 75, "20": 90, "24": 105 },
      docBwPriceTaka: 6,
      docColourPriceTaka: 22,
      aiEditPriceTaka: 3,
      ...overrides,
    };
  }

  it("shows not-connected state, connects a shop, and keeps every secret encrypted and out of responses", async () => {
    const before = await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(before.statusCode).toBe(200);
    expect(before.json()).toMatchObject({
      connected: false,
      connection: null,
      summary: null,
      orders: [],
    });

    const connect = await connectShop();
    expect(connect.statusCode).toBe(201);
    const body = connect.json();
    expect(body.pairingToken).toMatch(/^pair_/);
    expect(body.connection.customerUrl).toBe(`${PUBLIC_ORIGIN}/shop/qrp_shop_1`);
    expect(body.connection.webhookConfigured).toBe(true);

    // QR Print was called with the webhook URL derived from the public HTTPS API origin.
    const qrShop = world.shops.get("qrp_shop_1");
    expect(qrShop?.settings.webhook_url).toBe("https://api.formpilot.test/hooks/qrprint");
    expect(qrShop?.webhookSecret).toMatch(/^whsec_/);

    // Pairing token is shown once and never stored; API key + webhook secret are encrypted at rest.
    const linkRow = world.links.get(SHOP_ID);
    expect(linkRow).toBeDefined();
    expect(linkRow?.customer_url).toBe(`${PUBLIC_ORIGIN}/shop/qrp_shop_1`);
    const storedLinkText = JSON.stringify(linkRow);
    expect(storedLinkText).not.toContain(qrShop?.apiKey ?? "__missing__");
    expect(storedLinkText).not.toContain(qrShop?.webhookSecret ?? "__missing__");
    expect(storedLinkText).not.toContain(body.pairingToken);
    expect(String(linkRow?.api_key_encrypted)).toMatch(/^v1:/);
    expect(String(linkRow?.webhook_secret_encrypted)).toMatch(/^v1:/);

    // The API key, admin token, pairing token (after connect) and webhook secret never appear in responses.
    expect(connect.body).not.toContain(world.adminToken);
    expect(connect.body).not.toContain(qrShop?.apiKey ?? "__missing__");
    expect(connect.body).not.toContain(qrShop?.webhookSecret ?? "__missing__");

    const overview = await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(overview.statusCode).toBe(200);
    expect(overview.body).not.toContain(world.adminToken);
    expect(overview.body).not.toContain(qrShop?.apiKey ?? "__missing__");
    expect(overview.body).not.toContain(qrShop?.webhookSecret ?? "__missing__");
    expect(overview.body).not.toContain(body.pairingToken);
    const overviewBody = overview.json();
    expect(overviewBody.connected).toBe(true);
    expect(overviewBody.connection.customerUrl).toBe(`${PUBLIC_ORIGIN}/shop/qrp_shop_1`);
    expect(overviewBody.connection.webhookConfigured).toBe(true);
    expect(overviewBody.summary).toMatchObject({ orders: 0, incomeTaka: 0 });
    expect(overviewBody.orders).toEqual([]);
    expect(overviewBody.ordersSource).toBe("live");
    expect(overviewBody.settings.pricesTaka).toEqual({
      "4": 20,
      "8": 40,
      "12": 55,
      "16": 70,
      "20": 85,
      "24": 100,
    });

    // Connecting again without replace is rejected.
    const again = await connectShop();
    expect(again.statusCode).toBe(409);
  });

  it("opens the customer URL and reflects price changes made in FormPilot", async () => {
    const connect = await connectShop();
    expect(connect.statusCode).toBe(201);
    const customerUrl = String(connect.json().connection.customerUrl);
    const pageBefore = await world.fetchImpl(customerUrl);
    expect(pageBefore.status).toBe(200);
    expect(await pageBefore.text()).toContain('"12":55');

    const put = await app.inject({
      method: "PUT",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/settings`,
      headers: authHeaders("owner-token"),
      payload: await settingsPayload(),
    });
    expect(put.statusCode).toBe(200);
    const putBody = put.json();
    expect(putBody.ok).toBe(true);
    expect(putBody.webhookConfigured).toBe(true);
    const qrShop = world.shops.get("qrp_shop_1");
    expect(put.body).not.toContain(qrShop?.apiKey ?? "__missing__");
    expect(put.body).not.toContain(qrShop?.webhookSecret ?? "__missing__");
    expect(put.body).not.toContain(world.adminToken);

    const pageAfter = await world.fetchImpl(customerUrl);
    expect(await pageAfter.text()).toContain('"12":60');

    const overview = await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(overview.json().settings).toMatchObject({
      docBwPriceTaka: 6,
      docColourPriceTaka: 22,
      aiEditPriceTaka: 3,
    });
    expect(overview.json().settings.pricesTaka["24"]).toBe(105);
  });

  it("validates price inputs: positive numbers and only allowed photo quantities", async () => {
    await connectShop();
    const putsBefore = world.requestCounts.settingsPut;
    const invalidPayloads: Array<Record<string, unknown>> = [
      await settingsPayload({
        pricesTaka: { "4": 20, "8": 40, "12": 55, "16": 70, "20": 85, "24": 100, "6": 30 },
      }),
      await settingsPayload({ pricesTaka: { "4": 20, "8": 40, "12": 55, "16": 70, "20": 85 } }),
      await settingsPayload({ docBwPriceTaka: 0 }),
      await settingsPayload({ aiEditPriceTaka: -2 }),
      await settingsPayload({ docColourPriceTaka: "20" }),
      await settingsPayload({ docColourPriceTaka: 20.999 }),
      { ...(await settingsPayload()), extra: true },
    ];
    for (const payload of invalidPayloads) {
      const response = await app.inject({
        method: "PUT",
        url: `/v1/staff/qrprint/shops/${SHOP_ID}/settings`,
        headers: authHeaders("owner-token"),
        payload,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("validation_error");
    }
    // Nothing invalid reached QR Print.
    expect(world.requestCounts.settingsPut).toBe(putsBefore);
    expect(world.shops.get("qrp_shop_1")?.settings.prices_taka["12"]).toBe(55);
  });

  it("creates one-time customer print links that stop working after the first use", async () => {
    await connectShop();
    const created = await app.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/print-link`,
      headers: authHeaders("owner-token"),
      payload: { ttlMinutes: 30 },
    });
    expect(created.statusCode).toBe(200);
    const { printUrl, expiresAt } = created.json();
    expect(printUrl).toMatch(/^https:\/\/print\.livocal\.tech\/print\//);
    expect(Number.isFinite(Date.parse(expiresAt))).toBe(true);

    const first = await world.fetchImpl(printUrl);
    expect(first.status).toBe(200);
    const second = await world.fetchImpl(printUrl);
    expect(second.status).toBe(410);

    const badTtl = await app.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/print-link`,
      headers: authHeaders("owner-token"),
      payload: { ttlMinutes: 0 },
    });
    expect(badTtl.statusCode).toBe(400);
  });

  it("accepts signed webhooks idempotently, rejects bad signatures, and falls back to the local ledger", async () => {
    const connect = await connectShop();
    expect(connect.statusCode).toBe(201);
    const qrShop = world.shops.get("qrp_shop_1");
    const webhookSecret = qrShop?.webhookSecret ?? "";
    expect(webhookSecret.length).toBeGreaterThan(10);

    const order = {
      order_id: "ord_1001",
      kind: "photo",
      status: "done",
      count: 8,
      pages: 1,
      copies: 8,
      ai_used: false,
      price_taka: 45,
      created_at: "2026-12-29T09:55:00.000Z",
      updated_at: "2026-12-29T10:00:00.000Z",
    };
    const payload = {
      event: "print.done",
      shop_id: "qrp_shop_1",
      order,
      sent_at: "2026-12-29T10:00:01.000Z",
    };
    const rawBody = JSON.stringify(payload);
    // QR Print signs with HMAC(key = SHA256(webhook_secret), raw body).
    const sign = (secret: string, body: string) =>
      `sha256=${createHmac("sha256", createHash("sha256").update(secret).digest())
        .update(body)
        .digest("hex")}`;
    world.shops.get("qrp_shop_1")?.orders.push(order);

    const webhook = (signature: string, body = rawBody, event = "print.done") =>
      app.inject({
        method: "POST",
        url: "/hooks/qrprint",
        headers: {
          "content-type": "application/json",
          "x-qrprint-event": event,
          "x-qrprint-signature": signature,
        },
        payload: body,
      });

    // Bad signatures are rejected and nothing is stored.
    const badSig = await webhook(sign("wrong-secret", rawBody));
    expect(badSig.statusCode).toBe(401);
    const missingSig = await app.inject({
      method: "POST",
      url: "/hooks/qrprint",
      headers: { "content-type": "application/json", "x-qrprint-event": "print.done" },
      payload: rawBody,
    });
    expect(missingSig.statusCode).toBe(401);
    expect(world.orders.size).toBe(0);

    // Valid signature is accepted; retries (duplicates) are idempotent by order_id.
    const first = await webhook(sign(webhookSecret, rawBody));
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ ok: true });
    const duplicate = await webhook(sign(webhookSecret, rawBody));
    expect(duplicate.statusCode).toBe(200);
    expect(world.orders.size).toBe(1);
    const stored = world.orders.get("ord_1001");
    expect(stored).toMatchObject({
      shop_id: SHOP_ID,
      organization_id: ORG_ID,
      qrprint_shop_id: "qrp_shop_1",
      order_id: "ord_1001",
      status: "done",
      price_taka: 45,
      last_event: "print.done",
    });

    // A later event for the same order updates the same local row.
    const cancelledBody = JSON.stringify({
      ...payload,
      event: "print.cancelled",
      order: { ...order, status: "cancelled" },
    });
    const update = await webhook(
      sign(webhookSecret, cancelledBody),
      cancelledBody,
      "print.cancelled",
    );
    expect(update.statusCode).toBe(200);
    expect(world.orders.size).toBe(1);
    expect(world.orders.get("ord_1001")?.status).toBe("cancelled");

    // Wrong event header / unknown shop / malformed JSON are rejected.
    const badEvent = await webhook(sign(webhookSecret, rawBody), rawBody, "print.failed");
    expect(badEvent.statusCode).toBe(400);
    const badJson = await webhook(sign(webhookSecret, "{not-json"), "{not-json");
    expect(badJson.statusCode).toBe(400);
    const unknownShopBody = JSON.stringify({ ...payload, shop_id: "qrp_unknown" });
    const unknownShop = await webhook(sign(webhookSecret, unknownShopBody), unknownShopBody);
    expect(unknownShop.statusCode).toBe(404);

    // Overview shows live orders + summary while QR Print is reachable.
    const live = await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(live.statusCode).toBe(200);
    expect(live.json().ordersSource).toBe("live");
    expect(live.json().summary.orders).toBe(1);

    // When QR Print is down, overview still responds with local ledger orders and Bangla warnings.
    // Use a fresh service instance so the in-memory summary/orders cache from the live call is empty.
    world.failQrPrint = true;
    const fallbackService = new QrPrintService({
      supabase: {
        url: SUPABASE_ORIGIN,
        serviceRoleKey: world.serviceRoleKey,
        fetchImpl: world.fetchImpl,
      },
      baseUrl: QRPRINT_ORIGIN,
      adminToken: world.adminToken,
      storageKey: STORAGE_KEY,
      fetchImpl: world.fetchImpl,
    });
    const fallbackApp = buildApp({ logger: false, sessionResolver, qrPrint: fallbackService });
    const fallback = await fallbackApp.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(fallback.statusCode).toBe(200);
    const fallbackBody = fallback.json();
    expect(fallbackBody.connected).toBe(true);
    expect(fallbackBody.ordersSource).toBe("local");
    expect(fallbackBody.orders).toHaveLength(1);
    expect(fallbackBody.orders[0]).toMatchObject({
      orderId: "ord_1001",
      status: "cancelled",
      source: "local",
    });
    expect(fallbackBody.summary).toBeNull();
    expect(fallbackBody.warnings.length).toBeGreaterThan(0);
    await fallbackApp.close();
  });

  it("rotates the QR Print API key without exposing it and keeps working with the new key", async () => {
    await connectShop();
    const oldKey = world.shops.get("qrp_shop_1")?.apiKey ?? "";
    const rotate = await app.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/rotate-key`,
      headers: authHeaders("owner-token"),
    });
    expect(rotate.statusCode).toBe(200);
    expect(rotate.body).not.toContain(world.adminToken);
    const newKey = world.shops.get("qrp_shop_1")?.apiKey ?? "";
    expect(newKey).not.toBe(oldKey);
    expect(rotate.body).not.toContain(newKey);
    expect(JSON.stringify(world.links.get(SHOP_ID))).not.toContain(newKey);

    // Old key is dead at QR Print; the service uses the updated encrypted key.
    const oldKeyCall = await world.fetchImpl(`${QRPRINT_ORIGIN}/api/v1/shops/qrp_shop_1/summary`, {
      headers: { authorization: `Bearer ${oldKey}` },
    });
    expect(oldKeyCall.status).toBe(401);
    const overview = await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().summary).not.toBeNull();
  });

  it("caches summary/orders/settings briefly and invalidates after settings changes", async () => {
    await connectShop();
    const before = { ...world.requestCounts };
    await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(world.requestCounts.summary - before.summary).toBe(1);
    expect(world.requestCounts.orders - before.orders).toBe(1);

    await app.inject({
      method: "PUT",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/settings`,
      headers: authHeaders("owner-token"),
      payload: await settingsPayload(),
    });
    const putsBefore = world.requestCounts.settingsPut;
    await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(world.requestCounts.summary).toBe(before.summary + 2);
    expect(world.requestCounts.settingsPut).toBe(putsBefore);
  });

  it("enforces staff role and shop ownership before every QR Print call", async () => {
    // Unauthenticated is rejected.
    const anonymous = await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
    });
    expect(anonymous.statusCode).toBe(401);

    // Operators cannot use the QR Print management section.
    const operator = await app.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/connect`,
      headers: authHeaders("operator-token"),
      payload: {},
    });
    expect(operator.statusCode).toBe(403);

    // An owner from another organization cannot see or connect this shop.
    const foreignOverview = await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("admin2-token"),
    });
    expect(foreignOverview.statusCode).toBe(404);
    const foreignConnect = await app.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/connect`,
      headers: authHeaders("admin2-token"),
      payload: {},
    });
    expect(foreignConnect.statusCode).toBe(404);
    expect(world.shops.size).toBe(0);

    // Malformed shop ids are rejected without touching QR Print.
    const badShop = await app.inject({
      method: "POST",
      url: "/v1/staff/qrprint/shops/not-a-uuid/print-link",
      headers: authHeaders("owner-token"),
      payload: {},
    });
    expect(badShop.statusCode).toBe(404);
  });

  it("returns Bangla setup errors when the admin token is missing and supports replace for a lost QR Print shop", async () => {
    const noAdminWorld = new FakeWorld();
    const noAdminService = new QrPrintService({
      supabase: {
        url: SUPABASE_ORIGIN,
        serviceRoleKey: noAdminWorld.serviceRoleKey,
        fetchImpl: noAdminWorld.fetchImpl,
      },
      baseUrl: QRPRINT_ORIGIN,
      storageKey: STORAGE_KEY,
      fetchImpl: noAdminWorld.fetchImpl,
    });
    const noAdminApp = buildApp({ logger: false, sessionResolver, qrPrint: noAdminService });
    const denied = await noAdminApp.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/connect`,
      headers: authHeaders("owner-token"),
      payload: {},
    });
    expect(denied.statusCode).toBe(503);
    expect(denied.json().error.message).toContain("QRPRINT_ADMIN_TOKEN");
    await noAdminApp.close();

    await connectShop();
    const replace = await app.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/connect`,
      headers: authHeaders("owner-token"),
      payload: { replace: true, shopName: "Recovered Shop" },
    });
    expect(replace.statusCode).toBe(201);
    expect(replace.json().connection.qrprintShopId).toBe("qrp_shop_2");
    expect(world.links.get(SHOP_ID)?.qrprint_shop_id).toBe("qrp_shop_2");
  });

  it("rewrites legacy Render links to the new public domain and auto-migrates saved old customer URLs", async () => {
    world.useLegacyHost = true;
    const connect = await connectShop();
    expect(connect.statusCode).toBe(201);
    expect(connect.json().connection.customerUrl).toBe(`${PUBLIC_ORIGIN}/shop/qrp_shop_1`);
    expect(world.shops.get("qrp_shop_1")?.customerUrl).toBe(`${LEGACY_ORIGIN}/shop/qrp_shop_1`);
    expect(world.links.get(SHOP_ID)?.customer_url).toBe(`${PUBLIC_ORIGIN}/shop/qrp_shop_1`);

    const createdLink = await app.inject({
      method: "POST",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/print-link`,
      headers: authHeaders("owner-token"),
      payload: { ttlMinutes: 30 },
    });
    expect(createdLink.statusCode).toBe(200);
    expect(createdLink.json().printUrl).toMatch(/^https:\/\/print\.livocal\.tech\/print\//);

    // Simulate an old row saved before the domain change (live DB shape).
    const oldSaved = `${LEGACY_ORIGIN}/s/shop-a4943803/`;
    world.links.get(SHOP_ID)!.customer_url = oldSaved;

    // Read path already returns the canonical link even before the DB rewrite.
    const before = await app.inject({
      method: "GET",
      url: `/v1/staff/qrprint/shops/${SHOP_ID}/overview`,
      headers: authHeaders("owner-token"),
    });
    expect(before.statusCode).toBe(200);
    expect(before.json().connection.customerUrl).toBe(`${PUBLIC_ORIGIN}/s/shop-a4943803/`);
    expect(before.body).not.toContain(LEGACY_ORIGIN);

    // Startup migration persists the rewritten URL and is idempotent.
    await expect(service.migrateLegacyCustomerUrls()).resolves.toEqual({
      checked: 1,
      migrated: 1,
      failed: 0,
    });
    expect(world.links.get(SHOP_ID)?.customer_url).toBe(`${PUBLIC_ORIGIN}/s/shop-a4943803/`);
    await expect(service.migrateLegacyCustomerUrls()).resolves.toEqual({
      checked: 1,
      migrated: 0,
      failed: 0,
    });
  });

  it("uses a configured QRPRINT_PUBLIC_BASE_URL override for customer and print links", async () => {
    const customWorld = new FakeWorld();
    const customService = new QrPrintService({
      supabase: {
        url: SUPABASE_ORIGIN,
        serviceRoleKey: customWorld.serviceRoleKey,
        fetchImpl: customWorld.fetchImpl,
      },
      baseUrl: QRPRINT_ORIGIN,
      publicBaseUrl: "https://qr.example",
      adminToken: customWorld.adminToken,
      storageKey: STORAGE_KEY,
      fetchImpl: customWorld.fetchImpl,
    });
    const customApp = buildApp({ logger: false, sessionResolver, qrPrint: customService });
    try {
      const connect = await customApp.inject({
        method: "POST",
        url: `/v1/staff/qrprint/shops/${SHOP_ID}/connect`,
        headers: authHeaders("owner-token"),
        payload: { shopName: "Test Print Shop" },
      });
      expect(connect.statusCode).toBe(201);
      expect(connect.json().connection.customerUrl).toBe("https://qr.example/shop/qrp_shop_1");
      const print = await customApp.inject({
        method: "POST",
        url: `/v1/staff/qrprint/shops/${SHOP_ID}/print-link`,
        headers: authHeaders("owner-token"),
        payload: { ttlMinutes: 30 },
      });
      expect(print.statusCode).toBe(200);
      expect(print.json().printUrl).toMatch(/^https:\/\/qr\.example\/print\//);
    } finally {
      await customApp.close();
    }
  });
});

describe("QR Print client and env loading", () => {
  it("maps QR Print errors without leaking credentials", async () => {
    const client = new QrPrintClient({
      baseUrl: "https://qrprint.test",
      adminToken: "super-secret-admin-token",
      fetchImpl: async () => new Response("denied", { status: 401 }),
    });
    await expect(client.createShop("X")).rejects.toMatchObject({ kind: "http", status: 401 });
    try {
      await client.createShop("X");
    } catch (error) {
      expect(error).toBeInstanceOf(QrPrintApiError);
      expect(String((error as Error).message)).not.toContain("super-secret-admin-token");
    }
  });

  it("loads the service from env and validates base/webhook/public URLs", () => {
    const baseEnv = {
      SUPABASE_URL: SUPABASE_ORIGIN,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
    };
    expect(DEFAULT_QRPRINT_BASE_URL).toBe("https://print.livocal.tech");
    expect(DEFAULT_QRPRINT_PUBLIC_BASE_URL).toBe("https://print.livocal.tech");
    expect(loadQrPrintService({})).toBeUndefined();
    expect(loadQrPrintService(baseEnv)).toBeInstanceOf(QrPrintService);
    expect(() =>
      loadQrPrintService({ ...baseEnv, QRPRINT_BASE_URL: "http://qrprint.example.com" }),
    ).toThrow(/HTTPS/);
    expect(() =>
      loadQrPrintService({ ...baseEnv, QRPRINT_PUBLIC_BASE_URL: "http://qrprint.example.com" }),
    ).toThrow(/HTTPS/);
    expect(() =>
      loadQrPrintService({
        ...baseEnv,
        QRPRINT_PUBLIC_BASE_URL: "https://print.livocal.tech/some-path",
      }),
    ).toThrow(/origin/);
    expect(() =>
      loadQrPrintService({ ...baseEnv, QRPRINT_WEBHOOK_BASE_URL: "https://api.example.com/path" }),
    ).toThrow(/origin/);
    expect(() => loadQrPrintService({ ...baseEnv, QRPRINT_STORAGE_KEY: "short" })).toThrow(
      /at least 16/,
    );
  });
});
