import { createHash } from "node:crypto";
import { AI_SYSTEM_SAFETY_INSTRUCTIONS, type AiOperation } from "@formpilot/shared/ai";

export type OpenRouterProviderConfig = {
  enabled: boolean;
  provider: "openrouter";
  model: string;
  baseUrl: string;
  apiKey: string | undefined;
  timeoutMs: number;
  maxResponseBytes: number;
  promptVersion: string;
  siteUrl?: string;
  appName?: string;
  /** Optional owner-reviewed provider slug allowlist (sent as provider.only). */
  allowedProviders?: string[];
};

export type OpenRouterImageAttachment = {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  dataBase64: string;
  detail?: "auto" | "low" | "high";
};

export type OpenRouterInvocation = {
  operation: AiOperation;
  prompt: string;
  signal?: AbortSignal;
  images?: readonly OpenRouterImageAttachment[];
};

const MAX_IMAGES = 10;
const MAX_IMAGE_BASE64_CHARS = 15_000_000;

function validateImages(input: unknown): OpenRouterImageAttachment[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_IMAGES) {
    throw new OpenRouterError(
      "invalid_provider_config",
      "AI provider image attachments are invalid.",
    );
  }

  return input.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new OpenRouterError(
        "invalid_provider_config",
        "AI provider image attachments are invalid.",
      );
    }

    const record = item as Record<string, unknown>;
    const mimeType = record.mimeType;
    const dataBase64 = record.dataBase64;
    const detail = record.detail;

    if (
      (mimeType !== "image/jpeg" && mimeType !== "image/png" && mimeType !== "image/webp") ||
      typeof dataBase64 !== "string" ||
      dataBase64.length === 0 ||
      dataBase64.length > MAX_IMAGE_BASE64_CHARS ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)
    ) {
      throw new OpenRouterError(
        "invalid_provider_config",
        "AI provider image attachments are invalid.",
      );
    }

    if (detail !== undefined && detail !== "auto" && detail !== "low" && detail !== "high") {
      throw new OpenRouterError(
        "invalid_provider_config",
        "AI provider image attachments are invalid.",
      );
    }

    return {
      mimeType,
      dataBase64,
      ...(detail === undefined ? {} : { detail }),
    };
  });
}

export type OpenRouterResult = {
  provider: "openrouter";
  model: string;
  output: unknown;
  durationMs: number;
  tokenCount?: number;
  responseId?: string;
  responseHash: string;
};

export type OpenRouterProvider = {
  readonly config: OpenRouterProviderConfig;
  invoke(invocation: OpenRouterInvocation): Promise<OpenRouterResult>;
};

export class OpenRouterError extends Error {
  readonly code:
    | "provider_disabled"
    | "invalid_provider_config"
    | "provider_timeout"
    | "provider_failed"
    | "invalid_provider_output";
  readonly retryable: boolean;

  constructor(
    code: OpenRouterError["code"],
    message: string,
    options: { retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "OpenRouterError";
    this.code = code;
    this.retryable = options.retryable ?? false;
  }
}

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_MODEL = "openrouter/auto";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RESPONSE_BYTES = 1_048_576;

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

  if (raw === undefined || raw.length === 0) {
    return fallback;
  }

  const parsed = Number(raw);

  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new OpenRouterError(
      "invalid_provider_config",
      `${name} must be an integer between ${min} and ${max}.`,
    );
  }

  return parsed;
}

function validateBaseUrl(value: string): string {
  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    throw new OpenRouterError("invalid_provider_config", "AI provider base URL is invalid.");
  }

  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";

  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new OpenRouterError(
      "invalid_provider_config",
      "AI provider base URL must use HTTPS, except localhost development.",
    );
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new OpenRouterError(
      "invalid_provider_config",
      "AI provider base URL must not contain credentials.",
    );
  }

  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new OpenRouterError(
      "invalid_provider_config",
      "AI provider base URL must not contain query or fragment components.",
    );
  }

  return parsed.toString().replace(/\/+$/, "");
}

function validateOptionalUrl(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }

  return validateBaseUrl(value.trim());
}

function validateText(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }

  const trimmed = value.trim();

  if (trimmed.length > maxLength || /[\r\n]/.test(trimmed)) {
    throw new OpenRouterError("invalid_provider_config", "AI provider configuration is invalid.");
  }

  return trimmed;
}

const PROVIDER_SLUG_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,99}$/;

function parseAllowedProviders(value: string | undefined): string[] | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const rawItems = value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);
  if (rawItems.length === 0 || rawItems.length > 20) {
    throw new OpenRouterError(
      "invalid_provider_config",
      "AI_PROVIDER_ALLOWED_PROVIDERS must contain 1-20 provider slugs.",
    );
  }
  const unique: string[] = [];
  for (const item of rawItems) {
    if (!PROVIDER_SLUG_PATTERN.test(item)) {
      throw new OpenRouterError(
        "invalid_provider_config",
        "AI_PROVIDER_ALLOWED_PROVIDERS contains an invalid provider slug.",
      );
    }
    if (!unique.includes(item)) unique.push(item);
  }
  return unique;
}

function validateApiKey(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }

  const trimmed = value.trim();

  if (trimmed.length > 4096 || /\s/.test(trimmed)) {
    throw new OpenRouterError("invalid_provider_config", "AI provider credential is invalid.");
  }

  for (const character of trimmed) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) {
      throw new OpenRouterError("invalid_provider_config", "AI provider credential is invalid.");
    }
  }

  return trimmed;
}

export function parseOpenRouterEnv(
  env: Record<string, string | undefined>,
): OpenRouterProviderConfig {
  const enabled = readBoolean(env.AI_PROVIDER_ENABLED);
  const modelRaw = env.AI_PROVIDER_MODEL?.trim() || DEFAULT_MODEL;
  const baseUrl = validateBaseUrl(env.AI_PROVIDER_BASE_URL?.trim() || DEFAULT_BASE_URL);
  const apiKey = validateApiKey(env.AI_PROVIDER_API_KEY ?? env.OPENROUTER_API_KEY);
  const timeoutMs = readInteger(
    env.AI_PROVIDER_TIMEOUT_MS,
    "AI_PROVIDER_TIMEOUT_MS",
    DEFAULT_TIMEOUT_MS,
    1_000,
    120_000,
  );
  const maxResponseBytes = readInteger(
    env.AI_PROVIDER_MAX_RESPONSE_BYTES,
    "AI_PROVIDER_MAX_RESPONSE_BYTES",
    DEFAULT_MAX_RESPONSE_BYTES,
    1_024,
    5_242_880,
  );
  const promptVersion = validateText(env.AI_PROVIDER_PROMPT_VERSION, 120) ?? "v1";
  const siteUrl = validateOptionalUrl(env.AI_PROVIDER_SITE_URL);
  const appName = validateText(env.AI_PROVIDER_APP_NAME, 120);
  const allowedProviders = parseAllowedProviders(env.AI_PROVIDER_ALLOWED_PROVIDERS);

  if (modelRaw.length > 200 || /[\r\n]/.test(modelRaw)) {
    throw new OpenRouterError("invalid_provider_config", "AI provider model is invalid.");
  }

  if (enabled && apiKey === undefined) {
    throw new OpenRouterError(
      "invalid_provider_config",
      "AI_PROVIDER_API_KEY or OPENROUTER_API_KEY is required when AI_PROVIDER_ENABLED=true.",
    );
  }

  return {
    enabled,
    provider: "openrouter",
    model: modelRaw,
    baseUrl,
    apiKey,
    timeoutMs,
    maxResponseBytes,
    promptVersion,
    ...(siteUrl === undefined ? {} : { siteUrl }),
    ...(appName === undefined ? {} : { appName }),
    ...(allowedProviders === undefined ? {} : { allowedProviders }),
  };
}

export function createOpenRouterProvider(
  config: OpenRouterProviderConfig,
  options: { fetchImpl?: typeof fetch; now?: () => Date } = {},
): OpenRouterProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());

  return {
    config,
    async invoke(invocation) {
      if (!config.enabled) {
        throw new OpenRouterError("provider_disabled", "OpenRouter provider is disabled.");
      }

      if (config.apiKey === undefined) {
        throw new OpenRouterError(
          "invalid_provider_config",
          "OpenRouter provider credential is missing.",
        );
      }

      if (invocation.signal?.aborted) {
        throw new OpenRouterError("provider_timeout", "AI provider request timed out.", {
          retryable: true,
        });
      }

      const images = validateImages(invocation.images);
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

      const controller = new AbortController();
      const onOuterAbort = (): void => controller.abort();
      invocation.signal?.addEventListener("abort", onOuterAbort, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(
            new OpenRouterError("provider_timeout", "AI provider request timed out.", {
              retryable: true,
            }),
          );
        }, config.timeoutMs);
      });

      const startedAt = now().getTime();
      const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${config.apiKey}`,
      };
      if (config.siteUrl !== undefined) headers["http-referer"] = config.siteUrl;
      if (config.appName !== undefined) headers["x-title"] = config.appName;

      try {
        const response = await Promise.race([
          fetchImpl(`${config.baseUrl}/chat/completions`, {
            method: "POST",
            headers,
            body: JSON.stringify({
              model: config.model,
              messages: [
                { role: "system", content: AI_SYSTEM_SAFETY_INSTRUCTIONS },
                { role: "user", content: userContent },
              ],
              response_format: { type: "json_object" },
              // Owner condition: customer documents must not be trained on or
              // retained by model providers. ZDR-only routing excludes
              // non-ZDR/first-party providers (e.g. DeepSeek direct); fail
              // closed if no compliant endpoint exists for the configured model.
              provider: {
                zdr: true,
                data_collection: "deny",
                ...(config.allowedProviders === undefined ? {} : { only: config.allowedProviders }),
              },
            }),
            signal: controller.signal,
          }),
          timeoutPromise,
        ]);

        if (!response.ok) {
          if (
            response.status === 408 ||
            response.status === 425 ||
            response.status === 429 ||
            response.status >= 500
          ) {
            throw new OpenRouterError("provider_failed", "OpenRouter request failed.", {
              retryable: true,
            });
          }

          throw new OpenRouterError(
            "invalid_provider_output",
            "OpenRouter rejected the AI request.",
          );
        }

        const bodyText = await response.text();

        if (bodyText.length > config.maxResponseBytes) {
          throw new OpenRouterError(
            "invalid_provider_output",
            "OpenRouter response exceeded limits.",
          );
        }

        const parsed = parseOpenRouterResponse(bodyText);
        const durationMs = Math.max(0, now().getTime() - startedAt);
        return {
          provider: "openrouter",
          model: config.model,
          output: parsed.output,
          durationMs,
          responseHash: createHash("sha256").update(bodyText).digest("hex"),
          ...(parsed.tokenCount === undefined ? {} : { tokenCount: parsed.tokenCount }),
          ...(parsed.responseId === undefined ? {} : { responseId: parsed.responseId }),
        };
      } catch (error) {
        if (error instanceof OpenRouterError) {
          throw error;
        }
        if (invocation.signal?.aborted) {
          throw new OpenRouterError("provider_timeout", "AI provider request timed out.", {
            retryable: true,
          });
        }
        if (controller.signal.aborted) {
          throw new OpenRouterError("provider_timeout", "AI provider request timed out.", {
            retryable: true,
          });
        }
        throw new OpenRouterError("provider_failed", "OpenRouter request failed.", {
          retryable: true,
        });
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        invocation.signal?.removeEventListener("abort", onOuterAbort);
      }
    },
  };
}

function parseOpenRouterResponse(bodyText: string): {
  output: unknown;
  tokenCount?: number;
  responseId?: string;
} {
  if (bodyText.trim().length === 0) {
    throw new OpenRouterError("invalid_provider_output", "OpenRouter response was empty.");
  }

  let body: unknown;

  try {
    body = JSON.parse(bodyText) as unknown;
  } catch {
    throw new OpenRouterError("invalid_provider_output", "OpenRouter response was not valid JSON.");
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new OpenRouterError("invalid_provider_output", "OpenRouter response shape is invalid.");
  }

  const record = body as Record<string, unknown>;
  const choices = record.choices;

  if (!Array.isArray(choices) || choices.length === 0) {
    throw new OpenRouterError("invalid_provider_output", "OpenRouter response had no choices.");
  }

  const first = choices[0] as Record<string, unknown> | null;
  const content =
    first !== null && typeof first === "object" && first.message !== null
      ? (first.message as Record<string, unknown>).content
      : undefined;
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
    if (parts.length > 0) text = parts.join("");
  }

  if (text === undefined || text.trim().length === 0) {
    throw new OpenRouterError("invalid_provider_output", "OpenRouter response had no content.");
  }

  let normalized = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(normalized);
  if (fenced !== null && typeof fenced[1] === "string") {
    normalized = fenced[1].trim();
  }

  let output: unknown;
  try {
    output = JSON.parse(normalized) as unknown;
  } catch {
    throw new OpenRouterError("invalid_provider_output", "OpenRouter output was not valid JSON.");
  }

  const usage = record.usage;
  const tokenCount =
    typeof usage === "object" &&
    usage !== null &&
    "total_tokens" in usage &&
    typeof (usage as { total_tokens?: unknown }).total_tokens === "number"
      ? (usage as { total_tokens: number }).total_tokens
      : undefined;
  const responseId = typeof record.id === "string" ? record.id : undefined;

  return {
    output,
    ...(tokenCount === undefined ? {} : { tokenCount }),
    ...(responseId === undefined ? {} : { responseId }),
  };
}

export function loadOpenRouterProvider(
  env: Record<string, string | undefined>,
  options: { fetchImpl?: typeof fetch; now?: () => Date } = {},
): OpenRouterProvider | undefined {
  const config = parseOpenRouterEnv(env);

  if (!config.enabled) {
    return undefined;
  }

  return createOpenRouterProvider(config, options);
}
