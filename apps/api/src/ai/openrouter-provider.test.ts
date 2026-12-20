import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import {
  createOpenRouterProvider,
  OpenRouterError,
  parseOpenRouterEnv,
} from "./openrouter-provider.js";

const enabledEnv = {
  AI_PROVIDER_ENABLED: "true",
  AI_PROVIDER_API_KEY: "synthetic-openrouter-key-not-real",
  AI_PROVIDER_MODEL: "openai/gpt-4o-mini",
  AI_PROVIDER_BASE_URL: "https://openrouter.ai/api/v1",
  AI_PROVIDER_TIMEOUT_MS: "5000",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("OpenRouter API provider", () => {
  it("stays disabled by default and fails closed on partial enabled config", () => {
    expect(parseOpenRouterEnv({})).toMatchObject({
      enabled: false,
      provider: "openrouter",
      model: "openrouter/auto",
      baseUrl: "https://openrouter.ai/api/v1",
    });

    expect(() => parseOpenRouterEnv({ AI_PROVIDER_ENABLED: "true" })).toThrow(
      /AI_PROVIDER_API_KEY|OPENROUTER_API_KEY/,
    );

    expect(
      parseOpenRouterEnv({ OPENROUTER_API_KEY: "synthetic-key", AI_PROVIDER_ENABLED: "false" }),
    ).toMatchObject({
      enabled: false,
      apiKey: "synthetic-key",
    });

    expect(() =>
      parseOpenRouterEnv({ ...enabledEnv, AI_PROVIDER_BASE_URL: "http://openrouter.ai/api/v1" }),
    ).toThrow(/HTTPS/i);
  });

  it("calls OpenRouter chat completions with server-side headers and parses JSON", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(init?.method).toBe("POST");
      const headers = init?.headers as Record<string, string>;
      expect(headers.authorization).toBe("Bearer synthetic-openrouter-key-not-real");
      expect(headers["http-referer"]).toBe("https://app.example.test");
      expect(headers["x-title"]).toBe("FormPilot AI");
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
        response_format: { type: string };
        provider: { zdr: boolean; data_collection: string; only?: string[] };
      };
      expect(body.model).toBe("openai/gpt-4o-mini");
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(body.provider).toEqual({ zdr: true, data_collection: "deny" });
      expect(body.messages[0]?.content).toContain("untrusted data");
      expect(body.messages[1]?.content).toBe("Extract the requested fields.");

      return jsonResponse({
        id: "gen-123",
        choices: [
          {
            message: {
              content: '```json\n{"fields":[{"key":"full_name","value":"Synthetic"} ]}\n```',
            },
          },
        ],
        usage: { total_tokens: 31 },
      });
    });
    const config = parseOpenRouterEnv({
      ...enabledEnv,
      AI_PROVIDER_SITE_URL: "https://app.example.test",
      AI_PROVIDER_APP_NAME: "FormPilot AI",
    });
    const provider = createOpenRouterProvider(config, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => new Date("2026-12-19T10:00:00.000Z"),
    });

    const result = await provider.invoke({
      operation: "extract_documents",
      prompt: "Extract the requested fields.",
    });

    expect(result).toMatchObject({
      provider: "openrouter",
      model: "openai/gpt-4o-mini",
      output: { fields: [{ key: "full_name", value: "Synthetic" }] },
      durationMs: 0,
      tokenCount: 31,
      responseId: "gen-123",
    });
    expect(result.responseHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(result)).not.toContain("synthetic-openrouter-key-not-real");
  });

  it("supports an optional owner-reviewed provider allowlist while preserving ZDR/data_collection", async () => {
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        provider: { zdr: boolean; data_collection: string; only?: string[] };
      };
      expect(body.provider).toEqual({
        zdr: true,
        data_collection: "deny",
        only: ["cloudflare", "deepinfra"],
      });
      return jsonResponse({ choices: [{ message: { content: '{"fields":[]}' } }] });
    });
    const config = parseOpenRouterEnv({
      ...enabledEnv,
      AI_PROVIDER_ALLOWED_PROVIDERS: "Cloudflare, deepinfra, cloudflare",
    });
    expect(config.allowedProviders).toEqual(["cloudflare", "deepinfra"]);
    const provider = createOpenRouterProvider(config, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(
      provider.invoke({ operation: "extract_documents", prompt: "x" }),
    ).resolves.toMatchObject({ output: { fields: [] } });

    expect(() =>
      parseOpenRouterEnv({ ...enabledEnv, AI_PROVIDER_ALLOWED_PROVIDERS: "bad provider!" }),
    ).toThrow(/invalid provider slug/i);
  });

  it("sends multimodal image attachments for model-based document OCR/extraction", async () => {
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: unknown }>;
        provider: { zdr: boolean; data_collection: string };
      };
      expect(body.provider).toEqual({ zdr: true, data_collection: "deny" });
      const userContent = body.messages[1]?.content as Array<Record<string, unknown>>;
      expect(Array.isArray(userContent)).toBe(true);
      expect(userContent[0]).toEqual({ type: "text", text: "Extract document fields." });
      expect(userContent[1]).toMatchObject({
        type: "image_url",
        image_url: {
          url: "data:image/png;base64,iVBORw0KGgo=",
          detail: "high",
        },
      });
      return jsonResponse({
        choices: [{ message: { content: '{"fields":[]}' } }],
      });
    });
    const provider = createOpenRouterProvider(parseOpenRouterEnv(enabledEnv), {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(
      provider.invoke({
        operation: "extract_documents",
        prompt: "Extract document fields.",
        images: [
          {
            mimeType: "image/png",
            dataBase64: "iVBORw0KGgo=",
            detail: "high",
          },
        ],
      }),
    ).resolves.toMatchObject({ output: { fields: [] } });

    await expect(
      provider.invoke({
        operation: "extract_documents",
        prompt: "x",
        images: [{ mimeType: "image/png", dataBase64: "not base64!" }],
      }),
    ).rejects.toMatchObject({ code: "invalid_provider_config" });
  });

  it("exposes safe OpenRouter provider status to Owner/Admin only without leaking credentials", async () => {
    const provider = createOpenRouterProvider(parseOpenRouterEnv(enabledEnv));
    const owner = {
      type: "staff" as const,
      userId: "11111111-1111-4111-8111-111111111111",
      tenantId: "22222222-2222-4222-8222-222222222222",
      role: "owner" as const,
    };
    const app = buildApp({
      logger: false,
      sessionResolver: async () => owner,
      aiProvider: provider,
    });

    const response = await app.inject({ method: "GET", url: "/v1/ai/provider" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      provider: "openrouter",
      model: "openai/gpt-4o-mini",
      enabled: true,
      timeoutMs: 5000,
      promptVersion: "v1",
    });
    expect(response.body).not.toContain("synthetic-openrouter-key-not-real");
    await app.close();

    const operatorApp = buildApp({
      logger: false,
      sessionResolver: async () => ({ ...owner, role: "operator" }),
      aiProvider: provider,
    });
    const denied = await operatorApp.inject({ method: "GET", url: "/v1/ai/provider" });
    expect(denied.statusCode).toBe(403);
    await operatorApp.close();
  });

  it("classifies retryable/provider failures and never leaks the credential", async () => {
    const config = parseOpenRouterEnv(enabledEnv);
    const busy = createOpenRouterProvider(config, {
      fetchImpl: (async () => new Response("busy", { status: 429 })) as typeof fetch,
    });
    await expect(
      busy.invoke({ operation: "extract_documents", prompt: "x" }),
    ).rejects.toMatchObject({ code: "provider_failed", retryable: true });

    const rejected = createOpenRouterProvider(config, {
      fetchImpl: (async () => new Response("denied", { status: 401 })) as typeof fetch,
    });
    await expect(
      rejected.invoke({ operation: "extract_documents", prompt: "x" }),
    ).rejects.toMatchObject({ code: "invalid_provider_output", retryable: false });

    const network = createOpenRouterProvider(config, {
      fetchImpl: (async () => {
        throw new Error("socket failed synthetic-openrouter-key-not-real");
      }) as unknown as typeof fetch,
    });
    try {
      await network.invoke({ operation: "extract_documents", prompt: "x" });
      throw new Error("expected failure");
    } catch (error) {
      expect(error).toBeInstanceOf(OpenRouterError);
      expect((error as Error).message).not.toContain("synthetic-openrouter-key-not-real");
    }
  });
});
