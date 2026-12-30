export type SmsTwilioConfig = {
  provider: "twilio";
  enabled: boolean;
  baseUrl: string;
  accountSid: string;
  authToken: string;
  from: string;
  timeoutMs: number;
};

export type SmsHttpConfig = {
  provider: "http";
  enabled: boolean;
  apiUrl: string;
  apiKey: string;
  from: string;
  timeoutMs: number;
};

export type SmsBangladeshConfig = {
  provider: "smsbangladesh";
  enabled: boolean;
  apiUrl: string;
  user: string;
  password: string;
  /**
   * Optional approved masking/sender name. When omitted, the `from` field is
   * not sent and SMS Bangladesh uses its default (non-masking) route.
   */
  from?: string;
  timeoutMs: number;
};

export type SmsTransportConfig = SmsTwilioConfig | SmsHttpConfig | SmsBangladeshConfig;

export type SmsMessage = {
  to: string;
  text: string;
};

export type SmsSendResult = {
  provider: "twilio" | "http" | "smsbangladesh";
  providerMessageId?: string;
};

export type SmsTransport = {
  readonly config: SmsTransportConfig;
  send(message: SmsMessage): Promise<SmsSendResult>;
};

export class SmsTransportError extends Error {
  readonly code:
    | "invalid_sms_config"
    | "invalid_phone_number"
    | "invalid_sms_message"
    | "sms_provider_disabled"
    | "sms_provider_timeout"
    | "sms_provider_failed";
  readonly retryable: boolean;
  /** Safe HTTP status from the SMS provider, when a response was received. */
  readonly httpStatus: number | undefined;
  /** Sanitized, truncated provider error body (never contains credentials/OTP). */
  readonly providerSnippet: string | undefined;

  constructor(
    code: SmsTransportError["code"],
    message: string,
    options: {
      retryable?: boolean;
      httpStatus?: number;
      providerSnippet?: string;
    } = {},
  ) {
    super(message);
    this.name = "SmsTransportError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.httpStatus = options.httpStatus;
    this.providerSnippet = options.providerSnippet;
  }
}

const MAX_PROVIDER_SNIPPET_LENGTH = 500;

/**
 * Makes an SMS provider error body safe for logs/outbox metadata: removes known
 * credentials, the recipient phone, the message text (which can contain OTPs),
 * any phone-like numbers, control characters, and caps the length.
 */
export function sanitizeSmsProviderSnippet(
  rawBody: string,
  sensitiveValues: readonly string[],
): string {
  let text = rawBody.slice(0, 8_000);
  for (const value of sensitiveValues) {
    const trimmed = value.trim();
    if (trimmed.length < 3) continue;
    for (const variant of new Set([trimmed, encodeURIComponent(trimmed)])) {
      if (variant.length >= 3) text = text.split(variant).join("[redacted]");
    }
  }
  let cleaned = "";
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    cleaned += codePoint < 32 || codePoint === 127 ? " " : character;
  }
  return cleaned
    .replace(/\+?8801[3-9]\d{8}\b|\b01[3-9]\d{8}\b/g, "[phone]")
    .replace(/\b\d{6}\b/g, "[code]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PROVIDER_SNIPPET_LENGTH);
}

const DEFAULT_TWILIO_BASE_URL = "https://api.twilio.com";
const DEFAULT_SMSBANGLADESH_URL = "https://panel.smsbangladesh.com/api";
const DEFAULT_TIMEOUT_MS = 10_000;
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;
function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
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
    throw new SmsTransportError(
      "invalid_sms_config",
      `${name} must be an integer between ${min} and ${max}.`,
    );
  }
  return parsed;
}

function validateUrl(value: string, name: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new SmsTransportError("invalid_sms_config", `${name} is invalid.`);
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new SmsTransportError(
      "invalid_sms_config",
      `${name} must use HTTPS, except localhost development.`,
    );
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new SmsTransportError("invalid_sms_config", `${name} must not contain credentials.`);
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new SmsTransportError(
      "invalid_sms_config",
      `${name} must not contain query or fragment components.`,
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

function validateSecret(value: string | undefined, name: string): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > 4096 || /\s/.test(trimmed) || hasControlCharacter(trimmed)) {
    throw new SmsTransportError("invalid_sms_config", `${name} is invalid.`);
  }
  return trimmed;
}

function validateFrom(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const trimmed = value.trim();
  if (
    trimmed.length < 3 ||
    trimmed.length > 32 ||
    hasControlCharacter(trimmed) ||
    /[<>&]/.test(trimmed) ||
    !/^[A-Za-z0-9 +.-]+$/.test(trimmed)
  ) {
    throw new SmsTransportError("invalid_sms_config", "SMS_FROM is invalid.");
  }
  return trimmed;
}

/**
 * Normalizes a phone number to E.164. Supports explicit international numbers
 * (+...) and Bangladesh local mobile numbers (01XXXXXXXXX / 8801XXXXXXXXX).
 */
export function normalizePhoneNumber(value: unknown): string {
  if (typeof value !== "string") {
    throw new SmsTransportError("invalid_phone_number", "Phone number is invalid.");
  }
  let raw = value.trim();
  if (
    raw.length === 0 ||
    raw.length > 40 ||
    hasControlCharacter(raw) ||
    !/^[0-9+().\s-]+$/.test(raw)
  ) {
    throw new SmsTransportError("invalid_phone_number", "Phone number is invalid.");
  }
  raw = raw.replace(/[\s\-().]/g, "");
  if (raw.startsWith("00")) {
    raw = `+${raw.slice(2)}`;
  }
  if (raw.startsWith("+")) {
    if (!E164_PATTERN.test(raw)) {
      throw new SmsTransportError("invalid_phone_number", "Phone number is invalid.");
    }
    return raw;
  }
  if (/^01[3-9]\d{8}$/.test(raw)) {
    return `+880${raw.slice(1)}`;
  }
  if (/^8801[3-9]\d{8}$/.test(raw)) {
    return `+${raw}`;
  }
  throw new SmsTransportError("invalid_phone_number", "Phone number must use E.164 format.");
}

export function maskPhoneNumber(e164: string): string {
  const digits = e164.replace(/^\+/, "");
  if (digits.length <= 7) return `+${digits.slice(0, 2)}****${digits.slice(-2)}`;
  return `+${digits.slice(0, 4)}****${digits.slice(-3)}`;
}

export function parseSmsTransportEnv(
  env: Record<string, string | undefined>,
): SmsTransportConfig | undefined {
  const providerRaw = env.SMS_PROVIDER?.trim().toLowerCase() ?? "";
  const enabledRaw = env.SMS_ENABLED?.trim().toLowerCase();

  if (providerRaw.length === 0 || providerRaw === "disabled" || providerRaw === "none") {
    if (enabledRaw === "true") {
      throw new SmsTransportError(
        "invalid_sms_config",
        "SMS_PROVIDER must be set when SMS_ENABLED=true.",
      );
    }
    return undefined;
  }

  if (providerRaw !== "twilio" && providerRaw !== "http" && providerRaw !== "smsbangladesh") {
    throw new SmsTransportError(
      "invalid_sms_config",
      "SMS_PROVIDER must be twilio, http, smsbangladesh, or disabled.",
    );
  }

  const enabled = enabledRaw !== "false";
  const from = validateFrom(env.SMS_FROM);
  const timeoutMs = readInteger(
    env.SMS_TIMEOUT_MS,
    "SMS_TIMEOUT_MS",
    DEFAULT_TIMEOUT_MS,
    500,
    60_000,
  );

  if (providerRaw === "twilio") {
    const accountSid = env.SMS_ACCOUNT_SID?.trim() ?? env.TWILIO_ACCOUNT_SID?.trim() ?? "";
    const authToken =
      validateSecret(env.SMS_AUTH_TOKEN, "SMS_AUTH_TOKEN") ??
      validateSecret(env.TWILIO_AUTH_TOKEN, "TWILIO_AUTH_TOKEN") ??
      validateSecret(env.SMS_API_KEY, "SMS_API_KEY");
    if (enabled && (accountSid.length === 0 || authToken === undefined)) {
      throw new SmsTransportError(
        "invalid_sms_config",
        "SMS_ACCOUNT_SID and SMS_AUTH_TOKEN are required for Twilio SMS delivery.",
      );
    }
    if (enabled && from === undefined) {
      throw new SmsTransportError(
        "invalid_sms_config",
        "SMS_FROM is required when SMS delivery is enabled.",
      );
    }
    if (accountSid.length === 0 || authToken === undefined || from === undefined) {
      return undefined;
    }
    if (!/^AC[0-9a-fA-F]{32}$/.test(accountSid)) {
      throw new SmsTransportError("invalid_sms_config", "SMS_ACCOUNT_SID is invalid.");
    }
    const baseUrl = validateUrl(
      env.SMS_BASE_URL?.trim() || DEFAULT_TWILIO_BASE_URL,
      "SMS_BASE_URL",
    );
    return {
      provider: "twilio",
      enabled,
      baseUrl,
      accountSid,
      authToken,
      from,
      timeoutMs,
    };
  }

  if (providerRaw === "smsbangladesh") {
    const user = validateSecret(
      env.SMS_BANGLADESH_USER ?? env.SMS_USER ?? env.SMS_USERNAME,
      "SMS_BANGLADESH_USER",
    );
    const password = validateSecret(
      env.SMS_BANGLADESH_PASSWORD ?? env.SMS_PASSWORD ?? env.SMS_API_KEY,
      "SMS_BANGLADESH_PASSWORD",
    );
    if (enabled && (user === undefined || password === undefined)) {
      throw new SmsTransportError(
        "invalid_sms_config",
        "SMS_BANGLADESH_USER and SMS_BANGLADESH_PASSWORD are required for SMS Bangladesh delivery.",
      );
    }
    if (user === undefined || password === undefined) {
      return undefined;
    }
    // SMS Bangladesh works without an approved masking name: when SMS_FROM is
    // omitted, the default (non-masking) sender is used.
    return {
      provider: "smsbangladesh",
      enabled,
      apiUrl: validateUrl(env.SMS_BASE_URL?.trim() || DEFAULT_SMSBANGLADESH_URL, "SMS_BASE_URL"),
      user,
      password,
      ...(from === undefined ? {} : { from }),
      timeoutMs,
    };
  }

  const apiKey = validateSecret(env.SMS_API_KEY, "SMS_API_KEY");
  const apiUrlRaw = env.SMS_API_URL?.trim() ?? "";
  if (enabled && (apiKey === undefined || apiUrlRaw.length === 0)) {
    throw new SmsTransportError(
      "invalid_sms_config",
      "SMS_API_URL and SMS_API_KEY are required for HTTP SMS gateway delivery.",
    );
  }
  if (enabled && from === undefined) {
    throw new SmsTransportError(
      "invalid_sms_config",
      "SMS_FROM is required when SMS delivery is enabled.",
    );
  }
  if (apiKey === undefined || apiUrlRaw.length === 0 || from === undefined) {
    return undefined;
  }
  return {
    provider: "http",
    enabled,
    apiUrl: validateUrl(apiUrlRaw, "SMS_API_URL"),
    apiKey,
    from,
    timeoutMs,
  };
}

function validateMessage(message: SmsMessage): SmsMessage {
  const to = normalizePhoneNumber(message.to);
  if (
    typeof message.text !== "string" ||
    message.text.trim().length === 0 ||
    message.text.length > 600 ||
    hasControlCharacter(message.text)
  ) {
    throw new SmsTransportError("invalid_sms_message", "SMS message body is invalid.");
  }
  return { to, text: message.text.trim() };
}

function readProviderMessageId(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  for (const key of [
    "sid",
    "id",
    "message_id",
    "messageId",
    "msgid",
    "msg_id",
    "request_id",
    "requestId",
    "reference",
  ]) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0 && value.length <= 255) {
      return value.trim();
    }
  }
  return undefined;
}

const SMS_FAILURE_TOKENS = [
  "fail",
  "error",
  "invalid",
  "insufficient",
  "reject",
  "denied",
  "unauthori",
  "not found",
  "expired",
];

function assertSmsBangladeshSuccess(text: string, parsed: unknown): void {
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    const status = typeof record.status === "string" ? record.status.toLowerCase() : "";
    const error = record.error;
    const codeRaw = record.status_code ?? record.statusCode ?? record.code;
    const numericCode =
      typeof codeRaw === "number"
        ? codeRaw
        : typeof codeRaw === "string" && /^\d+$/.test(codeRaw.trim())
          ? Number(codeRaw.trim())
          : undefined;
    if (
      record.success === false ||
      (typeof error === "string" && error.trim().length > 0) ||
      error === true ||
      SMS_FAILURE_TOKENS.some((token) => status.includes(token)) ||
      (numericCode !== undefined && (numericCode < 200 || numericCode >= 400))
    ) {
      throw new SmsTransportError("sms_provider_failed", "SMS Bangladesh rejected the request.", {
        retryable: numericCode === 429 || (numericCode !== undefined && numericCode >= 500),
      });
    }
    return;
  }
  const trimmed = text.trim().toLowerCase();
  if (trimmed.length > 0 && SMS_FAILURE_TOKENS.some((token) => trimmed.includes(token))) {
    throw new SmsTransportError("sms_provider_failed", "SMS Bangladesh rejected the request.");
  }
}

export function createSmsTransport(
  config: SmsTransportConfig,
  options: { fetchImpl?: typeof fetch } = {},
): SmsTransport {
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    config,
    async send(message) {
      if (!config.enabled) {
        throw new SmsTransportError("sms_provider_disabled", "SMS delivery is disabled.");
      }
      const validated = validateMessage(message);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);

      try {
        let url: string;
        let headers: Record<string, string>;
        let body: string;
        const sensitiveValues: string[] = [validated.to, validated.text];
        if (config.provider === "smsbangladesh") {
          sensitiveValues.push(config.user, config.password);
        } else if (config.provider === "twilio") {
          sensitiveValues.push(config.accountSid, config.authToken);
        } else {
          sensitiveValues.push(config.apiKey);
        }

        if (config.provider === "twilio") {
          url = `${config.baseUrl}/2010-04-01/Accounts/${encodeURIComponent(
            config.accountSid,
          )}/Messages.json`;
          headers = {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
            authorization: `Basic ${Buffer.from(
              `${config.accountSid}:${config.authToken}`,
            ).toString("base64")}`,
          };
          body = new URLSearchParams({
            To: validated.to,
            From: config.from,
            Body: validated.text,
          }).toString();
        } else if (config.provider === "smsbangladesh") {
          url = config.apiUrl;
          headers = {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
          };
          const params = new URLSearchParams({
            user: config.user,
            password: config.password,
          });
          if (config.from !== undefined) params.set("from", config.from);
          params.set("to", validated.to.replace(/^\+/, ""));
          params.set("text", validated.text);
          body = params.toString();
        } else {
          url = config.apiUrl;
          headers = {
            "content-type": "application/json",
            accept: "application/json",
            authorization: `Bearer ${config.apiKey}`,
          };
          body = JSON.stringify({
            to: validated.to,
            from: config.from,
            text: validated.text,
          });
        }

        const response = await fetchImpl(url, {
          method: "POST",
          headers,
          body,
          signal: controller.signal,
        });

        if (!response.ok) {
          let errorBody = "";
          try {
            errorBody = await response.text();
          } catch {
            errorBody = "";
          }
          const providerSnippet = sanitizeSmsProviderSnippet(errorBody, sensitiveValues);
          if (response.status === 408 || response.status === 429 || response.status >= 500) {
            throw new SmsTransportError("sms_provider_failed", "SMS provider request failed.", {
              retryable: true,
              httpStatus: response.status,
              providerSnippet,
            });
          }
          throw new SmsTransportError("sms_provider_failed", "SMS provider rejected request.", {
            httpStatus: response.status,
            providerSnippet,
          });
        }

        const text = await response.text();
        let parsed: unknown;
        if (text.trim().length > 0) {
          try {
            parsed = JSON.parse(text) as unknown;
          } catch {
            if (config.provider === "twilio") {
              throw new SmsTransportError(
                "sms_provider_failed",
                "SMS provider response was invalid.",
                {
                  httpStatus: response.status,
                  providerSnippet: sanitizeSmsProviderSnippet(text, sensitiveValues),
                },
              );
            }
          }
        }
        if (config.provider === "smsbangladesh") {
          try {
            assertSmsBangladeshSuccess(text, parsed);
          } catch (error) {
            if (error instanceof SmsTransportError) {
              throw new SmsTransportError(error.code, error.message, {
                retryable: error.retryable,
                httpStatus: response.status,
                providerSnippet: sanitizeSmsProviderSnippet(text, sensitiveValues),
              });
            }
            throw error;
          }
        }
        const providerMessageId = readProviderMessageId(parsed);
        if (config.provider === "twilio" && providerMessageId === undefined) {
          throw new SmsTransportError("sms_provider_failed", "SMS provider response was invalid.");
        }

        return {
          provider: config.provider,
          ...(providerMessageId === undefined ? {} : { providerMessageId }),
        };
      } catch (error) {
        if (error instanceof SmsTransportError) throw error;
        if (controller.signal.aborted) {
          throw new SmsTransportError("sms_provider_timeout", "SMS provider timed out.", {
            retryable: true,
          });
        }
        throw new SmsTransportError("sms_provider_failed", "SMS provider request failed.", {
          retryable: true,
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function loadSmsTransport(
  env: Record<string, string | undefined>,
  options: { fetchImpl?: typeof fetch } = {},
): SmsTransport | undefined {
  const config = parseSmsTransportEnv(env);
  if (config === undefined) return undefined;
  return createSmsTransport(config, options);
}
