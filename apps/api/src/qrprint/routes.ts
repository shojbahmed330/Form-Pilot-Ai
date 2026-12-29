import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import type { QrPrintService } from "./service.js";

export type QrPrintRouteDeps = {
  service: QrPrintService;
  sessionResolver: SessionResolver;
};

const SHOP_ID_MAX_LENGTH = 64;
const WEBHOOK_PATH = "/hooks/qrprint";
const WEBHOOK_BODY_LIMIT = 64 * 1024;

function firstHeader(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length > 0) return value[0];
  return undefined;
}

/**
 * Derives the public HTTPS API origin from proxy headers (e.g. a hosted
 * container behind an HTTPS load balancer) for the QR Print webhook URL.
 * Returns undefined for plain local HTTP requests so we never register a
 * webhook URL that QR Print's cloud cannot reach.
 */
export function derivePublicHttpsBaseUrl(request: FastifyRequest): string | undefined {
  const host =
    firstHeader(request.headers["x-forwarded-host"]) ?? firstHeader(request.headers.host);
  if (host === undefined || host.length === 0 || host.length > 255 || /[\s/\\]/.test(host)) {
    return undefined;
  }
  const protoRaw = firstHeader(request.headers["x-forwarded-proto"]) ?? request.protocol;
  const proto = protoRaw.split(",")[0]?.trim().toLowerCase();
  if (proto !== "https") return undefined;
  try {
    const url = new URL(`https://${host}`);
    if (
      url.username.length > 0 ||
      url.password.length > 0 ||
      url.pathname !== "/" ||
      url.search.length > 0 ||
      url.hash.length > 0
    ) {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

function readShopId(request: FastifyRequest): string {
  const params = request.params as { shopId?: unknown };
  const shopId = typeof params.shopId === "string" ? params.shopId.trim() : "";
  return shopId.length > SHOP_ID_MAX_LENGTH ? "" : shopId;
}

export function registerQrPrintRoutes(app: FastifyInstance, deps: QrPrintRouteDeps): void {
  const resolvePrincipal = (request: FastifyRequest) =>
    deps.sessionResolver({ headers: { authorization: request.headers.authorization } });

  app.get("/v1/staff/qrprint/shops/:shopId/overview", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    const overview = await deps.service.getOverview(principal, readShopId(request));
    reply.header("Cache-Control", "no-store").send(overview);
  });

  app.post("/v1/staff/qrprint/shops/:shopId/connect", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    const result = await deps.service.connect(
      principal,
      readShopId(request),
      request.body ?? {},
      derivePublicHttpsBaseUrl(request),
    );
    reply.header("Cache-Control", "no-store").status(201).send(result);
  });

  app.post("/v1/staff/qrprint/shops/:shopId/rotate-key", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    await deps.service.rotateKey(principal, readShopId(request));
    reply.header("Cache-Control", "no-store").send({ ok: true });
  });

  app.put("/v1/staff/qrprint/shops/:shopId/settings", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    const result = await deps.service.updateSettings(
      principal,
      readShopId(request),
      request.body ?? {},
      derivePublicHttpsBaseUrl(request),
    );
    reply.header("Cache-Control", "no-store").send({ ok: true, ...result });
  });

  app.post("/v1/staff/qrprint/shops/:shopId/print-link", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    const result = await deps.service.createPrintLink(
      principal,
      readShopId(request),
      request.body ?? {},
    );
    reply.header("Cache-Control", "no-store").send({ ok: true, ...result });
  });

  // Scoped raw-body parser so the webhook handler can verify the HMAC signature
  // over the exact bytes received (Fastify's default JSON parser is untouched
  // for every other route).
  void app.register(async (webhookApp) => {
    webhookApp.removeAllContentTypeParsers();
    webhookApp.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => {
      done(null, body);
    });

    webhookApp.post(WEBHOOK_PATH, { bodyLimit: WEBHOOK_BODY_LIMIT }, async (request, reply) => {
      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(typeof request.body === "string" ? request.body : "", "utf8");
      const signatureHeader = firstHeader(request.headers["x-qrprint-signature"]);
      await deps.service.handleWebhook({
        eventHeader: request.headers["x-qrprint-event"],
        signatureHeader,
        rawBody,
      });
      reply.header("Cache-Control", "no-store").send({ ok: true });
    });
  });
}
