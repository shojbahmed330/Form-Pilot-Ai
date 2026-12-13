export const LOG_REDACTION = "[REDACTED]";
export const CIRCULAR_VALUE = "[Circular]";
export const MAX_DEPTH_VALUE = "[MaxDepth]";
export const MAX_OUTPUT_VALUE = "[Truncated]";

const SENSITIVE_KEY_TOKENS = new Set([
  "authorization",
  "authorizationheader",
  "cookie",
  "setcookie",
  "token",
  "tokens",
  "jobtoken",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "jwt",
  "password",
  "passwd",
  "secret",
  "clientsecret",
  "apikey",
  "xapikey",
  "servicerolekey",
  "documentkey",
  "documentcontent",
  "snapshotpayload",
  "customerpii",
  "customerid",
  "customername",
  "privatekey",
  "signingkey",
  "session",
  "sessionid",
  "sessiontoken",
  "csrftoken",
  "nonce",
  "message",
  "stack",
  "name",
  "email",
  "emailaddress",
  "phone",
  "phonenumber",
  "address",
  "fullname",
  "firstname",
  "lastname",
  "dateofbirth",
  "dob",
  "ssn",
  "nationalid",
  "taxid",
  "passportnumber",
  "creditcard",
  "cardnumber",
  "cvv",
  "iban",
  "accountnumber",
  "routingnumber",
  "postalcode",
  "zip",
  "ipaddress",
]);

const REDACTION_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  {
    pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: "Bearer [REDACTED]",
  },
  {
    pattern: /\bBasic\s+[A-Za-z0-9+/=]+/gi,
    replacement: "Basic [REDACTED]",
  },
  {
    pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
    replacement: "[REDACTED_JWT]",
  },
  {
    pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    pattern: /\bghp_[A-Za-z0-9]{20,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    pattern:
      /([?&](?:token|access_token|refresh_token|id_token|api_key|apikey|key|secret|password)=)[^&\s]+/gi,
    replacement: "$1[REDACTED]",
  },
  {
    pattern: /\bAuthorization\s*:\s*[^\r\n]+/gi,
    replacement: "Authorization: [REDACTED]",
  },
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  {
    pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqp|mssql):\/\/[^\s"'`]+/gi,
    replacement: "[REDACTED_CONNECTION_STRING]",
  },
];

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogSink = {
  write(line: string): void;
};

export type SafeLogger = {
  debug(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export type SafeLoggerOptions = {
  service: string;
  level: LogLevel;
  sink?: LogSink;
  maxDepth?: number;
  maxOutputBytes?: number;
};

export function createSafeLogger(options: SafeLoggerOptions): SafeLogger {
  const sink = options.sink ?? { write: (line) => process.stdout.write(line) };
  const threshold = LEVEL_WEIGHT[options.level];
  const maxDepth = options.maxDepth ?? 6;
  const maxOutputBytes = options.maxOutputBytes ?? 16_384;

  if (!Number.isInteger(maxDepth) || maxDepth < 1) {
    throw new Error("maxDepth must be a positive integer.");
  }

  if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 1) {
    throw new Error("maxOutputBytes must be a positive integer.");
  }

  function write(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
    if (LEVEL_WEIGHT[level] < threshold) {
      return;
    }

    const redacted = redactValue(fields, new WeakSet<object>(), 0, maxDepth) as Record<
      string,
      unknown
    >;
    const eventText = redactString(event);
    const record = {
      ...redacted,
      level,
      time: new Date().toISOString(),
      service: options.service,
      event: eventText,
    };
    let line: string;

    try {
      line = JSON.stringify(record);
    } catch {
      line = JSON.stringify({
        level,
        time: new Date().toISOString(),
        service: options.service,
        event: eventText,
        serialization_error: true,
      });
    }

    if (Buffer.byteLength(line) > maxOutputBytes) {
      line = JSON.stringify({
        level,
        time: new Date().toISOString(),
        service: options.service,
        event: eventText,
        truncated: true,
        original_bytes: Buffer.byteLength(line),
        marker: MAX_OUTPUT_VALUE,
      });
    }

    sink.write(`${line}\n`);
  }

  return {
    debug: (event, fields) => write("debug", event, fields),
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
  };
}

export function redactValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
  maxDepth = 6,
): unknown {
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return CIRCULAR_VALUE;
    }

    seen.add(value);
    return value.map((entry) => redactValue(entry, seen, depth + 1, maxDepth));
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: LOG_REDACTION,
      stack: LOG_REDACTION,
    };
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return LOG_REDACTION;
  }

  if (value instanceof Map || value instanceof Set) {
    return LOG_REDACTION;
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  if (typeof value === "function" || typeof value === "symbol") {
    return "[Unserializable]";
  }

  if (typeof value === "string") {
    return redactString(value);
  }

  if (value !== null && typeof value === "object") {
    if (depth >= maxDepth) {
      return MAX_DEPTH_VALUE;
    }

    if (seen.has(value)) {
      return CIRCULAR_VALUE;
    }

    seen.add(value);
    const redacted = Object.create(null) as Record<string, unknown>;

    for (const [key, nestedValue] of Object.entries(value)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        redacted[key] = LOG_REDACTION;
        continue;
      }

      redacted[key] = isSensitiveKey(key)
        ? LOG_REDACTION
        : redactValue(nestedValue, seen, depth + 1, maxDepth);
    }

    return redacted;
  }

  return value;
}

export function redactString(value: string): string {
  let redacted = value;

  for (const { pattern, replacement } of REDACTION_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }

  return redacted;
}

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_TOKENS.has(key.toLowerCase().replace(/[^a-z0-9]/g, ""));
}
