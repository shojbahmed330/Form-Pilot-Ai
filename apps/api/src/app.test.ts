import { describe, expect, it } from "vitest";
import { buildApp } from "./app";

const fixedNow = () => new Date("2026-12-13T00:00:00.000Z");

describe("buildApp", () => {
  it("constructs a Fastify app with injected services", async () => {
    const app = buildApp({ logger: false, now: fixedNow });

    expect(app.services.sessionResolver).toBeTypeOf("function");
    await app.close();
  });

  it("uses the injected session resolver", async () => {
    const app = buildApp({
      logger: false,
      sessionResolver: async () => ({
        type: "staff",
        userId: "user_operator",
        tenantId: "tenant_a",
        role: "operator",
      }),
    });

    await expect(
      app.services.sessionResolver({ headers: { authorization: "Bearer test" } }),
    ).resolves.toEqual({
      type: "staff",
      userId: "user_operator",
      tenantId: "tenant_a",
      role: "operator",
    });
    await app.close();
  });

  it("returns a stable health response", async () => {
    const app = buildApp({ logger: false, now: fixedNow });
    const response = await app.inject({
      method: "GET",
      url: "/health",
      headers: { "x-request-id": "client-request-123" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ok",
      service: "formpilot-api",
      version: "0.1.0",
      timestamp: "2026-12-13T00:00:00.000Z",
      request_id: "client-request-123",
    });
    await app.close();
  });

  it("returns readiness status", async () => {
    const app = buildApp({ logger: false });
    const response = await app.inject({
      method: "GET",
      url: "/ready",
      headers: { "x-request-id": "client-request-123" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ready",
      checks: { process: "ok" },
      request_id: "client-request-123",
    });
    await app.close();
  });

  it("returns 503 when a readiness check is degraded", async () => {
    const app = buildApp({
      logger: false,
      readinessChecks: async () => ({ process: "ok", database: "degraded" }),
    });
    const response = await app.inject({
      method: "GET",
      url: "/ready",
      headers: { "x-request-id": "client-request-123" },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: "not_ready",
      checks: { process: "ok", database: "degraded" },
      request_id: "client-request-123",
    });
    await app.close();
  });

  it("returns 503 when a readiness check throws", async () => {
    const app = buildApp({
      logger: false,
      readinessChecks: async () => {
        throw new Error("database secret");
      },
    });
    const response = await app.inject({
      method: "GET",
      url: "/ready",
      headers: { "x-request-id": "client-request-123" },
    });

    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain("database secret");
    expect(response.json()).toEqual({
      status: "not_ready",
      checks: { process: "ok", dependencies: "degraded" },
      request_id: "client-request-123",
    });
    await app.close();
  });

  it("returns the stable error envelope for unknown routes", async () => {
    const app = buildApp({ logger: false });
    const response = await app.inject({ method: "GET", url: "/missing" });
    const body = response.json();

    expect(response.statusCode).toBe(404);
    expect(body.error.code).toBe("not_found");
    expect(body.error.message).toBe("Route not found.");
    expect(body.error.request_id).toBeTruthy();
    expect(response.headers["x-request-id"]).toBe(body.error.request_id);
    await app.close();
  });

  it("propagates a valid client request ID", async () => {
    const app = buildApp({ logger: false });
    const response = await app.inject({
      method: "GET",
      url: "/health",
      headers: { "x-request-id": "client-request-123" },
    });

    expect(response.headers["x-request-id"]).toBe("client-request-123");
    await app.close();
  });

  it("generates a request ID when one is absent", async () => {
    const app = buildApp({ logger: false });
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.headers["x-request-id"]).toMatch(/^req_/);
    await app.close();
  });

  it("maps schema validation failures to validation_error", async () => {
    const app = buildApp({ logger: false });
    app.get(
      "/validate",
      {
        schema: {
          querystring: {
            type: "object",
            required: ["id"],
            properties: { id: { type: "string" } },
          },
        },
      },
      async () => ({ ok: true }),
    );

    const response = await app.inject({ method: "GET", url: "/validate" });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("validation_error");
    await app.close();
  });

  it("does not leak unknown error details or secrets", async () => {
    const app = buildApp({ logger: false });
    app.get("/boom", async () => {
      throw new Error("SUPABASE_SERVICE_ROLE_KEY=secret-value");
    });

    const response = await app.inject({
      method: "GET",
      url: "/boom",
      headers: { "x-request-id": "client-request-123" },
    });

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("secret-value");
    expect(response.body).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(response.headers["x-request-id"]).toBe("client-request-123");
    expect(response.json()).toEqual({
      error: {
        code: "internal_error",
        message: "An unexpected error occurred.",
        request_id: "client-request-123",
      },
    });
    await app.close();
  });
});
