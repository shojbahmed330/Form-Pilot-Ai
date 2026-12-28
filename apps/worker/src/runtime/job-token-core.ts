import { createHash } from "node:crypto";
import { decodeProtectedHeader, jwtVerify, type JWTVerifyGetKey } from "jose";
import type {
  ApprovalRole,
  JobApproval,
  JobScope,
  JobTokenClaims,
  JobType,
  WorkerPool,
} from "@formpilot/shared/job-token";
import {
  isAuthenticatedJobContext,
  type AuthenticatedJobContext,
} from "./authenticated-context.js";

export const JOB_TOKEN_VERSION = 2;
export const JOB_TOKEN_VERSION_V1 = 1;
export const JOB_TOKEN_ISSUER = "formpilot-api";
export const JOB_TOKEN_AUDIENCE = "formpilot-worker";
export const JOB_TOKEN_DEFAULT_TTL_SECONDS = 300;
export const JOB_TOKEN_MIN_TTL_SECONDS = 1;
export const JOB_TOKEN_MAX_TTL_SECONDS = 900;
export const JOB_TOKEN_CLOCK_SKEW_SECONDS = 30;

const JOB_TYPES: readonly JobType[] = ["ai_extract", "ai_map", "submit"];
const JOB_SCOPES: readonly JobScope[] = ["ai.extract", "ai.map", "submission.execute"];
const WORKER_POOLS: readonly WorkerPool[] = ["ai", "browser"];
const APPROVAL_ROLES: readonly ApprovalRole[] = ["internal_review", "customer"];

const JOB_TYPE_SCOPE: Record<JobType, JobScope> = {
  ai_extract: "ai.extract",
  ai_map: "ai.map",
  submit: "submission.execute",
};

const JOB_TYPE_POOL: Record<JobType, WorkerPool> = {
  ai_extract: "ai",
  ai_map: "ai",
  submit: "browser",
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;

export type JobTokenErrorCode =
  | "invalid_token"
  | "unsupported_algorithm"
  | "wrong_issuer"
  | "wrong_audience"
  | "expired"
  | "not_yet_valid"
  | "max_lifetime_exceeded"
  | "unknown_kid"
  | "invalid_claims"
  | "wrong_job_type"
  | "wrong_scope"
  | "wrong_worker_pool"
  | "wrong_worker"
  | "wrong_lease"
  | "wrong_job"
  | "invalid_context"
  | "missing_context"
  | "context_mismatch"
  | "authentication_unavailable"
  | "revoked"
  | "superseded"
  | "revocation_unavailable"
  | "replay"
  | "replay_unavailable";

export class JobTokenError extends Error {
  readonly code: JobTokenErrorCode;

  constructor(code: JobTokenErrorCode, message: string) {
    super(message);
    this.name = "JobTokenError";
    this.code = code;
  }
}

export type JobTokenVerificationContext = AuthenticatedJobContext;

export type TokenVerificationOptions = {
  now?: Date;
};

export type RevocationStatus = "active" | "revoked" | "superseded";

export type RevocationCheckInput = {
  jtiHash: string;
  jobId: string;
  authorizationVersion: number;
  expectedAuthorizationVersion: number;
  attempt: number;
  expiresAt: number;
};

/**
 * Revocation provider boundary.
 *
 * Production must provide a durable, shared implementation. The test provider
 * used in unit tests is not a production authorization source.
 */
export type RevocationProvider = {
  readonly kind: "test" | "durable";
  check(input: RevocationCheckInput): Promise<RevocationStatus>;
};

export type ReplayConsumption = "consumed" | "duplicate";

/**
 * Atomic insert-if-absent replay boundary.
 *
 * Production must provide a durable, shared implementation that persists
 * across restarts and is shared by every worker instance. Test-only
 * implementations live under `src/testing`.
 */
export type ReplayStore = {
  readonly kind: "test" | "durable";
  consume(jtiHash: string, expiresAt: number): Promise<ReplayConsumption>;
};

export type JobTokenVerifier = {
  verify(
    token: string,
    context: JobTokenVerificationContext,
    options?: TokenVerificationOptions,
  ): Promise<JobTokenClaims>;
};

export type JobTokenVerifierOptions = {
  jwks: JWTVerifyGetKey;
  replayStore?: ReplayStore;
  revocationProvider?: RevocationProvider;
  clockToleranceSeconds?: number;
  maxLifetimeSeconds?: number;
  providerTimeoutMs?: number;
};

export function createJobTokenVerifier(options: JobTokenVerifierOptions): JobTokenVerifier {
  const clockTolerance = options.clockToleranceSeconds ?? JOB_TOKEN_CLOCK_SKEW_SECONDS;
  const maxLifetime = options.maxLifetimeSeconds ?? JOB_TOKEN_MAX_TTL_SECONDS;
  const providerTimeoutMs = options.providerTimeoutMs ?? 1000;

  if (!Number.isInteger(clockTolerance) || clockTolerance < 0) {
    throw new Error("clockToleranceSeconds must be a non-negative integer.");
  }

  if (clockTolerance > JOB_TOKEN_CLOCK_SKEW_SECONDS) {
    throw new Error(
      `clockToleranceSeconds must not exceed ${JOB_TOKEN_CLOCK_SKEW_SECONDS} seconds.`,
    );
  }

  if (!Number.isInteger(maxLifetime) || maxLifetime < JOB_TOKEN_MIN_TTL_SECONDS) {
    throw new Error("maxLifetimeSeconds must be a positive integer.");
  }

  if (maxLifetime > JOB_TOKEN_MAX_TTL_SECONDS) {
    throw new Error(`maxLifetimeSeconds must not exceed ${JOB_TOKEN_MAX_TTL_SECONDS} seconds.`);
  }

  if (!Number.isInteger(providerTimeoutMs) || providerTimeoutMs < 1 || providerTimeoutMs > 5000) {
    throw new Error("providerTimeoutMs must be an integer between 1 and 5000.");
  }

  const replayStore = options.replayStore;

  if (replayStore === undefined) {
    throw new JobTokenError("replay_unavailable", "A replay store is required.");
  }

  if (replayStore.kind === "test") {
    throw new JobTokenError(
      "replay_unavailable",
      "The in-memory replay store is test-only; a durable replay store is required.",
    );
  }

  const revocationProvider = options.revocationProvider;

  if (revocationProvider === undefined) {
    throw new JobTokenError("revocation_unavailable", "A revocation provider is required.");
  }

  if (revocationProvider.kind === "test") {
    throw new JobTokenError(
      "revocation_unavailable",
      "The test revocation provider is test-only; a durable revocation provider is required.",
    );
  }

  return {
    async verify(token, context, verificationOptions = {}) {
      if (!isAuthenticatedJobContext(context)) {
        throw new JobTokenError(
          "authentication_unavailable",
          "Job context was not issued by the authenticated context boundary.",
        );
      }

      let protectedHeader: ReturnType<typeof decodeProtectedHeader>;

      try {
        protectedHeader = decodeProtectedHeader(token);
      } catch {
        throw new JobTokenError("invalid_token", "Job token is malformed.");
      }

      if (protectedHeader.alg !== "EdDSA") {
        throw new JobTokenError("unsupported_algorithm", "Job token must use EdDSA.");
      }

      if (protectedHeader.typ !== "JWT") {
        throw new JobTokenError("invalid_token", "Job token must use typ=JWT.");
      }

      if (typeof protectedHeader.kid !== "string" || protectedHeader.kid.length === 0) {
        throw new JobTokenError("unknown_kid", "Job token has no known key identifier.");
      }

      const currentDate = verificationOptions.now ?? new Date();

      if (!(currentDate instanceof Date) || !Number.isFinite(currentDate.getTime())) {
        throw new JobTokenError("invalid_context", "Job context now must be a valid Date.");
      }

      let payload: Record<string, unknown>;

      try {
        const result = await jwtVerify(token, options.jwks, {
          issuer: JOB_TOKEN_ISSUER,
          audience: JOB_TOKEN_AUDIENCE,
          algorithms: ["EdDSA"],
          clockTolerance,
          currentDate,
        });
        payload = result.payload as unknown as Record<string, unknown>;
      } catch (error) {
        throw mapJoseError(error);
      }

      const claims = validateClaims(payload);
      validateTiming(claims, currentDate, clockTolerance, maxLifetime);
      validateJobTypeClaims(claims);
      validateContext(claims, context);

      const jtiHash = createHash("sha256").update(claims.jti).digest("hex");
      await checkRevocation(
        revocationProvider,
        claims,
        context.authorizationVersion,
        jtiHash,
        providerTimeoutMs,
      );
      await consumeReplay(replayStore, jtiHash, claims.exp, providerTimeoutMs);

      return claims;
    },
  };
}

async function checkRevocation(
  provider: RevocationProvider,
  claims: JobTokenClaims,
  expectedAuthorizationVersion: number,
  jtiHash: string,
  timeoutMs: number,
): Promise<void> {
  let status: RevocationStatus;

  try {
    status = await withProviderTimeout(
      provider.check({
        jtiHash,
        jobId: claims.sub,
        authorizationVersion: claims.authorization_version,
        expectedAuthorizationVersion,
        attempt: claims.attempt,
        expiresAt: claims.exp,
      }),
      timeoutMs,
      "revocation_unavailable",
      "Revocation provider did not respond in time.",
    );
  } catch (error) {
    if (error instanceof JobTokenError) {
      throw error;
    }

    throw new JobTokenError("revocation_unavailable", "Revocation provider failed.");
  }

  if (status === "revoked") {
    throw new JobTokenError("revoked", "Job token has been revoked.");
  }

  if (status === "superseded") {
    throw new JobTokenError("superseded", "Job token has been superseded.");
  }

  if (status !== "active") {
    throw new JobTokenError(
      "revocation_unavailable",
      "Revocation provider returned an unknown status.",
    );
  }
}

async function consumeReplay(
  store: ReplayStore,
  jtiHash: string,
  expiresAt: number,
  timeoutMs: number,
): Promise<void> {
  let result: ReplayConsumption;

  try {
    result = await withProviderTimeout(
      store.consume(jtiHash, expiresAt),
      timeoutMs,
      "replay_unavailable",
      "Replay store did not respond in time.",
    );
  } catch (error) {
    if (error instanceof JobTokenError) {
      throw error;
    }

    throw new JobTokenError("replay_unavailable", "Replay store failed.");
  }

  if (result === "duplicate") {
    throw new JobTokenError("replay", "Job token has already been used.");
  }

  if (result !== "consumed") {
    throw new JobTokenError("replay_unavailable", "Replay store returned an unknown status.");
  }
}

async function withProviderTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  code: "revocation_unavailable" | "replay_unavailable",
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new JobTokenError(code, message)), timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function mapJoseError(error: unknown): JobTokenError {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";

  if (code === "ERR_JWT_EXPIRED") {
    return new JobTokenError("expired", "Job token has expired.");
  }

  if (code === "ERR_JWKS_NO_MATCHING_KEY") {
    return new JobTokenError("unknown_kid", "Job token key identifier is unknown.");
  }

  if (code === "ERR_JOSE_ALG_NOT_ALLOWED") {
    return new JobTokenError("unsupported_algorithm", "Job token algorithm is not allowed.");
  }

  if (code === "ERR_JWT_CLAIM_VALIDATION_FAILED") {
    const claim =
      typeof error === "object" && error !== null && "claim" in error
        ? String((error as { claim?: unknown }).claim)
        : "";

    if (claim === "iss") {
      return new JobTokenError("wrong_issuer", "Job token issuer is invalid.");
    }

    if (claim === "aud") {
      return new JobTokenError("wrong_audience", "Job token audience is invalid.");
    }

    if (claim === "nbf") {
      return new JobTokenError("not_yet_valid", "Job token is not yet valid.");
    }
  }

  return new JobTokenError("invalid_token", "Job token verification failed.");
}

function validateClaims(payload: Record<string, unknown>): JobTokenClaims {
  const iss = requireString(payload.iss, "iss");
  const aud = requireString(payload.aud, "aud");
  const sub = requireUuid(payload.sub, "sub");
  const jti = requireString(payload.jti, "jti");
  const iat = requireNumber(payload.iat, "iat");
  const nbf = requireNumber(payload.nbf, "nbf");
  const exp = requireNumber(payload.exp, "exp");
  const tokenVersion = requireNumber(payload.token_version, "token_version");
  const authorizationVersion = requirePositiveInteger(
    payload.authorization_version,
    "authorization_version",
  );
  const jobType = requireJobType(payload.job_type);
  const scope = requireJobScope(payload.scope);
  const workerPool = requireWorkerPool(payload.worker_pool);
  const attempt = requirePositiveInteger(payload.attempt, "attempt");
  const tenantId = requireUuid(payload.tenant_id, "tenant_id");
  const customerId = requireUuid(payload.customer_id, "customer_id");
  const applicationId = requireUuid(payload.application_id, "application_id");
  const workerId = requireString(payload.worker_id, "worker_id");
  const instanceId = requireString(payload.instance_id, "instance_id");
  const leaseId = requireString(payload.lease_id, "lease_id");

  if (tokenVersion !== JOB_TOKEN_VERSION) {
    throw new JobTokenError("invalid_claims", "Job token version is unsupported.");
  }

  const claims: JobTokenClaims = {
    iss,
    aud,
    sub,
    jti,
    iat,
    nbf,
    exp,
    token_version: tokenVersion,
    authorization_version: authorizationVersion,
    tenant_id: tenantId,
    customer_id: customerId,
    application_id: applicationId,
    job_type: jobType,
    scope,
    attempt,
    worker_id: workerId,
    instance_id: instanceId,
    lease_id: leaseId,
    worker_pool: workerPool,
  };

  if (payload.document_version_ids !== undefined) {
    // ai_extract may legitimately run without documents (profile-only mapping),
    // so an explicitly empty array is allowed for that job type.
    claims.document_version_ids = requireUuidArray(
      payload.document_version_ids,
      "document_version_ids",
      { allowEmpty: true },
    );
  }

  if (payload.form_template_version_id !== undefined) {
    claims.form_template_version_id = requireUuid(
      payload.form_template_version_id,
      "form_template_version_id",
    );
  }

  if (payload.snapshot_id !== undefined) {
    claims.snapshot_id = requireUuid(payload.snapshot_id, "snapshot_id");
  }

  if (payload.snapshot_hash !== undefined) {
    claims.snapshot_hash = requireSnapshotHash(payload.snapshot_hash);
  }

  if (payload.integration_id !== undefined) {
    claims.integration_id = requireUuid(payload.integration_id, "integration_id");
  }

  if (payload.approvals !== undefined) {
    claims.approvals = requireApprovals(payload.approvals);
  }

  return claims;
}

function validateTiming(
  claims: JobTokenClaims,
  now: Date,
  clockTolerance: number,
  maxLifetime: number,
): void {
  const nowSeconds = Math.floor(now.getTime() / 1000);

  if (claims.exp < nowSeconds - clockTolerance) {
    throw new JobTokenError("expired", "Job token has expired.");
  }

  if (claims.nbf > nowSeconds + clockTolerance || claims.iat > nowSeconds + clockTolerance) {
    throw new JobTokenError("not_yet_valid", "Job token is not yet valid.");
  }

  if (claims.exp <= claims.iat) {
    throw new JobTokenError("invalid_claims", "Job token lifetime is invalid.");
  }

  if (claims.exp - claims.iat < JOB_TOKEN_MIN_TTL_SECONDS) {
    throw new JobTokenError("invalid_claims", "Job token lifetime is below the minimum.");
  }

  if (claims.exp - claims.iat > maxLifetime) {
    throw new JobTokenError("max_lifetime_exceeded", "Job token lifetime exceeds the maximum.");
  }
}

function validateContext(claims: JobTokenClaims, context: JobTokenVerificationContext): void {
  assertContextUuid(context.jobId, "jobId");
  assertContextUuid(context.tenantId, "tenantId");
  assertContextUuid(context.customerId, "customerId");
  assertContextUuid(context.applicationId, "applicationId");
  assertContextString(context.workerId, "workerId");
  assertContextString(context.instanceId, "instanceId");
  assertContextString(context.leaseId, "leaseId");
  assertContextPositiveInteger(context.attempt, "attempt");

  if (context.authorizationVersion === undefined) {
    throw new JobTokenError("missing_context", "Job context authorizationVersion is required.");
  }

  assertContextPositiveInteger(context.authorizationVersion, "authorizationVersion");

  if (!JOB_TYPES.includes(context.jobType)) {
    throw new JobTokenError("invalid_context", "Job context jobType is invalid.");
  }

  if (!WORKER_POOLS.includes(context.workerPool)) {
    throw new JobTokenError("invalid_context", "Job context workerPool is invalid.");
  }

  if (claims.job_type !== context.jobType) {
    throw new JobTokenError("context_mismatch", "Job context job type does not match.");
  }

  if (claims.sub !== context.jobId) {
    throw new JobTokenError("context_mismatch", "Job context job ID does not match.");
  }

  if (claims.tenant_id !== context.tenantId) {
    throw new JobTokenError("context_mismatch", "Job context tenant ID does not match.");
  }

  if (claims.customer_id !== context.customerId) {
    throw new JobTokenError("context_mismatch", "Job context customer ID does not match.");
  }

  if (claims.application_id !== context.applicationId) {
    throw new JobTokenError("context_mismatch", "Job context application ID does not match.");
  }

  if (claims.worker_pool !== context.workerPool) {
    throw new JobTokenError("context_mismatch", "Job context worker pool does not match.");
  }

  if (claims.worker_id !== context.workerId) {
    throw new JobTokenError("context_mismatch", "Job context worker ID does not match.");
  }

  if (claims.instance_id !== context.instanceId) {
    throw new JobTokenError("context_mismatch", "Job context instance ID does not match.");
  }

  if (claims.lease_id !== context.leaseId) {
    throw new JobTokenError("context_mismatch", "Job context lease ID does not match.");
  }

  if (claims.attempt !== context.attempt) {
    throw new JobTokenError("context_mismatch", "Job context attempt does not match.");
  }

  if (claims.authorization_version !== context.authorizationVersion) {
    throw new JobTokenError(
      "context_mismatch",
      "Job context authorization version does not match.",
    );
  }

  if (claims.job_type === "submit") {
    validateSubmitContext(claims, context);
    return;
  }

  validateAiContext(claims, context);
}

function validateSubmitContext(claims: JobTokenClaims, context: JobTokenVerificationContext): void {
  if (context.documentVersionIds !== undefined || context.formTemplateVersionId !== undefined) {
    throw new JobTokenError("invalid_context", "Submit context contains AI-only fields.");
  }

  const snapshotId = requireContextValue(context.snapshotId, "snapshotId");
  const snapshotHash = requireContextValue(context.snapshotHash, "snapshotHash");
  const integrationId = requireContextValue(context.integrationId, "integrationId");
  const approvals = requireContextApprovals(context.approvals);

  assertContextUuid(snapshotId, "snapshotId");
  assertContextSnapshotHash(snapshotHash);
  assertContextUuid(integrationId, "integrationId");

  if (claims.snapshot_id !== snapshotId) {
    throw new JobTokenError("context_mismatch", "Job context snapshot ID does not match.");
  }

  if (claims.snapshot_hash !== snapshotHash) {
    throw new JobTokenError("context_mismatch", "Job context snapshot hash does not match.");
  }

  if (claims.integration_id !== integrationId) {
    throw new JobTokenError("context_mismatch", "Job context integration ID does not match.");
  }

  if (!approvalRecordsEqual(claims.approvals, approvals)) {
    throw new JobTokenError("context_mismatch", "Job context approvals do not match.");
  }
}

function validateAiContext(claims: JobTokenClaims, context: JobTokenVerificationContext): void {
  if (
    context.snapshotId !== undefined ||
    context.snapshotHash !== undefined ||
    context.integrationId !== undefined ||
    context.approvals !== undefined
  ) {
    throw new JobTokenError("invalid_context", "AI job context contains submission-only fields.");
  }

  if (claims.job_type === "ai_extract") {
    if (context.formTemplateVersionId !== undefined) {
      throw new JobTokenError("invalid_context", "AI extract context contains an ai_map field.");
    }

    const documentVersionIds = requireContextArray(
      context.documentVersionIds,
      "documentVersionIds",
      { allowEmpty: true },
    );
    assertContextUuidArray(documentVersionIds, "documentVersionIds");

    if (!arraysEqual(claims.document_version_ids, documentVersionIds)) {
      throw new JobTokenError("context_mismatch", "Job context document version IDs do not match.");
    }

    return;
  }

  const formTemplateVersionId = requireContextValue(
    context.formTemplateVersionId,
    "formTemplateVersionId",
  );
  assertContextUuid(formTemplateVersionId, "formTemplateVersionId");

  if (claims.form_template_version_id !== formTemplateVersionId) {
    throw new JobTokenError(
      "context_mismatch",
      "Job context form template version ID does not match.",
    );
  }

  if (context.documentVersionIds !== undefined) {
    assertContextUuidArray(context.documentVersionIds, "documentVersionIds");

    if (!arraysEqual(claims.document_version_ids, context.documentVersionIds)) {
      throw new JobTokenError("context_mismatch", "Job context document version IDs do not match.");
    }
  } else if (claims.document_version_ids !== undefined) {
    throw new JobTokenError("missing_context", "Job context is missing documentVersionIds.");
  }
}

function validateJobTypeClaims(claims: JobTokenClaims): void {
  if (claims.scope !== JOB_TYPE_SCOPE[claims.job_type]) {
    throw new JobTokenError("wrong_scope", "Job token scope does not match the job type.");
  }

  if (claims.worker_pool !== JOB_TYPE_POOL[claims.job_type]) {
    throw new JobTokenError("wrong_worker_pool", "Job token pool does not match the job type.");
  }

  if (claims.job_type === "ai_extract") {
    if (claims.document_version_ids === undefined) {
      throw new JobTokenError("invalid_claims", "Job token is missing document_version_ids.");
    }

    if (claims.form_template_version_id !== undefined) {
      throw new JobTokenError("invalid_claims", "ai_extract token contains an ai_map claim.");
    }

    rejectSubmissionClaims(claims);
    return;
  }

  if (claims.job_type === "ai_map") {
    requirePresent(claims.form_template_version_id, "form_template_version_id");
    if (claims.document_version_ids !== undefined && claims.document_version_ids.length === 0) {
      throw new JobTokenError(
        "invalid_claims",
        "Job token document_version_ids must be a non-empty array.",
      );
    }
    rejectSubmissionClaims(claims);
    return;
  }

  requirePresent(claims.snapshot_id, "snapshot_id");
  requirePresent(claims.snapshot_hash, "snapshot_hash");
  requirePresent(claims.integration_id, "integration_id");
  validateSubmitApprovals(claims);

  if (claims.document_version_ids !== undefined || claims.form_template_version_id !== undefined) {
    throw new JobTokenError("invalid_claims", "Submit token contains AI-only claims.");
  }
}

function validateSubmitApprovals(claims: JobTokenClaims): void {
  requirePresent(claims.approvals, "approvals");

  const approvals = claims.approvals as JobApproval[];

  if (new Set(approvals.map((approval) => approval.approvalId)).size !== 2) {
    throw new JobTokenError("invalid_claims", "approvalIds must be distinct.");
  }

  if (new Set(approvals.map((approval) => approval.approvalRequestId)).size !== 2) {
    throw new JobTokenError("invalid_claims", "approvalRequestIds must be distinct.");
  }

  if (approvals[0]?.role !== "internal_review" || approvals[1]?.role !== "customer") {
    throw new JobTokenError(
      "invalid_claims",
      "approvals must contain one internal_review followed by one customer record.",
    );
  }
}

function rejectSubmissionClaims(claims: JobTokenClaims): void {
  if (
    claims.snapshot_id !== undefined ||
    claims.snapshot_hash !== undefined ||
    claims.integration_id !== undefined ||
    claims.approvals !== undefined
  ) {
    throw new JobTokenError("invalid_claims", "AI token contains submission-only claims.");
  }
}

function requirePresent(value: unknown, field: string): void {
  if (value === undefined || (Array.isArray(value) && value.length === 0)) {
    throw new JobTokenError("invalid_claims", `Job token is missing ${field}.`);
  }
}

function requireContextValue<T>(value: T | undefined, field: string): T {
  if (value === undefined) {
    throw new JobTokenError("missing_context", `Job context is missing ${field}.`);
  }

  return value;
}

function requireContextArray(
  value: string[] | undefined,
  field: string,
  options: { exactLength?: number; allowEmpty?: boolean } = {},
): string[] {
  const array = requireContextValue(value, field);

  if (!Array.isArray(array) || (!options.allowEmpty && array.length === 0)) {
    throw new JobTokenError("invalid_context", `Job context ${field} must be a non-empty array.`);
  }

  if (options.exactLength !== undefined && array.length !== options.exactLength) {
    throw new JobTokenError(
      "invalid_context",
      `Job context ${field} must contain exactly ${options.exactLength} entries.`,
    );
  }

  return array;
}

function requireContextApprovals(value: JobApproval[] | undefined): JobApproval[] {
  const approvals = requireContextValue(value, "approvals");

  if (!Array.isArray(approvals) || approvals.length !== 2) {
    throw new JobTokenError(
      "invalid_context",
      "Job context approvals must contain exactly two records.",
    );
  }

  const records = approvals.map((entry, index) => {
    if (entry === null || typeof entry !== "object") {
      throw new JobTokenError(
        "invalid_context",
        `Job context approvals[${index}] must be an object.`,
      );
    }

    const record = entry as Record<string, unknown>;
    const approvalId = record.approvalId;
    const approvalRequestId = record.approvalRequestId;

    assertContextUuid(approvalId as string, `approvals[${index}].approvalId`);
    assertContextUuid(approvalRequestId as string, `approvals[${index}].approvalRequestId`);

    return {
      approvalId: approvalId as string,
      approvalRequestId: approvalRequestId as string,
      role: requireContextApprovalRole(record.role, `approvals[${index}].role`),
    };
  });

  if (new Set(records.map((record) => record.approvalId)).size !== 2) {
    throw new JobTokenError("invalid_context", "Job context approvalIds must be distinct.");
  }

  if (new Set(records.map((record) => record.approvalRequestId)).size !== 2) {
    throw new JobTokenError("invalid_context", "Job context approvalRequestIds must be distinct.");
  }

  if (records[0]?.role !== "internal_review" || records[1]?.role !== "customer") {
    throw new JobTokenError(
      "invalid_context",
      "Job context approvals must contain one internal_review followed by one customer record.",
    );
  }

  return records;
}

function requireContextApprovalRole(value: unknown, field: string): ApprovalRole {
  if (typeof value !== "string" || !APPROVAL_ROLES.includes(value as ApprovalRole)) {
    throw new JobTokenError("invalid_context", `Job context ${field} is invalid.`);
  }

  return value as ApprovalRole;
}

function assertContextUuid(value: string, field: string): void {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new JobTokenError("invalid_context", `Job context ${field} is not a UUID.`);
  }
}

function assertContextUuidArray(value: string[], field: string, exactLength?: number): void {
  if (exactLength !== undefined && value.length !== exactLength) {
    throw new JobTokenError(
      "invalid_context",
      `Job context ${field} must contain exactly ${exactLength} entries.`,
    );
  }

  for (const entry of value) {
    assertContextUuid(entry, field);
  }
}

function assertContextSnapshotHash(value: string): void {
  if (typeof value !== "string" || !SHA256_HEX_PATTERN.test(value)) {
    throw new JobTokenError(
      "invalid_context",
      "Job context snapshotHash must be 64 hex characters.",
    );
  }
}

function assertContextString(value: string, field: string): void {
  if (typeof value !== "string" || value.length === 0) {
    throw new JobTokenError("invalid_context", `Job context ${field} is invalid.`);
  }
}

function assertContextPositiveInteger(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new JobTokenError("invalid_context", `Job context ${field} is invalid.`);
  }
}

function arraysEqual<T>(left: readonly T[] | undefined, right: readonly T[] | undefined): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }

  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new JobTokenError("invalid_claims", `Job token ${field} is invalid.`);
  }

  return value;
}

function requireNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new JobTokenError("invalid_claims", `Job token ${field} is invalid.`);
  }

  return value;
}

function requirePositiveInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new JobTokenError("invalid_claims", `Job token ${field} is invalid.`);
  }

  return value;
}

function requireUuid(value: unknown, field: string): string {
  const stringValue = requireString(value, field);

  if (!UUID_PATTERN.test(stringValue)) {
    throw new JobTokenError("invalid_claims", `Job token ${field} is not a UUID.`);
  }

  return stringValue;
}

function requireUuidArray(
  value: unknown,
  field: string,
  options: { allowEmpty?: boolean } = {},
): string[] {
  if (!Array.isArray(value) || (!options.allowEmpty && value.length === 0)) {
    throw new JobTokenError("invalid_claims", `Job token ${field} must be a non-empty array.`);
  }

  return value.map((entry) => requireUuid(entry, field));
}

function requireApprovals(value: unknown): JobApproval[] {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new JobTokenError(
      "invalid_claims",
      "Job token approvals must contain exactly two records.",
    );
  }

  return value.map((entry, index) => {
    if (entry === null || typeof entry !== "object") {
      throw new JobTokenError("invalid_claims", `Job token approvals[${index}] must be an object.`);
    }

    const record = entry as Record<string, unknown>;

    return {
      approvalId: requireUuid(record.approvalId, `approvals[${index}].approvalId`),
      approvalRequestId: requireUuid(
        record.approvalRequestId,
        `approvals[${index}].approvalRequestId`,
      ),
      role: requireApprovalRole(record.role, `approvals[${index}].role`),
    };
  });
}

function requireApprovalRole(value: unknown, field: string): ApprovalRole {
  if (typeof value !== "string" || !APPROVAL_ROLES.includes(value as ApprovalRole)) {
    throw new JobTokenError("invalid_claims", `Job token ${field} is invalid.`);
  }

  return value as ApprovalRole;
}

function approvalRecordsEqual(
  left: readonly JobApproval[] | undefined,
  right: readonly JobApproval[] | undefined,
): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }

  return (
    left.length === right.length &&
    left.every((record, index) => {
      const other = right[index];

      return (
        other !== undefined &&
        record.approvalId === other.approvalId &&
        record.approvalRequestId === other.approvalRequestId &&
        record.role === other.role
      );
    })
  );
}

function requireSnapshotHash(value: unknown): string {
  const stringValue = requireString(value, "snapshot_hash");

  if (!SHA256_HEX_PATTERN.test(stringValue)) {
    throw new JobTokenError("invalid_claims", "Job token snapshot_hash must be 64 hex characters.");
  }

  return stringValue;
}

function requireJobType(value: unknown): JobType {
  if (typeof value !== "string" || !JOB_TYPES.includes(value as JobType)) {
    throw new JobTokenError("invalid_claims", "Job token job_type is invalid.");
  }

  return value as JobType;
}

function requireJobScope(value: unknown): JobScope {
  if (typeof value !== "string" || !JOB_SCOPES.includes(value as JobScope)) {
    throw new JobTokenError("invalid_claims", "Job token scope is invalid.");
  }

  return value as JobScope;
}

function requireWorkerPool(value: unknown): WorkerPool {
  if (typeof value !== "string" || !WORKER_POOLS.includes(value as WorkerPool)) {
    throw new JobTokenError("invalid_claims", "Job token worker_pool is invalid.");
  }

  return value as WorkerPool;
}
