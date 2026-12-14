import type { PortalIconName } from "./components/PortalIcon";
import { PROFILE_FIELD_LIMITS, portalInitials } from "./validation";

export type ProfileDraft = {
  full_name: string;
  preferred_name: string;
  date_of_birth: string;
  email: string;
  phone: string;
  country: string;
  address_line1: string;
  address_line2: string;
  city: string;
  postal_code: string;
};

export type ProfileFieldKey = keyof ProfileDraft;
export type ProfileErrors = Partial<Record<ProfileFieldKey, string>>;
export type ProfileFieldGroup = "personal" | "contact";

export type ProfileFieldConfig = {
  key: ProfileFieldKey;
  label: string;
  icon: PortalIconName;
  group: ProfileFieldGroup;
  type?: "text" | "email" | "tel" | "date";
  autoComplete?: string;
  maxLength?: number;
  required?: boolean;
  readOnly?: boolean;
  hint?: string;
};

export const EMPTY_PROFILE: ProfileDraft = {
  full_name: "",
  preferred_name: "",
  date_of_birth: "",
  email: "",
  phone: "",
  country: "",
  address_line1: "",
  address_line2: "",
  city: "",
  postal_code: "",
};

export const PROFILE_FIELDS: readonly ProfileFieldConfig[] = [
  {
    key: "full_name",
    label: "Full name",
    icon: "user",
    group: "personal",
    type: "text",
    autoComplete: "name",
    maxLength: PROFILE_FIELD_LIMITS.full_name,
    required: true,
  },
  {
    key: "preferred_name",
    label: "Preferred name",
    icon: "profile",
    group: "personal",
    type: "text",
    autoComplete: "nickname",
    maxLength: PROFILE_FIELD_LIMITS.preferred_name,
  },
  {
    key: "date_of_birth",
    label: "Date of birth",
    icon: "calendar",
    group: "personal",
    type: "date",
    autoComplete: "bday",
    maxLength: PROFILE_FIELD_LIMITS.date_of_birth,
  },
  {
    key: "email",
    label: "Email address",
    icon: "mail",
    group: "contact",
    type: "email",
    autoComplete: "email",
    readOnly: true,
    hint: "Email is managed through account access and cannot be changed here.",
  },
  {
    key: "phone",
    label: "Mobile number",
    icon: "phone",
    group: "contact",
    type: "tel",
    autoComplete: "tel",
    maxLength: PROFILE_FIELD_LIMITS.phone,
  },
  {
    key: "country",
    label: "Country",
    icon: "globe",
    group: "contact",
    type: "text",
    autoComplete: "country-name",
    maxLength: PROFILE_FIELD_LIMITS.country,
  },
  {
    key: "address_line1",
    label: "Address",
    icon: "home",
    group: "contact",
    type: "text",
    autoComplete: "street-address",
    maxLength: PROFILE_FIELD_LIMITS.address_line1,
  },
  {
    key: "address_line2",
    label: "Address line 2",
    icon: "home",
    group: "contact",
    type: "text",
    autoComplete: "address-line2",
    maxLength: PROFILE_FIELD_LIMITS.address_line2,
  },
  {
    key: "city",
    label: "City",
    icon: "mapPin",
    group: "contact",
    type: "text",
    autoComplete: "address-level2",
    maxLength: PROFILE_FIELD_LIMITS.city,
  },
  {
    key: "postal_code",
    label: "Postal code",
    icon: "hash",
    group: "contact",
    type: "text",
    autoComplete: "postal-code",
    maxLength: PROFILE_FIELD_LIMITS.postal_code,
  },
];

export const PROFILE_SAVE_KEYS: readonly ProfileFieldKey[] = [
  "full_name",
  "preferred_name",
  "date_of_birth",
  "phone",
  "country",
  "address_line1",
  "address_line2",
  "city",
  "postal_code",
];

const COMPLETION_KEYS: readonly ProfileFieldKey[] = [
  "full_name",
  "date_of_birth",
  "phone",
  "country",
  "address_line1",
  "city",
  "postal_code",
];

export function profileFieldsByGroup(group: ProfileFieldGroup): readonly ProfileFieldConfig[] {
  return PROFILE_FIELDS.filter((field) => field.group === group);
}

export function profileDraftFromFields(
  fields: Record<string, string>,
  email: string,
): ProfileDraft {
  const draft: ProfileDraft = { ...EMPTY_PROFILE, email };

  for (const field of PROFILE_FIELDS) {
    if (field.key === "email") continue;

    if (fields[field.key] !== undefined) {
      draft[field.key] = fields[field.key] ?? "";
    }
  }

  return draft;
}

export function profileFieldsForSave(draft: ProfileDraft): Record<string, string> {
  const fields: Record<string, string> = {};

  for (const key of PROFILE_SAVE_KEYS) {
    fields[key] = draft[key].trim();
  }

  return fields;
}

export function calculateProfileCompletion(draft: ProfileDraft): {
  percent: number;
  completed: number;
  total: number;
  missing: string[];
} {
  const missing: string[] = [];

  for (const key of COMPLETION_KEYS) {
    if (draft[key].trim().length === 0) {
      const field = PROFILE_FIELDS.find((candidate) => candidate.key === key);
      if (field !== undefined) missing.push(field.label);
    }
  }

  const total = COMPLETION_KEYS.length;
  const completed = total - missing.length;

  return {
    percent: Math.round((completed / total) * 100),
    completed,
    total,
    missing,
  };
}

function validatePhone(value: string): string | undefined {
  if (value.trim().length === 0) return undefined;

  if (!/^[+0-9()\-\s]{6,40}$/.test(value.trim())) {
    return "Use 6–40 digits and standard phone characters.";
  }

  return undefined;
}

export function validateProfileDraft(draft: ProfileDraft): ProfileErrors {
  const errors: ProfileErrors = {};

  if (draft.full_name.trim().length === 0) {
    errors.full_name = "Full name is required.";
  }

  const phoneError = validatePhone(draft.phone);
  if (phoneError !== undefined) {
    errors.phone = phoneError;
  }

  if (draft.date_of_birth.trim().length > 0) {
    const parsed = Date.parse(`${draft.date_of_birth}T00:00:00Z`);

    if (!Number.isFinite(parsed) || parsed > Date.now()) {
      errors.date_of_birth = "Enter a valid past date.";
    }
  }

  for (const field of PROFILE_FIELDS) {
    if (field.maxLength === undefined) continue;

    if (draft[field.key].trim().length > field.maxLength) {
      errors[field.key] = `Keep this under ${field.maxLength} characters.`;
    }
  }

  return errors;
}

export function profileDisplayName(draft: ProfileDraft): string {
  return draft.full_name.trim() || draft.preferred_name.trim() || "Your Name";
}

export function profileInitials(draft: ProfileDraft): string {
  if (draft.full_name.trim().length === 0 && draft.email.trim().length === 0) {
    return "";
  }

  return portalInitials(draft.full_name, draft.email);
}
