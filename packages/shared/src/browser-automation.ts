import {
  requireEnum,
  requireHex64,
  requireIsoDate,
  requireRecord,
  requireString,
} from "./domain-validation.js";
import { isUuid } from "./ids.js";
import type {
  IntegrationExecutionGateReason,
  IntegrationExecutionGateResult,
  IntegrationSpec,
} from "./integrations.js";

export const HUMAN_HANDOFF_TYPES = [
  "captcha",
  "otp_mfa",
  "login_required",
  "account_creation",
  "payment",
  "identity_verification",
  "terms_acceptance",
  "selector_drift",
  "unexpected_field",
  "manual_fallback",
] as const;
export type HumanHandoffType = (typeof HUMAN_HANDOFF_TYPES)[number];

export const HUMAN_HANDOFF_BLOCKER_TYPES = [
  "captcha",
  "otp_mfa",
  "login_required",
  "account_creation",
  "payment",
  "identity_verification",
  "terms_acceptance",
] as const;
export type HumanHandoffBlockerType = (typeof HUMAN_HANDOFF_BLOCKER_TYPES)[number];

export const HUMAN_HANDOFF_STATUSES = [
  "pending",
  "in_progress",
  "completed",
  "cancelled",
  "expired",
] as const;
export type HumanHandoffStatus = (typeof HUMAN_HANDOFF_STATUSES)[number];

export const HUMAN_HANDOFF_MODES = ["assisted_kiosk", "remote_handoff"] as const;
export type HumanHandoffMode = (typeof HUMAN_HANDOFF_MODES)[number];

export const HUMAN_HANDOFF_COMPLETION_ACTORS = ["customer", "staff", "system"] as const;
export type HumanHandoffCompletionActor = (typeof HUMAN_HANDOFF_COMPLETION_ACTORS)[number];

export const HUMAN_HANDOFF_MAX_TTL_SECONDS = 900;
export const HUMAN_HANDOFF_TOKEN_BYTES = 32;
export const HUMAN_HANDOFF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isValidHumanHandoffToken(value: unknown): value is string {
  return typeof value === "string" && HUMAN_HANDOFF_TOKEN_PATTERN.test(value);
}

export type HumanHandoffSession = {
  handoffId: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  jobId: string;
  handoffType: HumanHandoffType;
  mode: HumanHandoffMode;
  status: HumanHandoffStatus;
  reason: string;
  instructions?: string;
  expiresAt: string;
  completedAt?: string;
  completedByType?: HumanHandoffCompletionActor;
  completedByMemberId?: string;
  completedByCustomerUserId?: string;
  evidenceHash?: string;
  createdAt: string;
};

const HUMAN_HANDOFF_KEYS = new Set([
  "handoffId",
  "tenantId",
  "customerId",
  "applicationId",
  "jobId",
  "handoffType",
  "mode",
  "status",
  "reason",
  "instructions",
  "expiresAt",
  "completedAt",
  "completedByType",
  "completedByMemberId",
  "completedByCustomerUserId",
  "evidenceHash",
  "createdAt",
]);

function requireUuid(value: unknown, label: string): string {
  if (!isUuid(value)) {
    throw new Error(`${label} must be a UUID.`);
  }

  return value;
}

function optionalUuid(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  return requireUuid(value, label);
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

function rejectUnexpected(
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

export function validateHumanHandoffSession(input: unknown): HumanHandoffSession {
  const record = requireRecord(input, "Human handoff session");
  rejectUnexpected(record, HUMAN_HANDOFF_KEYS, "human handoff session");

  const status = requireEnum(record.status, HUMAN_HANDOFF_STATUSES, "Human handoff status");
  const createdAt = requireIsoDate(record.createdAt, "Human handoff createdAt");
  const expiresAt = requireIsoDate(record.expiresAt, "Human handoff expiresAt");

  if (Date.parse(expiresAt) <= Date.parse(createdAt)) {
    throw new Error("Human handoff expiresAt must be after createdAt.");
  }

  const session: HumanHandoffSession = {
    handoffId: requireUuid(record.handoffId, "Human handoff ID"),
    tenantId: requireUuid(record.tenantId, "Human handoff tenant ID"),
    customerId: requireUuid(record.customerId, "Human handoff customer ID"),
    applicationId: requireUuid(record.applicationId, "Human handoff application ID"),
    jobId: requireUuid(record.jobId, "Human handoff job ID"),
    handoffType: requireEnum(record.handoffType, HUMAN_HANDOFF_TYPES, "Human handoff type"),
    mode: requireEnum(record.mode, HUMAN_HANDOFF_MODES, "Human handoff mode"),
    status,
    reason: requireString(record.reason, "Human handoff reason").trim(),
    expiresAt,
    createdAt,
  };

  if (session.reason.length > 500) {
    throw new Error("Human handoff reason must be at most 500 characters.");
  }

  const instructions = optionalText(record.instructions, "Human handoff instructions", 500);
  if (instructions !== undefined) session.instructions = instructions;

  if (status === "completed") {
    if (record.completedAt === undefined || record.completedAt === null) {
      throw new Error("Completed human handoff requires completedAt.");
    }

    session.completedAt = requireIsoDate(record.completedAt, "Human handoff completedAt");
  } else if (record.completedAt !== undefined && record.completedAt !== null) {
    throw new Error("Only completed human handoffs may include completedAt.");
  }

  if (record.completedByType !== undefined && record.completedByType !== null) {
    session.completedByType = requireEnum(
      record.completedByType,
      HUMAN_HANDOFF_COMPLETION_ACTORS,
      "Human handoff completedByType",
    );
  }

  const completedByMemberId = optionalUuid(record.completedByMemberId, "Human handoff member ID");
  if (completedByMemberId !== undefined) session.completedByMemberId = completedByMemberId;

  const completedByCustomerUserId = optionalUuid(
    record.completedByCustomerUserId,
    "Human handoff customer user ID",
  );
  if (completedByCustomerUserId !== undefined) {
    session.completedByCustomerUserId = completedByCustomerUserId;
  }

  if (record.evidenceHash !== undefined && record.evidenceHash !== null) {
    session.evidenceHash = requireHex64(record.evidenceHash, "Human handoff evidence hash");
  }

  return session;
}

export type BrowserNavigationReason =
  | "invalid_url"
  | "non_https"
  | "credentials"
  | "blocked_host"
  | "domain_not_allowed"
  | "path_not_allowed";

export type BrowserNavigationDecision =
  | { allowed: true; url: string }
  | { allowed: false; reason: BrowserNavigationReason };

function patternMatchesPath(pathname: string, pattern: string, canonicalDomain: string): boolean {
  let patternPath = pattern;

  if (pattern.startsWith("https://")) {
    const prefix = `https://${canonicalDomain}`;

    if (!pattern.startsWith(prefix)) {
      return false;
    }

    patternPath = pattern.slice(prefix.length);
  }

  if (patternPath.endsWith("*")) {
    return pathname.startsWith(patternPath.slice(0, -1));
  }

  return pathname === patternPath;
}

function isBlockedBrowserHost(hostname: string): boolean {
  const host = hostname.toLowerCase();

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return true;
  }

  return host.includes(":") || host.startsWith("[");
}

export function isBrowserNavigationAllowed(
  spec: IntegrationSpec,
  input: string,
): BrowserNavigationDecision {
  let parsed: URL;

  try {
    parsed = new URL(input);
  } catch {
    return { allowed: false, reason: "invalid_url" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { allowed: false, reason: "invalid_url" };
  }

  if (parsed.protocol !== "https:") {
    return { allowed: false, reason: "non_https" };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { allowed: false, reason: "credentials" };
  }

  const hostname = parsed.hostname.toLowerCase();

  if (isBlockedBrowserHost(hostname)) {
    return { allowed: false, reason: "blocked_host" };
  }

  if (hostname !== spec.canonicalDomain.toLowerCase()) {
    return { allowed: false, reason: "domain_not_allowed" };
  }

  if (
    !spec.urlPatterns.some((pattern) =>
      patternMatchesPath(parsed.pathname, pattern, spec.canonicalDomain.toLowerCase()),
    )
  ) {
    return { allowed: false, reason: "path_not_allowed" };
  }

  return { allowed: true, url: parsed.toString() };
}

export const SUBMISSION_ATTEMPT_STATUSES = [
  "pending_authorization",
  "authorized",
  "external_started",
  "submitted",
  "failed",
  "cancelled",
  "needs_review",
] as const;
export type SubmissionAttemptStatus = (typeof SUBMISSION_ATTEMPT_STATUSES)[number];

export const SUBMISSION_FINAL_STATUSES = ["submitted", "failed", "cancelled"] as const;
export const SUBMISSION_UNCERTAIN_STATUSES = ["needs_review"] as const;

export const SUBMISSION_EVIDENCE_KEYS = [
  "receiptHash",
  "screenshotHashes",
  "pageUrlHash",
  "confirmationTextHash",
  "errorCode",
] as const;

export type SubmissionEvidence = {
  receiptHash?: string;
  screenshotHashes?: string[];
  pageUrlHash?: string;
  confirmationTextHash?: string;
  errorCode?: string;
};

const SUBMISSION_EVIDENCE_KEY_SET = new Set<string>(SUBMISSION_EVIDENCE_KEYS);
const ERROR_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export function validateSubmissionEvidence(input: unknown): SubmissionEvidence {
  const record = requireRecord(input, "Submission evidence");
  rejectUnexpected(record, SUBMISSION_EVIDENCE_KEY_SET, "submission evidence");

  const evidence: SubmissionEvidence = {};

  if (record.receiptHash !== undefined && record.receiptHash !== null) {
    evidence.receiptHash = requireHex64(record.receiptHash, "Submission receipt hash");
  }
  if (record.pageUrlHash !== undefined && record.pageUrlHash !== null) {
    evidence.pageUrlHash = requireHex64(record.pageUrlHash, "Submission page URL hash");
  }
  if (record.confirmationTextHash !== undefined && record.confirmationTextHash !== null) {
    evidence.confirmationTextHash = requireHex64(
      record.confirmationTextHash,
      "Submission confirmation text hash",
    );
  }
  if (record.screenshotHashes !== undefined && record.screenshotHashes !== null) {
    if (!Array.isArray(record.screenshotHashes) || record.screenshotHashes.length > 10) {
      throw new Error("Submission screenshot hashes must be an array of at most 10 hashes.");
    }

    evidence.screenshotHashes = record.screenshotHashes.map((value) =>
      requireHex64(value, "Submission screenshot hash"),
    );
  }
  if (record.errorCode !== undefined && record.errorCode !== null) {
    const errorCode = requireString(record.errorCode, "Submission evidence error code").trim();

    if (!ERROR_CODE_PATTERN.test(errorCode)) {
      throw new Error("Submission evidence error code is invalid.");
    }

    evidence.errorCode = errorCode;
  }

  return evidence;
}

export type SubmissionAuthorizationReason =
  | "allowed"
  | "invalid_idempotency_key"
  | "snapshot_hash_mismatch"
  | "external_submission_consent_required"
  | "approval_required"
  | "duplicate_submission"
  | Exclude<IntegrationExecutionGateReason, "allowed">;

export type SubmissionAuthorizationGateInput = {
  snapshotHashMatches: boolean;
  integrationGate: IntegrationExecutionGateResult;
  externalSubmissionConsent: boolean;
  approvalRequired: boolean;
  approvalGranted: boolean;
  duplicateSubmission: boolean;
  idempotencyKeyValid: boolean;
  attemptExistingStatus?: SubmissionAttemptStatus | null;
};

export type SubmissionAuthorizationGateResult =
  | { allowed: true; reason: "allowed"; resumeExisting: boolean }
  | { allowed: false; reason: Exclude<SubmissionAuthorizationReason, "allowed"> };

export function evaluateSubmissionAuthorizationGate(
  input: SubmissionAuthorizationGateInput,
): SubmissionAuthorizationGateResult {
  if (!input.idempotencyKeyValid) {
    return { allowed: false, reason: "invalid_idempotency_key" };
  }

  if (!input.snapshotHashMatches) {
    return { allowed: false, reason: "snapshot_hash_mismatch" };
  }

  if (!input.integrationGate.allowed) {
    return { allowed: false, reason: input.integrationGate.reason };
  }

  if (!input.externalSubmissionConsent) {
    return { allowed: false, reason: "external_submission_consent_required" };
  }

  if (input.approvalRequired && !input.approvalGranted) {
    return { allowed: false, reason: "approval_required" };
  }

  if (input.duplicateSubmission) {
    return { allowed: false, reason: "duplicate_submission" };
  }

  const existing = input.attemptExistingStatus;

  if (
    existing !== undefined &&
    existing !== null &&
    existing !== "failed" &&
    existing !== "cancelled"
  ) {
    if (existing === "authorized") {
      return { allowed: true, reason: "allowed", resumeExisting: true };
    }

    return { allowed: false, reason: "duplicate_submission" };
  }

  return { allowed: true, reason: "allowed", resumeExisting: false };
}
