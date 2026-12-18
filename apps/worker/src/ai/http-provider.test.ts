import { describe, expect, it, vi } from "vitest";
import { validateAiProviderConfig } from "@formpilot/shared/ai";
import { AiWorkerError } from "./errors.js";
import { createOpenAiCompatibleProviderAdapter } from "./http-provider.js";

const baseConfig = validateAiProviderConfig({
  provider: "any-provider",
  model: "any/model-v1",
  promptVersion: "p1",
  enabled: true,
  timeoutMs: 5_000,
  maxCostCents: 25,
  maxLatencyMs: 10_000,
  region: "eu-west-1",
  retentionDays: 0,
});

function aiRequest(signal = new AbortController().signal) {
  return {
    operation: "extract_documents" as const,
    prompt: "Extract fields from the attached document.",
    timeoutMs: 5_000,
    signal,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("OpenAI-compatible global AI provider adapter", () => {
  it("calls any configured provider/model endpoint with server-side config and parses JSON content", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        model: "any/model-v1-2026",
        choices: [
          {
            message: {
              content: '{"fields":[{"key":"full_name","value":"Synthetic Name"}]}',
            },
          },
        ],
        usage: { total_tokens: 42 },
      }),
    );
    const adapter = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "https://ai.example.test/v1/",
      apiKey: "synthetic-test-key",
      extraHeaders: { "X-Provider-Title": "FormPilot" },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => new Date("2026-12-18T10:00:00.000Z"),
    });

    const response = await adapter.invoke(aiRequest());

    expect(response).toEqual({
      provider: "any-provider",
      model: "any/model-v1",
      output: { fields: [{ key: "full_name", value: "Synthetic Name" }] },
      durationMs: 0,
      tokenCount: 42,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ai.example.test/v1/chat/completions");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer synthetic-test-key");
    expect(headers["x-provider-title"]).toBe("FormPilot");
    const body = JSON.parse(String(init.body)) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      response_format: { type: string };
    };
    expect(body.model).toBe("any/model-v1");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0]?.content).toContain("untrusted data");
    expect(body.messages[1]?.content).toBe(aiRequest().prompt);
  });

  it("accepts fenced JSON content and content-part arrays without vendor lock-in", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: [
                { type: "text", text: "```json\n" },
                { type: "text", text: '{"mappings":[]}\n```' },
              ],
            },
          },
        ],
      }),
    );
    const adapter = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "http://localhost:11434/v1",
      jsonMode: false,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const response = await adapter.invoke(aiRequest());

    expect(response.output).toEqual({ mappings: [] });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("response_format");
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("classifies retryable HTTP failures separately from non-retryable provider rejection", async () => {
    const retryable = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "https://ai.example.test/v1",
      fetchImpl: (async () => new Response("busy", { status: 429 })) as typeof fetch,
    });
    await expect(retryable.invoke(aiRequest())).rejects.toMatchObject({
      code: "provider_failed",
      retryable: true,
    });

    const rejected = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "https://ai.example.test/v1",
      fetchImpl: (async () => new Response("denied", { status: 401 })) as typeof fetch,
    });
    await expect(rejected.invoke(aiRequest())).rejects.toMatchObject({
      code: "invalid_provider_output",
      retryable: false,
    });

    const serverFailure = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "https://ai.example.test/v1",
      fetchImpl: (async () => new Response("oops", { status: 503 })) as typeof fetch,
    });
    await expect(serverFailure.invoke(aiRequest())).rejects.toMatchObject({
      code: "provider_failed",
      retryable: true,
    });
  });

  it("rejects malformed content, oversized responses, and aborted requests safely", async () => {
    const malformed = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "https://ai.example.test/v1",
      fetchImpl: (async () =>
        jsonResponse({
          choices: [{ message: { content: "not json" } }],
        })) as typeof fetch,
    });
    await expect(malformed.invoke(aiRequest())).rejects.toMatchObject({
      code: "invalid_provider_output",
      retryable: false,
    });

    const oversized = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "https://ai.example.test/v1",
      maxResponseBytes: 10,
      fetchImpl: (async () =>
        jsonResponse({ choices: [{ message: { content: '{"a":1}' } }] })) as typeof fetch,
    });
    await expect(oversized.invoke(aiRequest())).rejects.toMatchObject({
      code: "invalid_provider_output",
    });

    const controller = new AbortController();
    controller.abort();
    const noFetch = vi.fn();
    const aborted = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "https://ai.example.test/v1",
      fetchImpl: noFetch as unknown as typeof fetch,
    });
    await expect(aborted.invoke(aiRequest(controller.signal))).rejects.toMatchObject({
      code: "provider_timeout",
      retryable: true,
    });
    expect(noFetch).not.toHaveBeenCalled();

    const networkFailure = createOpenAiCompatibleProviderAdapter({
      config: baseConfig,
      baseUrl: "https://ai.example.test/v1",
      fetchImpl: (async () => {
        throw new Error("socket closed with synthetic-test-key");
      }) as unknown as typeof fetch,
    });
    try {
      await networkFailure.invoke(aiRequest());
      throw new Error("Expected provider failure.");
    } catch (error) {
      expect(error).toBeInstanceOf(AiWorkerError);
      expect((error as Error).message).not.toContain("synthetic-test-key");
    }
  });

  it("validates configured URLs, headers, and credentials without leaking secrets", () => {
    expect(() =>
      createOpenAiCompatibleProviderAdapter({
        config: baseConfig,
        baseUrl: "http://ai.example.test/v1",
      }),
    ).toThrow(/HTTPS/i);

    expect(() =>
      createOpenAiCompatibleProviderAdapter({
        config: baseConfig,
        baseUrl: "https://user:pass@ai.example.test/v1",
      }),
    ).toThrow(/credentials/i);

    expect(() =>
      createOpenAiCompatibleProviderAdapter({
        config: baseConfig,
        baseUrl: "https://ai.example.test/v1",
        extraHeaders: { Authorization: "forged" },
      }),
    ).toThrow(/headers/i);

    expect(() =>
      createOpenAiCompatibleProviderAdapter({
        config: baseConfig,
        baseUrl: "https://ai.example.test/v1",
        apiKey: "bad key",
      }),
    ).toThrow(/credential/i);
  });
});
