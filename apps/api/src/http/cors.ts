import type { FastifyInstance, FastifyReply } from "fastify";

const LOCAL_DEV_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"] as const;
const ALLOWED_METHODS = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS";
const REQUESTED_HEADERS_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~,\- ]+$/;

function appendVary(reply: FastifyReply, value: string): void {
  const current = reply.getHeader("vary");
  const existing = Array.isArray(current)
    ? current.map(String)
    : current === undefined
      ? []
      : [String(current)];
  const parts = existing
    .flatMap((entry) => entry.split(","))
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (!parts.some((entry) => entry.toLowerCase() === value.toLowerCase())) {
    parts.push(value);
  }
  reply.header("Vary", parts.join(", "));
}

/**
 * Resolves the browser origins allowed to call the API.
 *
 * - Production: only the origin of APP_PUBLIC_URL (the deployed web app).
 * - Development/test: APP_PUBLIC_URL origin (when set) plus local Vite origins.
 *
 * Missing APP_PUBLIC_URL in production leaves CORS disabled (fail closed) rather
 * than allowing arbitrary origins.
 */
export function resolveCorsAllowedOrigins(env: Record<string, string | undefined>): string[] {
  const origins = new Set<string>();
  const appPublicUrl = env.APP_PUBLIC_URL?.trim() ?? "";

  if (appPublicUrl.length > 0) {
    let parsed: URL;
    try {
      parsed = new URL(appPublicUrl);
    } catch {
      throw new Error("APP_PUBLIC_URL is invalid for CORS.");
    }

    const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
      throw new Error("APP_PUBLIC_URL must use HTTPS except localhost development.");
    }
    if (
      parsed.username.length > 0 ||
      parsed.password.length > 0 ||
      parsed.search.length > 0 ||
      parsed.hash.length > 0
    ) {
      throw new Error("APP_PUBLIC_URL must not contain credentials, query, or fragment.");
    }

    origins.add(parsed.origin);
  }

  if (env.NODE_ENV !== "production") {
    for (const origin of LOCAL_DEV_ORIGINS) {
      origins.add(origin);
    }
  }

  return [...origins];
}

export function registerCors(app: FastifyInstance, allowedOrigins: readonly string[]): void {
  const allowed = new Set(allowedOrigins);
  if (allowed.size === 0) {
    return;
  }

  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (typeof origin !== "string" || !allowed.has(origin)) {
      return;
    }

    appendVary(reply, "Origin");
    reply.header("Access-Control-Allow-Origin", origin);

    if (request.method !== "OPTIONS") {
      return;
    }

    const requestedHeaders = request.headers["access-control-request-headers"];
    if (typeof requestedHeaders === "string" && requestedHeaders.trim().length > 0) {
      if (!REQUESTED_HEADERS_PATTERN.test(requestedHeaders)) {
        reply.status(400).send();
        return;
      }
      reply.header("Access-Control-Allow-Headers", requestedHeaders);
    }

    reply.header("Access-Control-Allow-Methods", ALLOWED_METHODS);
    reply.header("Access-Control-Max-Age", "600");
    reply.status(204).send();
  });
}
