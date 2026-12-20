import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { AiWorkerError } from "./errors.js";
import { createOpenRouterVisionProvider, parseOpenRouterVisionEnv } from "./openrouter-vision.js";

function completionResponse(content: string, totalTokens = 42): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { role: "assistant", content } }],
      usage: { total_tokens: totalTokens },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("worker OpenRouter vision provider (ZDR-only)", () => {
  it("enforces ZDR routing and deny data collection on every multimodal request", async () => {
    const fetchMock = vi.fn(async () => completionResponse(JSON.stringify({ fields: [] }), 33));
    const config = parseOpenRouterVisionEnv({
      AI_PROVIDER_ENABLED: "true",
      AI_PROVIDER_MODEL: "deepseek/deepseek-v4.1-flash-1214",
      AI_PROVIDER_API_KEY: "synthetic-openrouter-key",
      AI_PROVIDER_SITE_URL: "https://formpilot.example",
      AI_PROVIDER_APP_NAME: "FormPilot",
    });
    const provider = createOpenRouterVisionProvider(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => new Date("2026-12-20T10:00:00.000Z"),
    });

    const result = await provider.invoke({
      operation: "extract_documents",
      prompt: "Read the document.",
      images: [{ mimeType: "image/png", dataBase64: "aGVsbG8=", detail: "high" }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer synthetic-openrouter-key");
    expect(headers["http-referer"]).toBe("https://formpilot.example");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.provider).toEqual({ zdr: true, data_collection: "deny" });
    expect(body.model).toBe("deepseek/deepseek-v4.1-flash-1214");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(JSON.stringify(body.messages)).toContain("data:image/png;base64,aGVsbG8=");
    expect(result).toMatchObject({
      provider: "openrouter",
      model: "deepseek/deepseek-v4.1-flash-1214",
    });
    expect(result.output).toEqual({ fields: [] });
    expect(result.tokenCount).toBe(33);
    expect(result.responseHash).toBe(
      createHash("sha256")
        .update(JSON.stringify({ fields: [] }))
        .digest("hex"),
    );
  });

  it("fails closed when disabled, missing credentials, or provider output is invalid", async () => {
    const disabled = createOpenRouterVisionProvider(parseOpenRouterVisionEnv({}));
    await expect(
      disabled.invoke({ operation: "extract_documents", prompt: "x" }),
    ).rejects.toMatchObject({ code: "provider_disabled", retryable: false });

    const config = parseOpenRouterVisionEnv({
      AI_PROVIDER_ENABLED: "true",
      AI_PROVIDER_API_KEY: "synthetic-openrouter-key",
    });
    const invalidJson = createOpenRouterVisionProvider(config, {
      fetchImpl: (async () => completionResponse("not-json", 1)) as unknown as typeof fetch,
    });
    await expect(
      invalidJson.invoke({ operation: "map_fields", prompt: "x" }),
    ).rejects.toMatchObject({ code: "invalid_provider_output" });

    const serverError = createOpenRouterVisionProvider(config, {
      fetchImpl: (async () => new Response("", { status: 503 })) as unknown as typeof fetch,
    });
    await serverError.invoke({ operation: "map_fields", prompt: "x" }).then(
      () => {
        throw new Error("expected provider failure");
      },
      (error: unknown) => {
        expect(error).toBeInstanceOf(AiWorkerError);
        expect((error as AiWorkerError).code).toBe("provider_failed");
        expect((error as AiWorkerError).retryable).toBe(true);
      },
    );
  });

  it("supports optional reviewed provider allowlisting with mandatory ZDR/no-collection", async () => {
    const fetchMock = vi.fn(async () => completionResponse(JSON.stringify({ fields: [] })));
    const config = parseOpenRouterVisionEnv({
      AI_PROVIDER_ENABLED: "true",
      AI_PROVIDER_API_KEY: "synthetic-openrouter-key",
      AI_PROVIDER_ALLOWED_PROVIDERS: "cloudflare,deepinfra",
    });
    expect(config.allowedProviders).toEqual(["cloudflare", "deepinfra"]);
    const provider = createOpenRouterVisionProvider(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await provider.invoke({ operation: "extract_documents", prompt: "x" });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { provider: Record<string, unknown> };
    expect(body.provider).toEqual({
      zdr: true,
      data_collection: "deny",
      only: ["cloudflare", "deepinfra"],
    });
  });

  it("rejects non-local HTTP endpoints", () => {
    expect(() =>
      parseOpenRouterVisionEnv({ AI_PROVIDER_BASE_URL: "http://openrouter.ai/api/v1" }),
    ).toThrow(/HTTPS/);
  });
});
