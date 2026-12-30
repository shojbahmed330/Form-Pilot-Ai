export type EmailTransportConfig = {
  provider: "resend";
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  from: string;
  timeoutMs: number;
};

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  /** Optional branded HTML body; clients fall back to `text` when omitted. */
  html?: string;
};

export type EmailSendResult = {
  provider: "resend";
  providerMessageId: string;
};

export type EmailTransport = {
  readonly config: EmailTransportConfig;
  send(message: EmailMessage): Promise<EmailSendResult>;
};

export class EmailTransportError extends Error {
  readonly code:
    | "email_provider_disabled"
    | "invalid_email_config"
    | "invalid_email_message"
    | "email_provider_timeout"
    | "email_provider_failed";
  readonly retryable: boolean;

  constructor(
    code: EmailTransportError["code"],
    message: string,
    options: { retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "EmailTransportError";
    this.code = code;
    this.retryable = options.retryable ?? false;
  }
}

const DEFAULT_BASE_URL = "https://api.resend.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
}

function hasDisallowedHtmlControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint === 9 || codePoint === 10 || codePoint === 13) continue;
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
    throw new EmailTransportError(
      "invalid_email_config",
      `${name} must be an integer between ${min} and ${max}.`,
    );
  }
  return parsed;
}

function validateUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new EmailTransportError("invalid_email_config", "Email provider base URL is invalid.");
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new EmailTransportError(
      "invalid_email_config",
      "Email provider base URL must use HTTPS, except localhost development.",
    );
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new EmailTransportError(
      "invalid_email_config",
      "Email provider base URL must not contain credentials.",
    );
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new EmailTransportError(
      "invalid_email_config",
      "Email provider base URL must not contain query or fragment components.",
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

function validateKey(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > 4096 || /\s/.test(trimmed)) {
    throw new EmailTransportError("invalid_email_config", "Email provider credential is invalid.");
  }
  for (const character of trimmed) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) {
      throw new EmailTransportError(
        "invalid_email_config",
        "Email provider credential is invalid.",
      );
    }
  }
  return trimmed;
}

function validateFrom(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > 320 || hasControlCharacter(trimmed)) {
    throw new EmailTransportError("invalid_email_config", "Email sender address is invalid.");
  }
  const address = /<([^<>@\s]+@[^<>@\s]+\.[^<>@\s]+)>$/.exec(trimmed)?.[1] ?? trimmed;
  if (!EMAIL_PATTERN.test(address)) {
    throw new EmailTransportError("invalid_email_config", "Email sender address is invalid.");
  }
  return trimmed;
}

export function parseEmailTransportEnv(
  env: Record<string, string | undefined>,
): EmailTransportConfig | undefined {
  const providerRaw = env.EMAIL_PROVIDER?.trim().toLowerCase() ?? "";
  const apiKey = validateKey(env.EMAIL_API_KEY ?? env.RESEND_API_KEY);

  if (providerRaw.length === 0 || providerRaw === "disabled" || providerRaw === "none") {
    if (env.EMAIL_ENABLED?.trim().toLowerCase() === "true") {
      throw new EmailTransportError(
        "invalid_email_config",
        "EMAIL_PROVIDER must be set when EMAIL_ENABLED=true.",
      );
    }
    return undefined;
  }

  if (providerRaw !== "resend") {
    throw new EmailTransportError(
      "invalid_email_config",
      "EMAIL_PROVIDER must be resend or disabled.",
    );
  }

  const enabled = env.EMAIL_ENABLED?.trim().toLowerCase() !== "false";
  const baseUrl = validateUrl(env.EMAIL_BASE_URL?.trim() || DEFAULT_BASE_URL);
  const from = validateFrom(env.EMAIL_FROM);

  if (enabled && (apiKey === undefined || from === undefined)) {
    throw new EmailTransportError(
      "invalid_email_config",
      "EMAIL_API_KEY (or RESEND_API_KEY) and EMAIL_FROM are required when email delivery is enabled.",
    );
  }

  if (apiKey === undefined || from === undefined) {
    return undefined;
  }

  return {
    provider: "resend",
    enabled,
    baseUrl,
    apiKey,
    from,
    timeoutMs: readInteger(
      env.EMAIL_TIMEOUT_MS,
      "EMAIL_TIMEOUT_MS",
      DEFAULT_TIMEOUT_MS,
      500,
      60_000,
    ),
  };
}

function validateMessage(message: EmailMessage): EmailMessage {
  if (typeof message.to !== "string" || !EMAIL_PATTERN.test(message.to.trim())) {
    throw new EmailTransportError("invalid_email_message", "Email recipient is invalid.");
  }
  if (
    typeof message.subject !== "string" ||
    message.subject.trim().length === 0 ||
    message.subject.length > 200 ||
    hasControlCharacter(message.subject)
  ) {
    throw new EmailTransportError("invalid_email_message", "Email subject is invalid.");
  }
  if (
    typeof message.text !== "string" ||
    message.text.trim().length === 0 ||
    message.text.length > 20_000 ||
    message.text.includes("\u0000")
  ) {
    throw new EmailTransportError("invalid_email_message", "Email message body is invalid.");
  }
  if (message.html !== undefined) {
    if (
      typeof message.html !== "string" ||
      message.html.trim().length === 0 ||
      message.html.length > 100_000 ||
      hasDisallowedHtmlControlCharacter(message.html)
    ) {
      throw new EmailTransportError("invalid_email_message", "Email HTML body is invalid.");
    }
  }
  return {
    to: message.to.trim(),
    subject: message.subject.trim(),
    text: message.text,
    ...(message.html === undefined ? {} : { html: message.html }),
  };
}

export function createEmailTransport(
  config: EmailTransportConfig,
  options: { fetchImpl?: typeof fetch } = {},
): EmailTransport {
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    config,
    async send(message) {
      if (!config.enabled) {
        throw new EmailTransportError("email_provider_disabled", "Email delivery is disabled.");
      }
      const validated = validateMessage(message);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);

      try {
        const response = await fetchImpl(`${config.baseUrl}/emails`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify({
            from: config.from,
            to: [validated.to],
            subject: validated.subject,
            text: validated.text,
            ...(validated.html === undefined ? {} : { html: validated.html }),
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          if (response.status === 408 || response.status === 429 || response.status >= 500) {
            throw new EmailTransportError(
              "email_provider_failed",
              "Email provider request failed.",
              {
                retryable: true,
              },
            );
          }
          throw new EmailTransportError(
            "email_provider_failed",
            "Email provider rejected request.",
          );
        }

        let body: unknown;
        try {
          body = JSON.parse(await response.text()) as unknown;
        } catch {
          throw new EmailTransportError(
            "email_provider_failed",
            "Email provider response was invalid.",
          );
        }

        if (
          typeof body !== "object" ||
          body === null ||
          typeof (body as { id?: unknown }).id !== "string" ||
          (body as { id: string }).id.trim().length === 0
        ) {
          throw new EmailTransportError(
            "email_provider_failed",
            "Email provider response was invalid.",
          );
        }

        return {
          provider: "resend",
          providerMessageId: (body as { id: string }).id,
        };
      } catch (error) {
        if (error instanceof EmailTransportError) throw error;
        if (controller.signal.aborted) {
          throw new EmailTransportError("email_provider_timeout", "Email provider timed out.", {
            retryable: true,
          });
        }
        throw new EmailTransportError("email_provider_failed", "Email provider request failed.", {
          retryable: true,
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function loadEmailTransport(
  env: Record<string, string | undefined>,
  options: { fetchImpl?: typeof fetch } = {},
): EmailTransport | undefined {
  const config = parseEmailTransportEnv(env);
  if (config === undefined) return undefined;
  return createEmailTransport(config, options);
}
