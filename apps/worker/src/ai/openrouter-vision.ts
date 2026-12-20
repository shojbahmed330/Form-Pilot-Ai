import { createHash } from "node:crypto";
import { AI_SYSTEM_SAFETY_INSTRUCTIONS } from "@formpilot/shared/ai";
import { AiWorkerError } from "./errors.js";

export type OpenRouterVisionConfig = {
  enabled: boolean;
  provider: "openrouter";
  model: string;
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
  maxResponseBytes: number;
  promptVersion: string;
  siteUrl?: string;
  appName?: string;
  /** Optional owner-reviewed provider slug allowlist (sent as provider.only). */
  allowedProviders?: string[];
};

export type OpenRouterVisionImage = {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  dataBase64: string;
  detail?: "auto" | "low" | "high";
};

export type OpenRouterVisionInvocation = {
  operation: "extract_documents" | "map_fields";
  prompt: string;
  images?: readonly OpenRouterVisionImage[];
  signal?: AbortSignal;
};

export type OpenRouterVisionResult = {
  provider: "openrouter";
  model: string;
  output: unknown;
  durationMs: number;
  tokenCount?: number;
  responseHash: string;
};

export type OpenRouterVisionProvider = {
  readonly config: OpenRouterVisionConfig;
  invoke(invocation: OpenRouterVisionInvocation): Promise<OpenRouterVisionResult>;
};

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash-1214";
const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_MAX_RESPONSE_BYTES = 1_048_576;
const MAX_IMAGES = 10;
const MAX_IMAGE_BASE64_CHARS = 15_000_000;

function readBoolean(value: string | undefined): boolean {
  return (value ?? "").trim().toLowerCase() === "true";
}

function readInteger(
  value: string | undefined,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = value?.trim();
  if (raw === undefined || raw.length === 0) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new AiWorkerError("invalid_provider_config", `${name} is invalid.`, {
      retryable: false,
    });
  }
  return parsed;
}

function validateBaseUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new AiWorkerError("invalid_provider_config", "AI provider base URL is invalid.", {
      retryable: false,
    });
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new AiWorkerError(
      "invalid_provider_config",
      "AI provider base URL must use HTTPS except localhost development.",
      { retryable: false },
    );
  }
  if (
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    throw new AiWorkerError("invalid_provider_config", "AI provider base URL is invalid.", {
      retryable: false,
    });
  }
  return parsed.toString().replace(/\/+$/, "");
}

function validateOptionalUrl(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  return validateBaseUrl(value.trim());
}

function validateText(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > maxLength || /[\r\n]/.test(trimmed)) {
    throw new AiWorkerError("invalid_provider_config", "AI provider text config is invalid.", {
      retryable: false,
    });
  }
  return trimmed;
}

function validateApiKey(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > 4096 || /\s/.test(trimmed)) {
    throw new AiWorkerError("invalid_provider_config", "AI provider credential is invalid.", {
      retryable: false,
    });
  }
  for (const character of trimmed) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) {
      throw new AiWorkerError("invalid_provider_config", "AI provider credential is invalid.", {
        retryable: false,
      });
    }
  }
  return trimmed;
}

const PROVIDER_SLUG_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,99}$/;

function parseAllowedProviders(value: string | undefined): string[] | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const items = value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);
  if (items.length === 0 || items.length > 20) {
    throw new AiWorkerError(
      "invalid_provider_config",
      "AI_PROVIDER_ALLOWED_PROVIDERS must contain 1-20 provider slugs.",
      { retryable: false },
    );
  }
  const unique: string[] = [];
  for (const item of items) {
    if (!PROVIDER_SLUG_PATTERN.test(item)) {
      throw new AiWorkerError(
        "invalid_provider_config",
        "AI_PROVIDER_ALLOWED_PROVIDERS contains an invalid provider slug.",
        { retryable: false },
      );
    }
    if (!unique.includes(item)) unique.push(item);
  }
  return unique;
}

export function parseOpenRouterVisionEnv(
  env: Record<string, string | undefined>,
): OpenRouterVisionConfig {
  const modelRaw = env.AI_PROVIDER_MODEL?.trim() || DEFAULT_MODEL;
  if (modelRaw.length > 200 || /[\r\n]/.test(modelRaw)) {
    throw new AiWorkerError("invalid_provider_config", "AI provider model is invalid.", {
      retryable: false,
    });
  }
  const config: OpenRouterVisionConfig = {
    enabled: readBoolean(env.AI_PROVIDER_ENABLED),
    provider: "openrouter",
    model: modelRaw,
    baseUrl: validateBaseUrl(env.AI_PROVIDER_BASE_URL?.trim() || DEFAULT_BASE_URL),
    timeoutMs: readInteger(
      env.AI_PROVIDER_TIMEOUT_MS,
      "AI_PROVIDER_TIMEOUT_MS",
      DEFAULT_TIMEOUT_MS,
      1_000,
      120_000,
    ),
    maxResponseBytes: readInteger(
      env.AI_PROVIDER_MAX_RESPONSE_BYTES,
      "AI_PROVIDER_MAX_RESPONSE_BYTES",
      DEFAULT_MAX_RESPONSE_BYTES,
      1_024,
      5_242_880,
    ),
    promptVersion: validateText(env.AI_PROVIDER_PROMPT_VERSION, 120) ?? "v1",
  };
  const apiKey = validateApiKey(env.AI_PROVIDER_API_KEY ?? env.OPENROUTER_API_KEY);
  if (apiKey !== undefined) config.apiKey = apiKey;
  const siteUrl = validateOptionalUrl(env.AI_PROVIDER_SITE_URL);
  if (siteUrl !== undefined) config.siteUrl = siteUrl;
  const appName = validateText(env.AI_PROVIDER_APP_NAME, 120);
  if (appName !== undefined) config.appName = appName;
  const allowedProviders = parseAllowedProviders(env.AI_PROVIDER_ALLOWED_PROVIDERS);
  if (allowedProviders !== undefined) config.allowedProviders = allowedProviders;
  return config;
}

function validateImages(input: unknown): OpenRouterVisionImage[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_IMAGES) {
    throw new AiWorkerError("invalid_provider_config", "AI provider images are invalid.", {
      retryable: false,
    });
  }
  return input.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new AiWorkerError("invalid_provider_config", "AI provider images are invalid.", {
        retryable: false,
      });
    }
    const record = item as Record<string, unknown>;
    if (
      (record.mimeType !== "image/jpeg" &&
        record.mimeType !== "image/png" &&
        record.mimeType !== "image/webp") ||
      typeof record.dataBase64 !== "string" ||
      record.dataBase64.length === 0 ||
      record.dataBase64.length > MAX_IMAGE_BASE64_CHARS ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(record.dataBase64) ||
      (record.detail !== undefined &&
        record.detail !== "auto" &&
        record.detail !== "low" &&
        record.detail !== "high")
    ) {
      throw new AiWorkerError("invalid_provider_config", "AI provider images are invalid.", {
        retryable: false,
      });
    }
    const detail =
      record.detail === "auto" || record.detail === "low" || record.detail === "high"
        ? record.detail
        : undefined;
    return {
      mimeType: record.mimeType,
      dataBase64: record.dataBase64,
      ...(detail === undefined ? {} : { detail }),
    };
  });
}

function parseProviderOutput(content: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new AiWorkerError("invalid_provider_output", "AI provider output was not valid JSON.", {
      retryable: false,
    });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new AiWorkerError("invalid_provider_output", "AI provider output was not an object.", {
      retryable: false,
    });
  }
  return parsed;
}

/**
 * Dedicated worker-side OpenRouter multimodal adapter. Every request enforces
 * zero-data-retention routing and denies provider data collection; no prompt
 * or completion content is logged or persisted by this module.
 */
export function createOpenRouterVisionProvider(
  config: OpenRouterVisionConfig,
  options: { fetchImpl?: typeof fetch; now?: () => Date } = {},
): OpenRouterVisionProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const endpoint = `${validateBaseUrl(config.baseUrl)}/chat/completions`;

  return {
    config,
    async invoke(invocation: OpenRouterVisionInvocation): Promise<OpenRouterVisionResult> {
      if (!config.enabled || config.apiKey === undefined) {
        throw new AiWorkerError("provider_disabled", "AI provider is disabled.", {
          retryable: false,
        });
      }
      if (invocation.operation !== "extract_documents" && invocation.operation !== "map_fields") {
        throw new AiWorkerError("invalid_provider_config", "AI operation is invalid.", {
          retryable: false,
        });
      }
      const images = validateImages(invocation.images);
      const startedAt = now().getTime();
      const userContent =
        images.length === 0
          ? invocation.prompt
          : [
              { type: "text", text: invocation.prompt },
              ...images.map((image) => ({
                type: "image_url",
                image_url: {
                  url: `data:${image.mimeType};base64,${image.dataBase64}`,
                  ...(image.detail === undefined ? {} : { detail: image.detail }),
                },
              })),
            ];
      const headers: Record<string, string> = {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
        accept: "application/json",
      };
      if (config.siteUrl !== undefined) headers["http-referer"] = config.siteUrl;
      if (config.appName !== undefined) headers["x-title"] = config.appName;

      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: config.model,
            messages: [
              { role: "system", content: AI_SYSTEM_SAFETY_INSTRUCTIONS },
              { role: "user", content: userContent },
            ],
            response_format: { type: "json_object" },
            // Mandatory privacy routing: ZDR-only endpoints, no data collection.
            provider: {
              zdr: true,
              data_collection: "deny",
              ...(config.allowedProviders === undefined ? {} : { only: config.allowedProviders }),
            },
          }),
          signal: invocation.signal ?? AbortSignal.timeout(config.timeoutMs),
        });
      } catch {
        if (invocation.signal?.aborted) {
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
      if (bodyText.length > config.maxResponseBytes) {
        throw new AiWorkerError(
          "invalid_provider_output",
          "AI provider response exceeded limits.",
          {
            retryable: false,
          },
        );
      }

      let body: unknown;
      try {
        body = JSON.parse(bodyText);
      } catch {
        throw new AiWorkerError("invalid_provider_output", "AI provider response was not JSON.", {
          retryable: false,
        });
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        throw new AiWorkerError("invalid_provider_output", "AI provider response was invalid.", {
          retryable: false,
        });
      }
      const record = body as Record<string, unknown>;
      const choices = record.choices;
      if (!Array.isArray(choices) || choices.length === 0) {
        throw new AiWorkerError("invalid_provider_output", "AI provider returned no choices.", {
          retryable: false,
        });
      }
      const first = choices[0];
      if (typeof first !== "object" || first === null || Array.isArray(first)) {
        throw new AiWorkerError("invalid_provider_output", "AI provider response was invalid.", {
          retryable: false,
        });
      }
      const message = (first as Record<string, unknown>).message;
      if (
        typeof message !== "object" ||
        message === null ||
        Array.isArray(message) ||
        typeof (message as Record<string, unknown>).content !== "string"
      ) {
        throw new AiWorkerError("invalid_provider_output", "AI provider returned no content.", {
          retryable: false,
        });
      }
      const content = (message as Record<string, unknown>).content as string;
      if (content.length === 0 || content.length > config.maxResponseBytes) {
        throw new AiWorkerError("invalid_provider_output", "AI provider content was invalid.", {
          retryable: false,
        });
      }
      const output = parseProviderOutput(content);
      const durationMs = Math.max(0, now().getTime() - startedAt);
      const usage = record.usage;
      const tokenCount =
        typeof usage === "object" &&
        usage !== null &&
        !Array.isArray(usage) &&
        typeof (usage as Record<string, unknown>).total_tokens === "number" &&
        Number.isInteger((usage as Record<string, unknown>).total_tokens) &&
        ((usage as Record<string, unknown>).total_tokens as number) >= 0
          ? ((usage as Record<string, unknown>).total_tokens as number)
          : undefined;
      return {
        provider: "openrouter",
        model: config.model,
        output,
        durationMs,
        ...(tokenCount === undefined ? {} : { tokenCount }),
        responseHash: createHash("sha256").update(content).digest("hex"),
      };
    },
  };
}
