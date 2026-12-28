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

export type SmsTransportConfig = SmsTwilioConfig | SmsHttpConfig;

export type SmsMessage = {
  to: string;
  text: string;
};

export type SmsSendResult = {
  provider: "twilio" | "http";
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

  constructor(
    code: SmsTransportError["code"],
    message: string,
    options: { retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "SmsTransportError";
    this.code = code;
    this.retryable = options.retryable ?? false;
  }
}

const DEFAULT_TWILIO_BASE_URL = "https://api.twilio.com";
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

  if (providerRaw !== "twilio" && providerRaw !== "http") {
    throw new SmsTransportError(
      "invalid_sms_config",
      "SMS_PROVIDER must be twilio, http, or disabled.",
    );
  }

  const enabled = enabledRaw !== "false";
  const from = validateFrom(env.SMS_FROM);
  if (enabled && from === undefined) {
    throw new SmsTransportError(
      "invalid_sms_config",
      "SMS_FROM is required when SMS delivery is enabled.",
    );
  }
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

  const apiKey = validateSecret(env.SMS_API_KEY, "SMS_API_KEY");
  const apiUrlRaw = env.SMS_API_URL?.trim() ?? "";
  if (enabled && (apiKey === undefined || apiUrlRaw.length === 0)) {
    throw new SmsTransportError(
      "invalid_sms_config",
      "SMS_API_URL and SMS_API_KEY are required for HTTP SMS gateway delivery.",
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
  for (const key of ["sid", "id", "message_id", "messageId"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0 && value.length <= 255) {
      return value.trim();
    }
  }
  return undefined;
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
          if (response.status === 408 || response.status === 429 || response.status >= 500) {
            throw new SmsTransportError("sms_provider_failed", "SMS provider request failed.", {
              retryable: true,
            });
          }
          throw new SmsTransportError("sms_provider_failed", "SMS provider rejected request.");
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
              );
            }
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
