import {
  asCustomerId,
  asDocumentId,
  asProfileVersionId,
  type CustomerId,
  type DocumentId,
  type ProfileVersionId,
} from "./domain-ids.js";
import {
  requireEnum,
  requireIsoDate,
  requirePositiveInteger,
  requireRecord,
  requireString,
} from "./domain-validation.js";

export const PROFILE_FIELD_SOURCES = ["customer", "staff", "document", "ai", "import"] as const;
export type ProfileFieldSource = (typeof PROFILE_FIELD_SOURCES)[number];

export const PROFILE_FIELD_STATUSES = ["unverified", "verified", "rejected", "superseded"] as const;
export type ProfileFieldStatus = (typeof PROFILE_FIELD_STATUSES)[number];

export const PROFILE_VERSION_STATUSES = ["draft", "verified", "superseded"] as const;
export type CustomerProfileVersionStatus = (typeof PROFILE_VERSION_STATUSES)[number];

export type CustomerProfileField = {
  field: string;
  value: string;
  source: ProfileFieldSource;
  status: ProfileFieldStatus;
  verifiedAt?: string;
  sourceDocumentId?: DocumentId;
};

export type CustomerProfileVersion = {
  profileVersionId: ProfileVersionId;
  customerId: CustomerId;
  version: number;
  status: CustomerProfileVersionStatus;
  fields: CustomerProfileField[];
  createdAt: string;
  createdBy: string;
  changeReason?: string;
  supersedesVersionId?: ProfileVersionId;
};

export type CreateCustomerProfileVersionInput = {
  profileVersionId: ProfileVersionId;
  customerId: CustomerId;
  fields: CustomerProfileField[];
  createdBy: string;
  createdAt: string;
  previous?: CustomerProfileVersion;
  status?: CustomerProfileVersionStatus;
  changeReason?: string;
};

export function validateCustomerProfileField(input: unknown): CustomerProfileField {
  const record = requireRecord(input, "Customer profile field");
  const field: CustomerProfileField = {
    field: requireString(record.field, "Profile field name"),
    value: requireString(record.value, "Profile field value"),
    source: requireEnum(record.source, PROFILE_FIELD_SOURCES, "Profile field source"),
    status: requireEnum(record.status, PROFILE_FIELD_STATUSES, "Profile field status"),
  };

  if (record.verifiedAt !== undefined) {
    field.verifiedAt = requireIsoDate(record.verifiedAt, "Profile field verifiedAt");
  }

  if (record.sourceDocumentId !== undefined) {
    field.sourceDocumentId = asDocumentId(
      requireString(record.sourceDocumentId, "Profile field source document ID"),
    );
  }

  return field;
}

export function createCustomerProfileVersion(
  input: CreateCustomerProfileVersionInput,
): CustomerProfileVersion {
  const record = requireRecord(input, "Customer profile version");
  const customerId = asCustomerId(requireString(record.customerId, "Customer ID"));
  const createdAt = requireIsoDate(record.createdAt, "Customer profile version createdAt");
  const previous = record.previous as CustomerProfileVersion | undefined;

  if (previous !== undefined && previous.customerId !== customerId) {
    throw new Error("Profile version customer ID must match the previous version.");
  }

  if (!Array.isArray(record.fields) || record.fields.length === 0) {
    throw new Error("Profile version fields are required.");
  }

  const fields = record.fields.map(validateCustomerProfileField);
  const fieldNames = new Set(fields.map((field) => field.field));

  if (fieldNames.size !== fields.length) {
    throw new Error("Duplicate profile field names are not allowed.");
  }

  const version = previous === undefined ? 1 : previous.version + 1;
  const profileVersion: CustomerProfileVersion = {
    profileVersionId: asProfileVersionId(
      requireString(record.profileVersionId, "Profile version ID"),
    ),
    customerId,
    version: requirePositiveInteger(version, "Profile version"),
    status: requireEnum(
      record.status ?? "draft",
      PROFILE_VERSION_STATUSES,
      "Profile version status",
    ),
    fields,
    createdAt,
    createdBy: requireString(record.createdBy, "Profile version createdBy"),
  };

  if (previous !== undefined) {
    profileVersion.supersedesVersionId = previous.profileVersionId;
  }

  if (record.changeReason !== undefined) {
    profileVersion.changeReason = requireString(record.changeReason, "Profile change reason");
  }

  return profileVersion;
}
