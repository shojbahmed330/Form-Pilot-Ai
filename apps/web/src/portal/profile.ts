import type { PortalIconName } from "./components/PortalIcon";
import { PROFILE_FIELD_LIMITS, portalInitials, validateEmail } from "./validation";

export type ProfileDraft = {
  full_name: string;
  date_of_birth: string;
  gender: string;
  nationality: string;
  country_of_residence: string;
  email: string;
  phone: string;
  alternate_phone: string;
  country: string;
  address_line1: string;
  city: string;
  postal_code: string;
  preferred_language: string;
  occupation: string;
  emergency_contact: string;
};

export type ProfileFieldKey = keyof ProfileDraft;
export type ProfileErrors = Partial<Record<ProfileFieldKey, string>>;
export type ProfileFieldGroup = "personal" | "contact" | "additional";

export type ProfileSelectOption = {
  value: string;
  label: string;
};

export type ProfileFieldConfig = {
  key: ProfileFieldKey;
  label: string;
  icon: PortalIconName;
  group: ProfileFieldGroup;
  type?: "text" | "email" | "tel" | "date";
  autoComplete?: string;
  maxLength?: number;
  required?: boolean;
  options?: readonly ProfileSelectOption[];
  hint?: string;
};

export const EMPTY_PROFILE: ProfileDraft = {
  full_name: "",
  date_of_birth: "",
  gender: "",
  nationality: "",
  country_of_residence: "",
  email: "",
  phone: "",
  alternate_phone: "",
  country: "",
  address_line1: "",
  city: "",
  postal_code: "",
  preferred_language: "",
  occupation: "",
  emergency_contact: "",
};

export const GENDER_OPTIONS: readonly ProfileSelectOption[] = [
  { value: "", label: "Select gender" },
  { value: "Female", label: "Female" },
  { value: "Male", label: "Male" },
  { value: "Non-binary", label: "Non-binary" },
  { value: "Prefer not to say", label: "Prefer not to say" },
];

export const LANGUAGE_OPTIONS: readonly ProfileSelectOption[] = [
  { value: "", label: "Select language" },
  { value: "English", label: "English" },
  { value: "Bengali", label: "Bengali" },
  { value: "Hindi", label: "Hindi" },
  { value: "Arabic", label: "Arabic" },
  { value: "Spanish", label: "Spanish" },
  { value: "French", label: "French" },
  { value: "Other", label: "Other" },
];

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
    key: "date_of_birth",
    label: "Date of birth",
    icon: "calendar",
    group: "personal",
    type: "date",
    autoComplete: "bday",
    maxLength: PROFILE_FIELD_LIMITS.date_of_birth,
  },
  {
    key: "gender",
    label: "Gender",
    icon: "profile",
    group: "personal",
    options: GENDER_OPTIONS,
  },
  {
    key: "nationality",
    label: "Nationality",
    icon: "globe",
    group: "personal",
    type: "text",
    maxLength: 80,
  },
  {
    key: "country_of_residence",
    label: "Country of residence",
    icon: "mapPin",
    group: "personal",
    type: "text",
    autoComplete: "country-name",
    maxLength: 80,
  },
  {
    key: "email",
    label: "Email address",
    icon: "mail",
    group: "contact",
    type: "email",
    autoComplete: "email",
    required: true,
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
    key: "alternate_phone",
    label: "Alternate phone number",
    icon: "phone",
    group: "contact",
    type: "tel",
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
  {
    key: "preferred_language",
    label: "Preferred language",
    icon: "globe",
    group: "additional",
    options: LANGUAGE_OPTIONS,
  },
  {
    key: "occupation",
    label: "Occupation",
    icon: "briefcase",
    group: "additional",
    type: "text",
    maxLength: 80,
  },
  {
    key: "emergency_contact",
    label: "Emergency contact",
    icon: "shield",
    group: "additional",
    type: "text",
    maxLength: 80,
    hint: "Name and phone number",
  },
];

const COMPLETION_KEYS: readonly ProfileFieldKey[] = [
  "full_name",
  "date_of_birth",
  "gender",
  "nationality",
  "country_of_residence",
  "email",
  "phone",
  "country",
  "address_line1",
  "city",
  "postal_code",
  "preferred_language",
  "occupation",
];

export function profileFieldsByGroup(group: ProfileFieldGroup): readonly ProfileFieldConfig[] {
  return PROFILE_FIELDS.filter((field) => field.group === group);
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

  const emailError = validateEmail(draft.email);
  if (emailError !== null) {
    errors.email = emailError;
  }

  const phoneError = validatePhone(draft.phone);
  if (phoneError !== undefined) {
    errors.phone = phoneError;
  }

  const alternatePhoneError = validatePhone(draft.alternate_phone);
  if (alternatePhoneError !== undefined) {
    errors.alternate_phone = alternatePhoneError;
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
  return draft.full_name.trim() || "Your Name";
}

export function profileInitials(draft: ProfileDraft): string {
  if (draft.full_name.trim().length === 0 && draft.email.trim().length === 0) {
    return "";
  }

  return portalInitials(draft.full_name, draft.email);
}
