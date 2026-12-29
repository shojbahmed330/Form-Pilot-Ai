import { describe, expect, it } from "vitest";
import { buildApp } from "../app";
import { resolveCorsAllowedOrigins } from "./cors";

describe("resolveCorsAllowedOrigins", () => {
  it("allows local Vite origins outside production", () => {
    expect(resolveCorsAllowedOrigins({ NODE_ENV: "development" })).toEqual([
      "http://127.0.0.1:5173",
      "http://localhost:5173",
    ]);
  });

  it("uses only the APP_PUBLIC_URL origin in production", () => {
    expect(
      resolveCorsAllowedOrigins({
        NODE_ENV: "production",
        APP_PUBLIC_URL: "https://app.formpilot.example/some/path",
      }),
    ).toEqual(["https://app.formpilot.example"]);
  });

  it("fails closed in production without APP_PUBLIC_URL", () => {
    expect(resolveCorsAllowedOrigins({ NODE_ENV: "production" })).toEqual([]);
  });

  it("rejects insecure non-local APP_PUBLIC_URL values", () => {
    expect(() =>
      resolveCorsAllowedOrigins({
        NODE_ENV: "production",
        APP_PUBLIC_URL: "http://app.example.com",
      }),
    ).toThrow(/HTTPS/);
  });

  it("rejects APP_PUBLIC_URL with credentials, query, or fragment", () => {
    for (const value of [
      "https://user:pass@app.example.com",
      "https://app.example.com/?x=1",
      "https://app.example.com/#fragment",
    ]) {
      expect(() =>
        resolveCorsAllowedOrigins({ NODE_ENV: "production", APP_PUBLIC_URL: value }),
      ).toThrow(/credentials, query, or fragment/);
    }
  });

  it("adds explicit Vercel preview or alias origins from APP_ALLOWED_ORIGINS in production", () => {
    expect(
      resolveCorsAllowedOrigins({
        NODE_ENV: "production",
        APP_PUBLIC_URL: "https://app.formpilot.example",
        APP_ALLOWED_ORIGINS:
          "https://formpilot-preview.vercel.app, https://formpilot-git-feature-team.vercel.app/",
      }),
    ).toEqual([
      "https://app.formpilot.example",
      "https://formpilot-preview.vercel.app",
      "https://formpilot-git-feature-team.vercel.app",
    ]);
  });

  it("deduplicates origins listed in both APP_PUBLIC_URL and APP_ALLOWED_ORIGINS", () => {
    expect(
      resolveCorsAllowedOrigins({
        NODE_ENV: "production",
        APP_PUBLIC_URL: "https://app.formpilot.example",
        APP_ALLOWED_ORIGINS: "https://app.formpilot.example",
      }),
    ).toEqual(["https://app.formpilot.example"]);
  });

  it("rejects insecure, malformed, pathful, or localhost APP_ALLOWED_ORIGINS values in production", () => {
    for (const value of [
      "not-a-url",
      "http://formpilot-preview.vercel.app",
      "https://formpilot-preview.vercel.app/path",
      "https://user:pass@formpilot-preview.vercel.app",
      "https://formpilot-preview.vercel.app/?x=1",
      "https://formpilot-preview.vercel.app/#fragment",
      "http://localhost:5173",
      "https://localhost:5173",
    ]) {
      expect(() =>
        resolveCorsAllowedOrigins({
          NODE_ENV: "production",
          APP_PUBLIC_URL: "https://app.formpilot.example",
          APP_ALLOWED_ORIGINS: value,
        }),
      ).toThrow(/APP_ALLOWED_ORIGINS/);
    }
  });

  it("allows local http origins from APP_ALLOWED_ORIGINS only outside production", () => {
    expect(
      resolveCorsAllowedOrigins({
        NODE_ENV: "development",
        APP_ALLOWED_ORIGINS: "http://127.0.0.1:4173",
      }),
    ).toEqual(["http://127.0.0.1:4173", "http://127.0.0.1:5173", "http://localhost:5173"]);
  });
});

describe("API CORS handling", () => {
  it("answers preflight requests for allowed origins", async () => {
    const app = buildApp({
      logger: false,
      corsAllowedOrigins: resolveCorsAllowedOrigins({ NODE_ENV: "development" }),
    });

    const response = await app.inject({
      method: "OPTIONS",
      url: "/v1/documents/upload",
      headers: {
        origin: "http://127.0.0.1:5173",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type,x-document-category",
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:5173");
    expect(response.headers["access-control-allow-methods"]).toContain("POST");
    expect(response.headers["access-control-allow-headers"]).toBe(
      "authorization,content-type,x-document-category",
    );
    expect(response.headers.vary).toContain("Origin");
    await app.close();
  });

  it("adds CORS headers to normal and error responses for allowed origins", async () => {
    const app = buildApp({
      logger: false,
      corsAllowedOrigins: ["http://127.0.0.1:5173"],
    });

    const health = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://127.0.0.1:5173" },
    });
    expect(health.statusCode).toBe(200);
    expect(health.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:5173");

    const missing = await app.inject({
      method: "GET",
      url: "/v1/does-not-exist",
      headers: { origin: "http://127.0.0.1:5173" },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:5173");
    await app.close();
  });

  it("does not send CORS headers or answer preflight for disallowed origins", async () => {
    const app = buildApp({
      logger: false,
      corsAllowedOrigins: ["https://app.formpilot.example"],
    });

    const preflight = await app.inject({
      method: "OPTIONS",
      url: "/v1/documents/upload",
      headers: {
        origin: "https://evil.example",
        "access-control-request-method": "POST",
      },
    });
    expect(preflight.statusCode).toBe(404);
    expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();

    const health = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://evil.example" },
    });
    expect(health.statusCode).toBe(200);
    expect(health.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });

  it("rejects malformed requested CORS headers", async () => {
    const app = buildApp({
      logger: false,
      corsAllowedOrigins: ["http://127.0.0.1:5173"],
    });

    const response = await app.inject({
      method: "OPTIONS",
      url: "/v1/documents/upload",
      headers: {
        origin: "http://127.0.0.1:5173",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization\r\nx-injected: 1",
      },
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  it("leaves CORS disabled when no origins are configured", async () => {
    const app = buildApp({ logger: false });
    const response = await app.inject({
      method: "OPTIONS",
      url: "/v1/documents/upload",
      headers: { origin: "http://127.0.0.1:5173" },
    });
    expect(response.statusCode).toBe(404);
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });
});
