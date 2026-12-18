import {
  AI_SYSTEM_SAFETY_INSTRUCTIONS,
  validateAiProviderConfig,
  type AiProviderConfig,
} from "@formpilot/shared/ai";
import { AiWorkerError } from "./errors.js";
import type { AiProviderAdapter, AiProviderRequest } from "./provider.js";

const DEFAULT_PATH = "/chat/completions";
const DEFAULT_MAX_RESPONSE_BYTES = 1_048_576;
const FORBIDDEN_HEADER_NAMES = new Set([
  "authorization",
  "apikey",
  "api-key",
  "cookie",
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "proxy-authorization",
]);

export type OpenAiCompatibleProviderOptions = {
  /**
   * Provider-neutral config. `provider` is an operator-chosen label (for
   * example `openai`, `openrouter`, `deepseek`, `local-vllm`); `model` is any
   * model identifier supported by the configured endpoint.
   */
  config: AiProviderConfig;
  baseUrl: string;
  apiKey?: string;
  path?: string;
  jsonMode?: boolean;
  extraHeaders?: Record<string, string>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  maxResponseBytes?: number;
};

/**
 * Generic OpenAI-compatible Chat Completions adapter. This keeps FormPilot
 * provider/model-agnostic: any endpoint exposing the Chat Completions shape can
 * be configured later without code changes. Real providers stay disabled by
 * default because `config.enabled` must be true and configuration/secrets are
 * injected by the trusted server runtime, never from browser or worker env.
 */
export function createOpenAiCompatibleProviderAdapter(
  options: OpenAiCompatibleProviderOptions,
): AiProviderAdapter {
  const config = validateAiProviderConfig(options.config);
  const endpoint = buildEndpoint(options.baseUrl, options.path ?? DEFAULT_PATH);
  const apiKey = normalizeApiKey(options.apiKey);
  const headers = buildHeaders(options.extraHeaders, apiKey);
  const jsonMode = options.jsonMode ?? true;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;

  if (!Number.isInteger(maxResponseBytes) || maxResponseBytes < 1 || maxResponseBytes > 5_242_880) {
    throw new AiWorkerError("invalid_provider_config", "AI provider response limit is invalid.", {
      retryable: false,
    });
  }

  return {
    config,
    async invoke(request: AiProviderRequest) {
      const startedAt = now().getTime();

      if (request.signal.aborted) {
        throw new AiWorkerError("provider_timeout", "AI provider request timed out.", {
          retryable: true,
        });
      }

      let response: Response;

      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: config.model,
            messages: [
              { role: "system", content: AI_SYSTEM_SAFETY_INSTRUCTIONS },
              { role: "user", content: request.prompt },
            ],
            ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
          }),
          signal: request.signal,
        });
      } catch {
        if (request.signal.aborted) {
          throw new AiWorkerError("provider_timeout", "AI provider request timed out.", {
            retryable: true,
          });
        }

        throw new AiWorkerError("provider_failed", "AI provider request failed.", {
          retryable: true,
        });
      }

      if (!response.ok) {
        if (
          response.status === 408 ||
          response.status === 425 ||
          response.status === 429 ||
          response.status >= 500
        ) {
          throw new AiWorkerError("provider_failed", "AI provider request failed.", {
            retryable: true,
          });
        }

        throw new AiWorkerError("invalid_provider_output", "AI provider rejected the request.", {
          retryable: false,
        });
      }

      let bodyText: string;

      try {
        bodyText = await response.text();
      } catch {
        throw new AiWorkerError("provider_failed", "AI provider response could not be read.", {
          retryable: true,
        });
      }

      if (bodyText.length > maxResponseBytes) {
        throw new AiWorkerError(
          "invalid_provider_output",
          "AI provider response exceeded limits.",
          {
            retryable: false,
          },
        );
      }

      const parsed = extractJsonOutput(bodyText);
      const durationMs = Math.max(0, now().getTime() - startedAt);

      return {
        provider: config.provider,
        model: config.model,
        output: parsed.output,
        durationMs,
        ...(parsed.tokenCount === undefined ? {} : { tokenCount: parsed.tokenCount }),
      };
    },
  };
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) {
      return true;
    }
  }
  return false;
}

function normalizeApiKey(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  if (trimmed.length > 4096 || /\s/.test(trimmed) || hasControlCharacter(trimmed)) {
    throw new AiWorkerError("invalid_provider_config", "AI provider credential is invalid.", {
      retryable: false,
    });
  }

  return trimmed;
}

function buildEndpoint(baseUrl: string, path: string): string {
  let parsed: URL;

  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new AiWorkerError("invalid_provider_config", "AI provider base URL is invalid.", {
      retryable: false,
    });
  }

  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";

  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new AiWorkerError(
      "invalid_provider_config",
      "AI provider base URL must use HTTPS, except localhost development.",
      { retryable: false },
    );
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new AiWorkerError(
      "invalid_provider_config",
      "AI provider base URL must not contain credentials.",
      { retryable: false },
    );
  }

  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new AiWorkerError(
      "invalid_provider_config",
      "AI provider base URL must not contain query or fragment components.",
      { retryable: false },
    );
  }

  if (
    !path.startsWith("/") ||
    path.includes("//") ||
    path.includes("..") ||
    path.includes("?") ||
    path.includes("#") ||
    path.length > 200
  ) {
    throw new AiWorkerError("invalid_provider_config", "AI provider endpoint path is invalid.", {
      retryable: false,
    });
  }

  const basePath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = `${basePath}${path}`;
  return parsed.toString();
}

function buildHeaders(
  extraHeaders: Record<string, string> | undefined,
  apiKey: string | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };

  if (extraHeaders !== undefined) {
    for (const [name, value] of Object.entries(extraHeaders)) {
      const normalized = name.toLowerCase();

      if (
        normalized.length === 0 ||
        normalized.length > 100 ||
        !/^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(normalized) ||
        FORBIDDEN_HEADER_NAMES.has(normalized) ||
        typeof value !== "string" ||
        value.length > 1024 ||
        value.includes("\r") ||
        value.includes("\n") ||
        value.includes("\u0000")
      ) {
        throw new AiWorkerError("invalid_provider_config", "AI provider headers are invalid.", {
          retryable: false,
        });
      }

      headers[normalized] = value;
    }
  }

  if (apiKey !== undefined) {
    headers.authorization = `Bearer ${apiKey}`;
  }

  return headers;
}

function extractTokenCount(record: Record<string, unknown>): number | undefined {
  const usage = record.usage;

  if (typeof usage !== "object" || usage === null || Array.isArray(usage)) {
    return undefined;
  }

  const total = (usage as Record<string, unknown>).total_tokens;

  return typeof total === "number" && Number.isInteger(total) && total >= 0 ? total : undefined;
}

function extractJsonOutput(bodyText: string): { output: unknown; tokenCount?: number } {
  if (bodyText.length === 0) {
    throw new AiWorkerError("invalid_provider_output", "AI provider response was empty.", {
      retryable: false,
    });
  }

  let body: unknown;

  try {
    body = JSON.parse(bodyText);
  } catch {
    throw new AiWorkerError("invalid_provider_output", "AI provider response was not valid JSON.", {
      retryable: false,
    });
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AiWorkerError("invalid_provider_output", "AI provider response shape is invalid.", {
      retryable: false,
    });
  }

  const record = body as Record<string, unknown>;

  if ("choices" in record) {
    const choices = record.choices;

    if (!Array.isArray(choices) || choices.length === 0) {
      throw new AiWorkerError("invalid_provider_output", "AI provider response shape is invalid.", {
        retryable: false,
      });
    }

    const first = choices[0] as Record<string, unknown> | null;
    const message =
      first !== null && typeof first === "object"
        ? (first.message as Record<string, unknown> | undefined)
        : undefined;
    const content = message?.content;

    let text: string | undefined;

    if (typeof content === "string") {
      text = content;
    } else if (Array.isArray(content)) {
      const parts: string[] = [];

      for (const part of content) {
        if (
          typeof part === "object" &&
          part !== null &&
          "text" in part &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          parts.push((part as { text: string }).text);
        }
      }

      if (parts.length > 0) {
        text = parts.join("");
      }
    } else if (typeof content === "object" && content !== null && !Array.isArray(content)) {
      const tokenCount = extractTokenCount(record);
      return tokenCount === undefined ? { output: content } : { output: content, tokenCount };
    }

    if (text === undefined || text.trim().length === 0) {
      throw new AiWorkerError("invalid_provider_output", "AI provider response had no content.", {
        retryable: false,
      });
    }

    const tokenCount = extractTokenCount(record);
    const output = parseJsonContent(text);
    return tokenCount === undefined ? { output } : { output, tokenCount };
  }

  if ("output" in record) {
    const tokenCount = extractTokenCount(record);
    return tokenCount === undefined
      ? { output: record.output }
      : { output: record.output, tokenCount };
  }

  throw new AiWorkerError("invalid_provider_output", "AI provider response shape is invalid.", {
    retryable: false,
  });
}

function parseJsonContent(value: string): unknown {
  let text = value.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);

  if (fenced !== null && typeof fenced[1] === "string") {
    text = fenced[1].trim();
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AiWorkerError("invalid_provider_output", "AI provider output was not valid JSON.", {
      retryable: false,
    });
  }
}
