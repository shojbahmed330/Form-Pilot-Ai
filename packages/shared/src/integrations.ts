import {
  requireBoolean,
  requireEnum,
  requireHex64,
  requireIsoDate,
  requirePositiveInteger,
  requireRecord,
  requireString,
} from "./domain-validation.js";
import { isUuid } from "./ids.js";

export const INTEGRATION_STATUSES = [
  "draft",
  "in_review",
  "approved",
  "prohibited",
  "disabled",
] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const INTEGRATION_TOS_STATUSES = ["unreviewed", "approved", "prohibited"] as const;
export type IntegrationTosStatus = (typeof INTEGRATION_TOS_STATUSES)[number];

export const INTEGRATION_RISK_TIERS = ["standard", "high"] as const;
export type IntegrationRiskTier = (typeof INTEGRATION_RISK_TIERS)[number];

export const INTEGRATION_AUTH_METHODS = [
  "public",
  "account_login",
  "oauth_sso",
  "account_creation_required",
  "manual_assisted",
] as const;
export type IntegrationAuthMethod = (typeof INTEGRATION_AUTH_METHODS)[number];

export const INTEGRATION_BLOCKER_TYPES = [
  "captcha",
  "otp_mfa",
  "payment",
  "identity_verification",
  "terms_acceptance",
  "login_required",
  "account_creation",
  "anti_bot",
] as const;
export type IntegrationBlockerType = (typeof INTEGRATION_BLOCKER_TYPES)[number];

export const INTEGRATION_REVISION_STATUSES = [
  "draft",
  "validated",
  "approved",
  "prohibited",
  "superseded",
] as const;
export type IntegrationRevisionStatus = (typeof INTEGRATION_REVISION_STATUSES)[number];

export const INTEGRATION_HEALTH_STATUSES = ["unknown", "passing", "failing"] as const;
export type IntegrationHealthStatus = (typeof INTEGRATION_HEALTH_STATUSES)[number];

export const INTEGRATION_FIELD_SOURCES = ["profile", "vault", "ai_extracted", "manual"] as const;
export type IntegrationFieldSource = (typeof INTEGRATION_FIELD_SOURCES)[number];

export const INTEGRATION_SELECTOR_KINDS = ["field", "submit", "success", "blocker"] as const;
export type IntegrationSelectorKind = (typeof INTEGRATION_SELECTOR_KINDS)[number];

export const INTEGRATION_RECEIPT_FORMATS = ["text", "reference", "pdf", "unknown"] as const;
export type IntegrationReceiptFormat = (typeof INTEGRATION_RECEIPT_FORMATS)[number];

export const INTEGRATION_KILL_SWITCH_SCOPES = ["global", "integration", "tenant"] as const;
export type IntegrationKillSwitchScope = (typeof INTEGRATION_KILL_SWITCH_SCOPES)[number];

export type IntegrationFieldMapEntry = {
  externalKey: string;
  label: string;
  semanticKey: string;
  source: IntegrationFieldSource;
  required: boolean;
  selector?: string;
  inputType?: string;
};

export type IntegrationBlocker = {
  type: IntegrationBlockerType;
  selector?: string;
  notes?: string;
};

export type IntegrationSuccessSignal = {
  selector: string;
  textPattern?: string;
  receiptFormat?: IntegrationReceiptFormat;
};

export type IntegrationSelectorCheck = {
  name: string;
  selector: string;
  required: boolean;
  kind: IntegrationSelectorKind;
};

export type IntegrationSpec = {
  canonicalDomain: string;
  canonicalUrl: string;
  displayName: string;
  institutionName?: string;
  programName?: string;
  urlPatterns: string[];
  fieldMap: IntegrationFieldMapEntry[];
  requirementRefs: string[];
  authMethod: IntegrationAuthMethod;
  blockers: IntegrationBlocker[];
  successSignal: IntegrationSuccessSignal;
  selectors: IntegrationSelectorCheck[];
  testTargetUrl: string;
  riskTier: IntegrationRiskTier;
  tosNotes?: string;
  rateLimitNotes?: string;
  knownFailureModes?: string[];
};

export type IntegrationRevision = {
  revisionId: string;
  integrationId: string;
  version: number;
  status: IntegrationRevisionStatus;
  spec: IntegrationSpec;
  specHash: string;
  createdAt: string;
  createdBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
};

export type IntegrationSpecDiffEntry = {
  path: string;
  before: string;
  after: string;
};

export type IntegrationExecutionGateReason =
  | "allowed"
  | "organization_inactive"
  | "integration_not_approved"
  | "tos_not_approved"
  | "canary_not_verified"
  | "canary_drift"
  | "revision_mismatch"
  | "kill_switch_active"
  | "tenant_not_enabled";

export type IntegrationKillSwitchState = {
  scope: IntegrationKillSwitchScope;
  active: boolean;
};

export type IntegrationExecutionGateInput = {
  integrationStatus: IntegrationStatus;
  tosStatus: IntegrationTosStatus;
  healthStatus: IntegrationHealthStatus;
  currentRevisionId: string | null;
  requestedRevisionId?: string | null;
  revisionStatus?: IntegrationRevisionStatus | null;
  tenantEnabled: boolean;
  enabledRevisionId?: string | null;
  killSwitches: readonly IntegrationKillSwitchState[];
  riskTier: IntegrationRiskTier;
  organizationActive?: boolean;
};

export type IntegrationExecutionGateResult =
  | {
      allowed: true;
      reason: "allowed";
      revisionId: string;
      requiresApproval: true;
      highRisk: boolean;
      requiresAssignedReviewer: boolean;
    }
  | {
      allowed: false;
      reason: Exclude<IntegrationExecutionGateReason, "allowed">;
      revisionId: string | null;
    };

const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EXTERNAL_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SEMANTIC_KEY_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;

const INTEGRATION_SPEC_KEYS = new Set([
  "canonicalDomain",
  "canonicalUrl",
  "displayName",
  "institutionName",
  "programName",
  "urlPatterns",
  "fieldMap",
  "requirementRefs",
  "authMethod",
  "blockers",
  "successSignal",
  "selectors",
  "testTargetUrl",
  "riskTier",
  "tosNotes",
  "rateLimitNotes",
  "knownFailureModes",
]);

const INTEGRATION_REVISION_KEYS = new Set([
  "revisionId",
  "integrationId",
  "version",
  "status",
  "spec",
  "specHash",
  "createdAt",
  "createdBy",
  "reviewedAt",
  "reviewNote",
]);

const FIELD_MAP_KEYS = new Set([
  "externalKey",
  "label",
  "semanticKey",
  "source",
  "required",
  "selector",
  "inputType",
]);

const BLOCKER_KEYS = new Set(["type", "selector", "notes"]);
const SUCCESS_SIGNAL_KEYS = new Set(["selector", "textPattern", "receiptFormat"]);
const SELECTOR_CHECK_KEYS = new Set(["name", "selector", "required", "kind"]);

function requireUuid(value: unknown, label: string): string {
  if (!isUuid(value)) {
    throw new Error(`${label} must be a UUID.`);
  }

  return value;
}

function optionalText(value: unknown, label: string, maxLength: number): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  const text = requireString(value, label).trim();

  if (text.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }

  return text;
}

function rejectUnexpectedFields(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new Error(`Unexpected ${label} field: ${key}.`);
    }
  }
}

function requireCanonicalDomain(value: unknown): string {
  const domain = requireString(value, "Integration canonical domain").trim();

  if (domain !== domain.toLowerCase() || !DOMAIN_PATTERN.test(domain)) {
    throw new Error("Integration canonical domain must be a lowercase hostname.");
  }

  return domain;
}

function requireHttpsUrlOnDomain(value: unknown, canonicalDomain: string, label: string): string {
  const raw = requireString(value, label).trim();
  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${label} must be an HTTPS URL on the canonical domain.`);
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.port.length > 0 ||
    parsed.hostname.toLowerCase() !== canonicalDomain
  ) {
    throw new Error(`${label} must be an HTTPS URL on the canonical domain.`);
  }

  return parsed.toString();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function validateUrlPatterns(input: unknown, canonicalDomain: string): string[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error("Integration URL patterns are required.");
  }

  const escapedDomain = escapeRegExp(canonicalDomain);
  const patternRegex = new RegExp(
    `^(?:https://${escapedDomain})?/[A-Za-z0-9._~!$&'()+,;=:@%/-]*\\*?$`,
  );
  const patterns = input.map((value) => {
    const pattern = requireString(value, "Integration URL pattern").trim();

    if (pattern.length > 300 || !patternRegex.test(pattern)) {
      throw new Error("Integration URL pattern is invalid.");
    }

    return pattern;
  });

  if (new Set(patterns).size !== patterns.length) {
    throw new Error("Duplicate integration URL patterns are not allowed.");
  }

  return patterns;
}

function validateFieldMap(input: unknown): IntegrationFieldMapEntry[] {
  if (!Array.isArray(input)) {
    throw new Error("Integration field map must be an array.");
  }

  const externalKeys = new Set<string>();

  return input.map((item) => {
    const record = requireRecord(item, "Integration field map entry");
    rejectUnexpectedFields(record, FIELD_MAP_KEYS, "integration field map entry");

    const externalKey = requireString(record.externalKey, "Field map external key").trim();
    if (!EXTERNAL_KEY_PATTERN.test(externalKey)) {
      throw new Error("Field map external key is invalid.");
    }

    if (externalKeys.has(externalKey)) {
      throw new Error("Duplicate field map external keys are not allowed.");
    }

    externalKeys.add(externalKey);

    const semanticKey = requireString(record.semanticKey, "Field map semantic key").trim();
    if (!SEMANTIC_KEY_PATTERN.test(semanticKey)) {
      throw new Error("Field map semantic key is invalid.");
    }

    const entry: IntegrationFieldMapEntry = {
      externalKey,
      label: requireString(record.label, "Field map label").trim(),
      semanticKey,
      source: requireEnum(record.source, INTEGRATION_FIELD_SOURCES, "Field map source"),
      required: requireBoolean(record.required, "Field map required"),
    };

    if (entry.label.length > 200) {
      throw new Error("Field map label must be at most 200 characters.");
    }

    const selector = optionalText(record.selector, "Field map selector", 300);
    if (selector !== undefined) {
      entry.selector = selector;
    }

    const inputType = optionalText(record.inputType, "Field map input type", 40);
    if (inputType !== undefined) {
      entry.inputType = inputType;
    }

    return entry;
  });
}

function validateRequirementRefs(input: unknown): string[] {
  if (!Array.isArray(input)) {
    throw new Error("Integration requirement refs must be an array.");
  }

  const refs = input.map((value) =>
    requireString(value, "Integration requirement reference").trim(),
  );

  if (refs.some((ref) => ref.length > 120)) {
    throw new Error("Integration requirement references must be at most 120 characters.");
  }

  if (new Set(refs).size !== refs.length) {
    throw new Error("Duplicate integration requirement references are not allowed.");
  }

  return refs;
}

function validateBlockers(input: unknown): IntegrationBlocker[] {
  if (!Array.isArray(input)) {
    throw new Error("Integration blockers must be an array.");
  }

  return input.map((item) => {
    const record = requireRecord(item, "Integration blocker");
    rejectUnexpectedFields(record, BLOCKER_KEYS, "integration blocker");

    const blocker: IntegrationBlocker = {
      type: requireEnum(record.type, INTEGRATION_BLOCKER_TYPES, "Integration blocker type"),
    };
    const selector = optionalText(record.selector, "Integration blocker selector", 300);
    if (selector !== undefined) {
      blocker.selector = selector;
    }

    const notes = optionalText(record.notes, "Integration blocker notes", 500);
    if (notes !== undefined) {
      blocker.notes = notes;
    }

    return blocker;
  });
}

function validateSuccessSignal(input: unknown): IntegrationSuccessSignal {
  const record = requireRecord(input, "Integration success signal");
  rejectUnexpectedFields(record, SUCCESS_SIGNAL_KEYS, "integration success signal");

  const successSignal: IntegrationSuccessSignal = {
    selector: requireString(record.selector, "Integration success signal selector").trim(),
  };

  if (successSignal.selector.length > 300) {
    throw new Error("Integration success signal selector must be at most 300 characters.");
  }

  const textPattern = optionalText(record.textPattern, "Integration success signal text", 300);
  if (textPattern !== undefined) {
    successSignal.textPattern = textPattern;
  }

  if (record.receiptFormat !== undefined && record.receiptFormat !== null) {
    successSignal.receiptFormat = requireEnum(
      record.receiptFormat,
      INTEGRATION_RECEIPT_FORMATS,
      "Integration receipt format",
    );
  }

  return successSignal;
}

function validateSelectors(input: unknown): IntegrationSelectorCheck[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error("Integration selectors are required.");
  }

  const names = new Set<string>();

  return input.map((item) => {
    const record = requireRecord(item, "Integration selector check");
    rejectUnexpectedFields(record, SELECTOR_CHECK_KEYS, "integration selector check");

    const name = requireString(record.name, "Integration selector check name").trim();
    if (name.length > 120) {
      throw new Error("Integration selector check name must be at most 120 characters.");
    }

    if (names.has(name)) {
      throw new Error("Duplicate integration selector check names are not allowed.");
    }

    names.add(name);

    const selector = requireString(record.selector, "Integration selector check selector").trim();
    if (selector.length > 300) {
      throw new Error("Integration selector check selector must be at most 300 characters.");
    }

    return {
      name,
      selector,
      required: requireBoolean(record.required, "Integration selector check required"),
      kind: requireEnum(record.kind, INTEGRATION_SELECTOR_KINDS, "Integration selector check kind"),
    };
  });
}

export function validateIntegrationSpec(input: unknown): IntegrationSpec {
  const record = requireRecord(input, "Integration spec");
  rejectUnexpectedFields(record, INTEGRATION_SPEC_KEYS, "integration spec");

  const canonicalDomain = requireCanonicalDomain(record.canonicalDomain);
  const canonicalUrl = requireHttpsUrlOnDomain(
    record.canonicalUrl,
    canonicalDomain,
    "Integration canonical URL",
  );
  const testTargetUrl = requireHttpsUrlOnDomain(
    record.testTargetUrl,
    canonicalDomain,
    "Integration test target URL",
  );

  const spec: IntegrationSpec = {
    canonicalDomain,
    canonicalUrl,
    displayName: requireString(record.displayName, "Integration display name").trim(),
    urlPatterns: validateUrlPatterns(record.urlPatterns, canonicalDomain),
    fieldMap: validateFieldMap(record.fieldMap),
    requirementRefs: validateRequirementRefs(record.requirementRefs),
    authMethod: requireEnum(record.authMethod, INTEGRATION_AUTH_METHODS, "Integration auth method"),
    blockers: validateBlockers(record.blockers),
    successSignal: validateSuccessSignal(record.successSignal),
    selectors: validateSelectors(record.selectors),
    testTargetUrl,
    riskTier: requireEnum(record.riskTier, INTEGRATION_RISK_TIERS, "Integration risk tier"),
  };

  if (spec.displayName.length > 200) {
    throw new Error("Integration display name must be at most 200 characters.");
  }

  const institutionName = optionalText(record.institutionName, "Integration institution name", 200);
  if (institutionName !== undefined) {
    spec.institutionName = institutionName;
  }

  const programName = optionalText(record.programName, "Integration program name", 200);
  if (programName !== undefined) {
    spec.programName = programName;
  }

  const tosNotes = optionalText(record.tosNotes, "Integration ToS notes", 2_000);
  if (tosNotes !== undefined) {
    spec.tosNotes = tosNotes;
  }

  const rateLimitNotes = optionalText(record.rateLimitNotes, "Integration rate limit notes", 1_000);
  if (rateLimitNotes !== undefined) {
    spec.rateLimitNotes = rateLimitNotes;
  }

  if (record.knownFailureModes !== undefined && record.knownFailureModes !== null) {
    if (!Array.isArray(record.knownFailureModes) || record.knownFailureModes.length > 20) {
      throw new Error("Integration known failure modes must be an array of at most 20 items.");
    }

    const failures = record.knownFailureModes.map((value) =>
      requireString(value, "Integration known failure mode").trim(),
    );

    if (failures.some((failure) => failure.length > 500)) {
      throw new Error("Integration known failure modes must be at most 500 characters each.");
    }

    spec.knownFailureModes = failures;
  }

  return spec;
}

export function validateIntegrationRevision(input: unknown): IntegrationRevision {
  const record = requireRecord(input, "Integration revision");
  rejectUnexpectedFields(record, INTEGRATION_REVISION_KEYS, "integration revision");

  const revision: IntegrationRevision = {
    revisionId: requireUuid(record.revisionId, "Integration revision ID"),
    integrationId: requireUuid(record.integrationId, "Integration ID"),
    version: requirePositiveInteger(record.version, "Integration revision version"),
    status: requireEnum(
      record.status,
      INTEGRATION_REVISION_STATUSES,
      "Integration revision status",
    ),
    spec: validateIntegrationSpec(record.spec),
    specHash: requireHex64(record.specHash, "Integration revision spec hash"),
    createdAt: requireIsoDate(record.createdAt, "Integration revision createdAt"),
  };

  const createdBy = optionalText(record.createdBy, "Integration revision createdBy", 200);
  if (createdBy !== undefined) {
    revision.createdBy = createdBy;
  }

  if (record.reviewedAt !== undefined && record.reviewedAt !== null) {
    revision.reviewedAt = requireIsoDate(record.reviewedAt, "Integration revision reviewedAt");
  }

  const reviewNote = optionalText(record.reviewNote, "Integration revision review note", 2_000);
  if (reviewNote !== undefined) {
    revision.reviewNote = reviewNote;
  }

  return revision;
}

function diffValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  return JSON.stringify(value ?? null);
}

export function diffIntegrationSpecs(
  previousInput: IntegrationSpec,
  nextInput: IntegrationSpec,
): IntegrationSpecDiffEntry[] {
  const previous = validateIntegrationSpec(previousInput);
  const next = validateIntegrationSpec(nextInput);
  const fields = [
    "canonicalDomain",
    "canonicalUrl",
    "displayName",
    "institutionName",
    "programName",
    "urlPatterns",
    "fieldMap",
    "requirementRefs",
    "authMethod",
    "blockers",
    "successSignal",
    "selectors",
    "testTargetUrl",
    "riskTier",
    "tosNotes",
    "rateLimitNotes",
    "knownFailureModes",
  ] as const;
  const diff: IntegrationSpecDiffEntry[] = [];

  for (const field of fields) {
    const before = diffValue(previous[field]);
    const after = diffValue(next[field]);

    if (before !== after) {
      diff.push({ path: field, before, after });
    }
  }

  return diff;
}

export function evaluateIntegrationExecutionGate(
  input: IntegrationExecutionGateInput,
): IntegrationExecutionGateResult {
  if (input.organizationActive === false) {
    return { allowed: false, reason: "organization_inactive", revisionId: null };
  }

  if (
    requireEnum(input.integrationStatus, INTEGRATION_STATUSES, "Integration status") !== "approved"
  ) {
    return { allowed: false, reason: "integration_not_approved", revisionId: null };
  }

  if (
    requireEnum(input.tosStatus, INTEGRATION_TOS_STATUSES, "Integration ToS status") !== "approved"
  ) {
    return { allowed: false, reason: "tos_not_approved", revisionId: null };
  }

  const healthStatus = requireEnum(
    input.healthStatus,
    INTEGRATION_HEALTH_STATUSES,
    "Integration health status",
  );

  if (healthStatus === "failing") {
    return { allowed: false, reason: "canary_drift", revisionId: null };
  }

  if (healthStatus !== "passing") {
    return { allowed: false, reason: "canary_not_verified", revisionId: null };
  }

  if (!Array.isArray(input.killSwitches)) {
    throw new Error("Integration kill switches must be an array.");
  }

  for (const killSwitch of input.killSwitches) {
    requireEnum(killSwitch.scope, INTEGRATION_KILL_SWITCH_SCOPES, "Integration kill switch scope");
    requireBoolean(killSwitch.active, "Integration kill switch active");

    if (killSwitch.active) {
      return { allowed: false, reason: "kill_switch_active", revisionId: null };
    }
  }

  const currentRevisionId = input.currentRevisionId;

  if (currentRevisionId === null || currentRevisionId.trim().length === 0) {
    return { allowed: false, reason: "revision_mismatch", revisionId: null };
  }

  const requestedRevisionId = input.requestedRevisionId ?? currentRevisionId;

  if (requestedRevisionId !== currentRevisionId) {
    return { allowed: false, reason: "revision_mismatch", revisionId: null };
  }

  if (
    input.revisionStatus !== undefined &&
    input.revisionStatus !== null &&
    input.revisionStatus !== "approved"
  ) {
    return { allowed: false, reason: "revision_mismatch", revisionId: null };
  }

  if (!input.tenantEnabled || input.enabledRevisionId !== currentRevisionId) {
    return input.tenantEnabled
      ? { allowed: false, reason: "revision_mismatch", revisionId: null }
      : { allowed: false, reason: "tenant_not_enabled", revisionId: null };
  }

  const riskTier = requireEnum(input.riskTier, INTEGRATION_RISK_TIERS, "Integration risk tier");
  const highRisk = riskTier === "high";

  return {
    allowed: true,
    reason: "allowed",
    revisionId: currentRevisionId,
    requiresApproval: true,
    highRisk,
    requiresAssignedReviewer: highRisk,
  };
}
