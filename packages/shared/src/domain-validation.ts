export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${label} must be an object.`);
  }

  return value;
}

export function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} is required.`);
  }

  return value;
}

export function requireIsoDate(value: unknown, label: string): string {
  const stringValue = requireString(value, label);
  const parsed = Date.parse(stringValue);

  if (!Number.isFinite(parsed)) {
    throw new Error(`${label} must be an ISO timestamp.`);
  }

  return new Date(parsed).toISOString();
}

export function requirePositiveInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer.`);
  }

  return value;
}

export function requireEnum<T extends readonly string[]>(
  value: unknown,
  allowed: T,
  label: string,
): T[number] {
  if (typeof value !== "string" || !allowed.includes(value as T[number])) {
    throw new Error(`${label} must be one of: ${allowed.join(", ")}.`);
  }

  return value as T[number];
}

export function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${label} must be a boolean.`);
  }

  return value;
}

export function requireHex64(value: unknown, label: string): string {
  const stringValue = requireString(value, label);

  if (!/^[a-fA-F0-9]{64}$/.test(stringValue)) {
    throw new Error(`${label} must be a 64-character hex SHA-256 hash.`);
  }

  return stringValue.toLowerCase();
}

export function requireOpaqueStorageKey(value: unknown, label: string): string {
  const stringValue = requireString(value, label);

  if (/\s/.test(stringValue) || stringValue.includes("@") || stringValue.includes("://")) {
    throw new Error(`${label} must be an opaque storage key, not a URL or email.`);
  }

  return stringValue;
}
