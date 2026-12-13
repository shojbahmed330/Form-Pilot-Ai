export const PROFILE_FIELD_LIMITS = {
  full_name: 120,
  preferred_name: 80,
  phone: 40,
  date_of_birth: 10,
  address_line1: 120,
  address_line2: 120,
  city: 80,
  postal_code: 20,
  country: 80,
  avatar_path: 300,
} as const;

export type ProfileFieldName = keyof typeof PROFILE_FIELD_LIMITS;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): string | null {
  const value = email.trim();

  if (value.length === 0) return "Email is required.";
  if (value.length > 254) return "Email is too long.";
  if (!EMAIL_PATTERN.test(value)) return "Enter a valid email address.";
  return null;
}

export function validatePassword(password: string): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (password.length > 72) return "Use 72 characters or fewer.";
  return null;
}

export function validateProfileFields(fields: Record<string, string>): Record<string, string> {
  const errors: Record<string, string> = {};
  const fullName = fields.full_name?.trim() ?? "";

  if (fullName.length === 0) {
    errors.full_name = "Full name is required.";
  }

  for (const [name, limit] of Object.entries(PROFILE_FIELD_LIMITS)) {
    const value = fields[name]?.trim() ?? "";

    if (value.length > limit) {
      errors[name] = `Keep this under ${limit} characters.`;
    }
  }

  const dateOfBirth = fields.date_of_birth?.trim() ?? "";

  if (dateOfBirth.length > 0) {
    const parsed = Date.parse(`${dateOfBirth}T00:00:00Z`);

    if (!Number.isFinite(parsed) || parsed > Date.now()) {
      errors.date_of_birth = "Enter a valid past date.";
    }
  }

  return errors;
}

export function calculateProfileCompletion(
  fields: Record<string, string>,
  email?: string,
): { percent: number; completed: number; total: number } {
  const checks = [
    Boolean(fields.full_name?.trim()),
    Boolean(fields.phone?.trim()),
    Boolean(fields.avatar_path?.trim()),
    Boolean(email?.trim()),
  ];
  const completed = checks.filter(Boolean).length;

  return {
    completed,
    total: checks.length,
    percent: Math.round((completed / checks.length) * 100),
  };
}

export function toProfilePayload(fields: Record<string, string>): Array<{
  field: ProfileFieldName;
  value: string;
}> {
  return (Object.keys(PROFILE_FIELD_LIMITS) as ProfileFieldName[])
    .map((field) => ({ field, value: fields[field]?.trim() ?? "" }))
    .filter((entry) => entry.value.length > 0);
}

export function formatPortalDate(value: string): string {
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "Unknown";

  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function portalInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  const parts = source.split(/\s+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }

  return source.slice(0, 2).toUpperCase() || "FP";
}
