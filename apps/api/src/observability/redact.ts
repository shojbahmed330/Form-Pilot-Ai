export const REDACT_CENSOR = "[REDACTED]";

export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "authorization",
  "cookie",
  "token",
  "accessToken",
  "refreshToken",
  "password",
  "secret",
  "apiKey",
  "serviceRoleKey",
  "documentKey",
  "documentContent",
  "snapshotPayload",
  "customerPii",
  "*.authorization",
  "*.cookie",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.password",
  "*.secret",
  "*.apiKey",
  "*.serviceRoleKey",
  "*.documentKey",
  "*.documentContent",
  "*.snapshotPayload",
  "*.customerPii",
] as const;

const SENSITIVE_LOG_KEYS = new Set([
  "authorization",
  "authorizationHeader",
  "cookie",
  "set-cookie",
  "token",
  "tokens",
  "accessToken",
  "access_token",
  "refreshToken",
  "refresh_token",
  "password",
  "secret",
  "apiKey",
  "api_key",
  "serviceRoleKey",
  "service_role_key",
  "documentKey",
  "document_key",
  "documentContent",
  "document_content",
  "snapshotPayload",
  "snapshot_payload",
  "customerPii",
  "customer_pii",
  "message",
  "stack",
]);

function redactLogValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactLogValue);
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: REDACT_CENSOR,
      stack: REDACT_CENSOR,
    };
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Buffer.isBuffer(value)) {
    return REDACT_CENSOR;
  }

  if (value instanceof Map || value instanceof Set) {
    return REDACT_CENSOR;
  }

  if (value !== null && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      return value;
    }

    const redacted: Record<string, unknown> = {};

    for (const [key, nestedValue] of Object.entries(value)) {
      redacted[key] = SENSITIVE_LOG_KEYS.has(key) ? REDACT_CENSOR : redactLogValue(nestedValue);
    }

    return redacted;
  }

  return value;
}

export function redactSensitiveLogObject(object: Record<string, unknown>): Record<string, unknown> {
  return redactLogValue(object) as Record<string, unknown>;
}
