import { createHash } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import type {
  AuthenticatedJobContextData,
  JobClaim,
  Lease,
  WorkerIdentity,
} from "@formpilot/shared/jobs";
import type { JobTokenClaims, WorkerPool } from "@formpilot/shared/job-token";
import {
  encodeStoragePath,
  SupabaseRestClient,
  type SupabaseServerConfig,
} from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";
import type { JobTokenIssuer } from "./job-token-issuer.js";

export type AiWorkerServiceOptions = {
  supabase: SupabaseServerConfig;
  issuer: JobTokenIssuer;
  now?: () => Date;
  loadObject?: (input: {
    bucket: string;
    path: string;
  }) => Promise<{ bytes: Uint8Array; contentType?: string }>;
};

type AiJobType = "ai_extract" | "ai_map";

type AiJobRow = {
  id: string;
  tenant_id: string;
  customer_id: string;
  application_id: string;
  automation_job_id: string | null;
  job_type: string;
  status: string;
  idempotency_key: string;
  input_refs: Record<string, unknown>;
  output_refs: Record<string, unknown>;
  attempt: number;
  max_attempts: number;
  authorization_version: number;
  next_run_at: string;
  lease_id: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
};

export type AiPipelineResult = {
  provider: string;
  model: string;
  promptVersion: string;
  fields: Array<{ fieldKey: string; value: string; confidence: number }>;
  needsInput: string[];
  classification: Array<{ documentVersionId: string; label: string; confidence: number }>;
  tokenCount?: number;
  costCents?: number;
  outputSha256: string;
};

export type AiCompletionHandler = (input: {
  tenantId: string;
  customerId: string;
  applicationId: string;
  automationJobId: string;
  aiJobId: string;
  nextStatus: "ready_for_submission" | "awaiting_clarification";
}) => Promise<void>;

const SAFE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const DEFAULT_LEASE_MS = 120_000;
const AI_SCOPES = new Set(["ai.extract", "ai.map"]);

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeErrorCode(value: unknown, fallback: string): string {
  if (typeof value === "string" && SAFE_CODE_PATTERN.test(value.trim())) {
    return value.trim();
  }
  return fallback;
}

function parseAiJobRow(value: unknown): AiJobRow | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.tenant_id !== "string" ||
    typeof value.customer_id !== "string" ||
    typeof value.application_id !== "string" ||
    typeof value.job_type !== "string" ||
    typeof value.status !== "string" ||
    typeof value.idempotency_key !== "string" ||
    typeof value.attempt !== "number" ||
    typeof value.max_attempts !== "number" ||
    typeof value.authorization_version !== "number" ||
    typeof value.next_run_at !== "string"
  ) {
    return null;
  }
  if (value.job_type !== "ai_extract" && value.job_type !== "ai_map") return null;
  if (!isRecord(value.input_refs) || !isRecord(value.output_refs)) return null;
  return {
    id: value.id,
    tenant_id: value.tenant_id,
    customer_id: value.customer_id,
    application_id: value.application_id,
    automation_job_id: typeof value.automation_job_id === "string" ? value.automation_job_id : null,
    job_type: value.job_type,
    status: value.status,
    idempotency_key: value.idempotency_key,
    input_refs: value.input_refs,
    output_refs: value.output_refs,
    attempt: value.attempt,
    max_attempts: value.max_attempts,
    authorization_version: value.authorization_version,
    next_run_at: value.next_run_at,
    lease_id: typeof value.lease_id === "string" ? value.lease_id : null,
    lease_owner: typeof value.lease_owner === "string" ? value.lease_owner : null,
    lease_expires_at: typeof value.lease_expires_at === "string" ? value.lease_expires_at : null,
    error_code: typeof value.error_code === "string" ? value.error_code : null,
    created_at: typeof value.created_at === "string" ? value.created_at : new Date(0).toISOString(),
    updated_at: typeof value.updated_at === "string" ? value.updated_at : new Date(0).toISOString(),
    started_at: typeof value.started_at === "string" ? value.started_at : null,
    finished_at: typeof value.finished_at === "string" ? value.finished_at : null,
  };
}

function parseLease(leaseInput: Lease): Lease {
  if (!isRecord(leaseInput)) {
    throw new ApiError("validation_error", "Worker lease is invalid.");
  }
  if (
    typeof leaseInput.leaseId !== "string" ||
    typeof leaseInput.jobId !== "string" ||
    typeof leaseInput.workerId !== "string" ||
    typeof leaseInput.instanceId !== "string" ||
    typeof leaseInput.attempt !== "number" ||
    typeof leaseInput.expiresAt !== "string"
  ) {
    throw new ApiError("validation_error", "Worker lease is invalid.");
  }
  return leaseInput;
}

function stringArray(value: unknown, pattern?: RegExp): string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length === 0) continue;
    if (pattern !== undefined && !pattern.test(trimmed)) continue;
    items.push(trimmed);
  }
  return items;
}

function extractAiInputFields(inputRefs: Record<string, unknown>): {
  documentVersionIds: string[];
  formTemplateVersionId: string | undefined;
} {
  const documentVersionIds = stringArray(inputRefs.documentVersionIds).filter(isUuid).slice(0, 20);
  const formTemplateVersionId =
    typeof inputRefs.formTemplateVersionId === "string" && isUuid(inputRefs.formTemplateVersionId)
      ? inputRefs.formTemplateVersionId
      : undefined;
  return { documentVersionIds, formTemplateVersionId };
}

function normalizeApplicationFieldKey(key: string): string {
  const normalized = key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return /^[a-z][a-z0-9_]{0,63}$/.test(normalized) ? normalized : "";
}

function parsePipelineResult(value: unknown): AiPipelineResult {
  if (!isRecord(value)) {
    throw new ApiError("validation_error", "AI worker result is invalid.");
  }
  const provider = typeof value.provider === "string" ? value.provider.trim() : "";
  const model = typeof value.model === "string" ? value.model.trim() : "";
  const promptVersion = typeof value.promptVersion === "string" ? value.promptVersion.trim() : "";
  if (
    provider.length === 0 ||
    provider.length > 64 ||
    model.length === 0 ||
    model.length > 200 ||
    promptVersion.length === 0 ||
    promptVersion.length > 120 ||
    !Array.isArray(value.fields) ||
    value.fields.length > 200 ||
    !Array.isArray(value.needsInput) ||
    value.needsInput.length > 200 ||
    !Array.isArray(value.classification) ||
    value.classification.length > 20
  ) {
    throw new ApiError("validation_error", "AI worker result is invalid.");
  }
  const fields: AiPipelineResult["fields"] = [];
  for (const raw of value.fields) {
    if (!isRecord(raw))
      throw new ApiError("validation_error", "AI worker result fields are invalid.");
    if (typeof raw.fieldKey !== "string" || typeof raw.value !== "string") {
      throw new ApiError("validation_error", "AI worker result fields are invalid.");
    }
    const fieldKey = normalizeApplicationFieldKey(raw.fieldKey);
    const fieldValue = raw.value.trim();
    if (
      fieldKey.length === 0 ||
      fieldValue.length === 0 ||
      fieldValue.length > 2000 ||
      (typeof raw.confidence === "number" && (raw.confidence < 0 || raw.confidence > 1))
    ) {
      throw new ApiError("validation_error", "AI worker result fields are invalid.");
    }
    fields.push({
      fieldKey,
      value: fieldValue,
      confidence: typeof raw.confidence === "number" ? raw.confidence : 0,
    });
  }
  const needsInput: string[] = [];
  for (const raw of value.needsInput) {
    if (typeof raw !== "string" || raw.trim().length === 0 || raw.trim().length > 64) {
      throw new ApiError("validation_error", "AI worker needsInput is invalid.");
    }
    needsInput.push(raw.trim());
  }
  const classification: AiPipelineResult["classification"] = [];
  for (const raw of value.classification) {
    if (
      !isRecord(raw) ||
      typeof raw.documentVersionId !== "string" ||
      !isUuid(raw.documentVersionId) ||
      typeof raw.label !== "string" ||
      raw.label.trim().length === 0 ||
      raw.label.length > 64 ||
      typeof raw.confidence !== "number" ||
      raw.confidence < 0 ||
      raw.confidence > 1
    ) {
      throw new ApiError("validation_error", "AI worker classification is invalid.");
    }
    classification.push({
      documentVersionId: raw.documentVersionId,
      label: raw.label.trim(),
      confidence: raw.confidence,
    });
  }
  const tokenCount = value.tokenCount;
  if (
    tokenCount !== undefined &&
    (typeof tokenCount !== "number" || !Number.isInteger(tokenCount) || tokenCount < 0)
  ) {
    throw new ApiError("validation_error", "AI worker token count is invalid.");
  }
  const costCents = value.costCents;
  if (
    costCents !== undefined &&
    (typeof costCents !== "number" || !Number.isInteger(costCents) || costCents < 0)
  ) {
    throw new ApiError("validation_error", "AI worker cost is invalid.");
  }
  if (typeof value.outputSha256 !== "string" || !SHA256_HEX_PATTERN.test(value.outputSha256)) {
    throw new ApiError("validation_error", "AI worker output hash is invalid.");
  }
  return {
    provider,
    model,
    promptVersion,
    fields,
    needsInput,
    classification,
    ...(tokenCount === undefined ? {} : { tokenCount }),
    ...(costCents === undefined ? {} : { costCents }),
    outputSha256: value.outputSha256,
  };
}

export class AiWorkerService {
  private readonly client: SupabaseRestClient;
  private readonly issuer: JobTokenIssuer;
  private readonly now: () => Date;
  private readonly loadObjectImpl?: AiWorkerServiceOptions["loadObject"];
  private completionHandler: AiCompletionHandler | undefined;

  constructor(options: AiWorkerServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.issuer = options.issuer;
    this.now = options.now ?? (() => new Date());
    if (options.loadObject !== undefined) {
      this.loadObjectImpl = options.loadObject;
    }
  }

  setCompletionHandler(handler: AiCompletionHandler | undefined): void {
    this.completionHandler = handler;
  }

  async claim(worker: WorkerIdentity): Promise<{ claim: JobClaim; jobToken: string } | null> {
    if (worker.pool !== "ai") {
      throw new ApiError("forbidden", "AI worker claim requires the ai pool.");
    }
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/ai_worker_job_claim", {
        method: "POST",
        body: JSON.stringify({
          p_worker_id: worker.workerId,
          p_lease_ms: DEFAULT_LEASE_MS,
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "AI worker job claim is unavailable.");
    }
    if (raw === null || raw === undefined) return null;
    const row = parseAiJobRow(raw);
    if (
      row === null ||
      row.status !== "leased" ||
      row.lease_id === null ||
      row.lease_owner !== worker.workerId ||
      row.lease_expires_at === null
    ) {
      throw new ApiError("dependency_unavailable", "Claimed AI worker job payload was invalid.");
    }
    const jobType = row.job_type as AiJobType;
    const scope = jobType === "ai_extract" ? "ai.extract" : "ai.map";
    const pool: WorkerPool = "ai";
    const { documentVersionIds, formTemplateVersionId } = extractAiInputFields(row.input_refs);
    // ai_extract always carries documentVersionIds (possibly empty for a
    // profile-only mapping job); ai_map keeps it optional/non-empty.
    const includeDocumentVersionIds = jobType === "ai_extract" || documentVersionIds.length > 0;
    const issued = this.issuer.sign({
      jobId: row.id,
      tenantId: row.tenant_id,
      customerId: row.customer_id,
      applicationId: row.application_id,
      jobType,
      scope,
      workerPool: pool,
      attempt: row.attempt,
      authorizationVersion: row.authorization_version,
      workerId: worker.workerId,
      instanceId: worker.instanceId,
      leaseId: row.lease_id,
      ...(includeDocumentVersionIds ? { documentVersionIds } : {}),
      ...(formTemplateVersionId === undefined ? {} : { formTemplateVersionId }),
    });
    const claim: JobClaim = {
      jobId: row.id,
      tenantId: row.tenant_id,
      customerId: row.customer_id,
      applicationId: row.application_id,
      jobType,
      attempt: row.attempt,
      authorizationVersion: row.authorization_version,
      workerPool: pool,
      workerId: worker.workerId,
      instanceId: worker.instanceId,
      leaseId: row.lease_id,
      idempotencyKey: row.idempotency_key,
      expiresAt: row.lease_expires_at,
      ...(includeDocumentVersionIds ? { documentVersionIds } : {}),
      ...(formTemplateVersionId === undefined ? {} : { formTemplateVersionId }),
    };
    return { claim, jobToken: issued.token };
  }

  async loadContext(input: {
    jobId: string;
    tenantId: string;
    workerId: string;
    instanceId: string;
    leaseId: string;
  }): Promise<AuthenticatedJobContextData> {
    if (
      !isUuid(input.jobId) ||
      !isUuid(input.tenantId) ||
      !isUuid(input.leaseId) ||
      input.workerId.trim().length === 0 ||
      input.instanceId.trim().length === 0
    ) {
      throw new ApiError("validation_error", "AI worker context request is invalid.");
    }
    let rows: unknown[];
    try {
      rows = await this.client.json<unknown[]>(
        `/rest/v1/ai_worker_jobs?${query({
          id: `eq.${input.jobId}`,
          tenant_id: `eq.${input.tenantId}`,
          lease_id: `eq.${input.leaseId}`,
          lease_owner: `eq.${input.workerId}`,
          select: "*",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "AI worker context is unavailable.");
    }
    const row = parseAiJobRow(rows[0]);
    if (
      row === null ||
      row.status !== "leased" ||
      row.lease_expires_at === null ||
      Date.parse(row.lease_expires_at) <= this.now().getTime()
    ) {
      throw new ApiError("conflict", "AI worker job lease is invalid or expired.");
    }
    const jobType = row.job_type as AiJobType;
    const { documentVersionIds, formTemplateVersionId } = extractAiInputFields(row.input_refs);
    const includeDocumentVersionIds = jobType === "ai_extract" || documentVersionIds.length > 0;
    return {
      jobId: row.id,
      tenantId: row.tenant_id,
      customerId: row.customer_id,
      applicationId: row.application_id,
      jobType,
      attempt: row.attempt,
      authorizationVersion: row.authorization_version,
      workerPool: "ai",
      workerId: input.workerId,
      instanceId: input.instanceId,
      leaseId: input.leaseId,
      ...(includeDocumentVersionIds ? { documentVersionIds } : {}),
      ...(formTemplateVersionId === undefined ? {} : { formTemplateVersionId }),
    };
  }

  async heartbeat(leaseInput: Lease): Promise<Lease> {
    const lease = parseLease(leaseInput);
    if (!isUuid(lease.jobId) || !isUuid(lease.leaseId)) {
      throw new ApiError("validation_error", "AI worker lease is invalid.");
    }
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/ai_worker_job_heartbeat", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: lease.jobId,
          p_lease_id: lease.leaseId,
          p_worker_id: lease.workerId,
          p_lease_ms: DEFAULT_LEASE_MS,
        }),
      });
    } catch {
      throw new ApiError("conflict", "AI worker lease could not be renewed.");
    }
    const row = parseAiJobRow(raw);
    if (
      row === null ||
      row.id !== lease.jobId ||
      row.lease_id !== lease.leaseId ||
      row.lease_owner !== lease.workerId ||
      row.lease_expires_at === null
    ) {
      throw new ApiError("conflict", "AI worker lease could not be renewed.");
    }
    return { ...lease, attempt: row.attempt, expiresAt: row.lease_expires_at };
  }

  async loadInputs(claims: JobTokenClaims): Promise<Record<string, unknown>> {
    this.assertAiClaims(claims);
    let rows: unknown[];
    try {
      rows = await this.client.json<unknown[]>(
        `/rest/v1/ai_worker_jobs?${query({
          id: `eq.${claims.sub}`,
          tenant_id: `eq.${claims.tenant_id}`,
          customer_id: `eq.${claims.customer_id}`,
          application_id: `eq.${claims.application_id}`,
          select: "input_refs",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "AI worker inputs are unavailable.");
    }
    const row = rows[0];
    if (!isRecord(row) || !isRecord(row.input_refs)) {
      throw new ApiError("conflict", "AI worker input payload was invalid.");
    }
    return row.input_refs;
  }

  async checkConsent(
    claims: JobTokenClaims,
    input: {
      tenantId: unknown;
      customerId: unknown;
      purpose: unknown;
      policyVersionId?: unknown;
    },
  ): Promise<{ allowed: boolean; reason: string; consentId?: string; policyVersionId?: string }> {
    this.assertAiClaims(claims);
    if (
      input.tenantId !== claims.tenant_id ||
      input.customerId !== claims.customer_id ||
      typeof input.purpose !== "string" ||
      !["ai_extraction", "ai_form_filling"].includes(input.purpose)
    ) {
      throw new ApiError("forbidden", "AI consent check is not authorized for this job.");
    }
    const policyVersionId =
      typeof input.policyVersionId === "string" && isUuid(input.policyVersionId)
        ? input.policyVersionId
        : null;
    let response: Record<string, unknown>;
    try {
      response = await this.client.json<Record<string, unknown>>("/rest/v1/rpc/consent_check", {
        method: "POST",
        body: JSON.stringify({
          p_tenant_id: claims.tenant_id,
          p_customer_id: claims.customer_id,
          p_purpose: input.purpose,
          p_policy_version_id: policyVersionId,
          p_now: this.now().toISOString(),
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "AI consent check is unavailable.");
    }
    if (!isRecord(response) || typeof response.allowed !== "boolean") {
      throw new ApiError("dependency_unavailable", "AI consent response was invalid.");
    }
    return {
      allowed: response.allowed,
      reason: typeof response.reason === "string" ? response.reason : "unknown",
      ...(typeof response.consent_id === "string" && isUuid(response.consent_id)
        ? { consentId: response.consent_id }
        : {}),
      ...(typeof response.policy_version_id === "string" && isUuid(response.policy_version_id)
        ? { policyVersionId: response.policy_version_id }
        : {}),
    };
  }

  async loadDocument(
    claims: JobTokenClaims,
    documentVersionId: string,
  ): Promise<{
    bytes: Buffer;
    mimeType:
      | "application/pdf"
      | "image/jpeg"
      | "image/png"
      | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }> {
    this.assertAiClaims(claims);
    if (
      !isUuid(documentVersionId) ||
      claims.document_version_ids === undefined ||
      !claims.document_version_ids.includes(documentVersionId)
    ) {
      throw new ApiError("forbidden", "Job token does not authorize document access.");
    }
    let rows: Array<{
      id: string;
      customer_id: string;
      scan_status: string;
      mime_type: string;
      size_bytes: number | string;
      clean_storage_bucket: string | null;
      clean_storage_path: string | null;
    }>;
    try {
      rows = await this.client.json(
        `/rest/v1/customer_document_versions?${query({
          id: `eq.${documentVersionId}`,
          customer_id: `eq.${claims.customer_id}`,
          select:
            "id,customer_id,scan_status,mime_type,size_bytes,clean_storage_bucket,clean_storage_path",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "AI document metadata is unavailable.");
    }
    const version = rows[0];
    if (
      version === undefined ||
      version.scan_status !== "clean" ||
      version.clean_storage_bucket === null ||
      version.clean_storage_path === null ||
      version.clean_storage_bucket.trim().length === 0 ||
      version.clean_storage_path.trim().length === 0 ||
      (version.mime_type !== "application/pdf" &&
        version.mime_type !== "image/jpeg" &&
        version.mime_type !== "image/png" &&
        version.mime_type !==
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    ) {
      throw new ApiError("forbidden", "Document is not available for AI processing.");
    }
    let buffer: Buffer;
    if (this.loadObjectImpl !== undefined) {
      try {
        const loaded = await this.loadObjectImpl({
          bucket: version.clean_storage_bucket,
          path: version.clean_storage_path,
        });
        buffer = Buffer.from(loaded.bytes);
      } catch {
        throw new ApiError("dependency_unavailable", "AI document bytes are unavailable.");
      }
    } else {
      let response: Response;
      try {
        response = await this.client.request(
          `/storage/v1/object/${encodeURIComponent(version.clean_storage_bucket)}/${encodeStoragePath(
            version.clean_storage_path,
          )}`,
          { method: "GET", headers: { Accept: "*/*" } },
        );
      } catch {
        throw new ApiError("dependency_unavailable", "AI document bytes are unavailable.");
      }
      buffer = Buffer.from(await response.arrayBuffer());
    }
    if (buffer.length === 0 || buffer.length > 52_428_800) {
      throw new ApiError("conflict", "Document bytes are outside allowed limits.");
    }
    return { bytes: buffer, mimeType: version.mime_type };
  }

  async recordAudit(claims: JobTokenClaims, input: unknown): Promise<void> {
    this.assertAiClaims(claims);
    if (!isRecord(input)) {
      throw new ApiError("validation_error", "AI audit record is invalid.");
    }
    const purpose = input.purpose;
    const status = input.status;
    const provider = typeof input.provider === "string" ? input.provider.trim() : "";
    const model = typeof input.model === "string" ? input.model.trim() : "";
    const promptVersion = typeof input.promptVersion === "string" ? input.promptVersion.trim() : "";
    const workerId = typeof input.workerId === "string" ? input.workerId.trim() : "";
    const consentId = typeof input.consentId === "string" ? input.consentId : "";
    const inputRefs = input.inputRefs;
    if (
      (purpose !== "extract" && purpose !== "map") ||
      (status !== "succeeded" && status !== "failed" && status !== "rejected") ||
      provider.length === 0 ||
      model.length === 0 ||
      promptVersion.length === 0 ||
      workerId.length === 0 ||
      !isUuid(consentId) ||
      !isRecord(inputRefs) ||
      typeof inputRefs.inputSha256 !== "string" ||
      !SHA256_HEX_PATTERN.test(inputRefs.inputSha256)
    ) {
      throw new ApiError("validation_error", "AI audit record is invalid.");
    }
    const pInputRefs: Record<string, unknown> = { input_sha256: inputRefs.inputSha256 };
    const documentVersionIds = stringArray(inputRefs.documentVersionIds).filter(isUuid);
    if (documentVersionIds.length > 0) pInputRefs.document_version_ids = documentVersionIds;
    if (typeof inputRefs.requirementSetId === "string" && isUuid(inputRefs.requirementSetId)) {
      pInputRefs.requirement_set_id = inputRefs.requirementSetId;
    }
    if (
      typeof inputRefs.formTemplateVersionId === "string" &&
      isUuid(inputRefs.formTemplateVersionId)
    ) {
      pInputRefs.form_template_version_id = inputRefs.formTemplateVersionId;
    }
    const outputSha256 =
      typeof input.outputSha256 === "string" && SHA256_HEX_PATTERN.test(input.outputSha256)
        ? input.outputSha256
        : null;
    const durationMs =
      typeof input.durationMs === "number" &&
      Number.isFinite(input.durationMs) &&
      input.durationMs >= 0
        ? Math.round(input.durationMs)
        : null;
    const toInt = (value: unknown): number | null =>
      typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
    try {
      await this.client.json("/rest/v1/rpc/ai_run_record", {
        method: "POST",
        body: JSON.stringify({
          p_tenant_id: claims.tenant_id,
          p_customer_id: claims.customer_id,
          p_application_id: claims.application_id,
          p_job_id: claims.sub,
          p_purpose: purpose,
          p_provider: provider,
          p_model: model,
          p_prompt_version: promptVersion,
          p_input_refs: pInputRefs,
          p_output_sha256: outputSha256,
          p_status: status,
          p_consent_id: consentId,
          p_worker_id: workerId,
          p_token_count: toInt(input.tokenCount),
          p_cost_cents: toInt(input.costCents),
          p_duration_ms: durationMs,
          p_error_code:
            typeof input.errorCode === "string"
              ? safeErrorCode(input.errorCode, "ai_failed")
              : null,
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "AI audit recording failed.");
    }
  }

  async checkRevocation(input: {
    jobId: string;
    authorizationVersion: number;
    expectedAuthorizationVersion: number;
    attempt: number;
    expiresAt: number;
  }): Promise<"active" | "revoked" | "superseded"> {
    if (
      !isUuid(input.jobId) ||
      !Number.isInteger(input.authorizationVersion) ||
      input.authorizationVersion < 1 ||
      !Number.isInteger(input.expectedAuthorizationVersion) ||
      input.expectedAuthorizationVersion < 1
    ) {
      throw new ApiError("validation_error", "AI revocation check request is invalid.");
    }
    if (input.authorizationVersion !== input.expectedAuthorizationVersion) {
      return "superseded";
    }
    let rows: Array<{ authorization_version: number; status: string; error_code: string | null }>;
    try {
      rows = await this.client.json(
        `/rest/v1/ai_worker_jobs?${query({
          id: `eq.${input.jobId}`,
          select: "authorization_version,status,error_code",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "AI revocation state is unavailable.");
    }
    const row = rows[0];
    if (row === undefined) return "revoked";
    if (row.authorization_version !== input.authorizationVersion) return "superseded";
    if (row.status === "cancelled" || row.error_code === "authorization_revoked") return "revoked";
    return "active";
  }

  async recordResult(claims: JobTokenClaims, leaseId: string, rawResult: unknown): Promise<void> {
    this.assertAiClaims(claims);
    if (!isUuid(leaseId) || claims.lease_id !== leaseId) {
      throw new ApiError("forbidden", "AI worker lease does not match the job token.");
    }
    const result = parsePipelineResult(rawResult);
    let rows: unknown[];
    try {
      rows = await this.client.json<unknown[]>(
        `/rest/v1/ai_worker_jobs?${query({
          id: `eq.${claims.sub}`,
          lease_id: `eq.${leaseId}`,
          lease_owner: `eq.${claims.worker_id}`,
          select: "*",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "AI worker job state is unavailable.");
    }
    const row = parseAiJobRow(rows[0]);
    if (row === null || row.status !== "leased" || row.tenant_id !== claims.tenant_id) {
      throw new ApiError("conflict", "AI worker job lease is invalid or expired.");
    }

    // Persist validated mapped fields for the application (immutable field history
    // is maintained by application_fields audit triggers).
    const seen = new Set<string>();
    const fieldRows = result.fields
      .filter((field) => {
        if (seen.has(field.fieldKey)) return false;
        seen.add(field.fieldKey);
        return true;
      })
      .map((field) => ({
        application_id: row.application_id,
        customer_id: row.customer_id,
        field_key: field.fieldKey,
        field_value: field.value,
        source: "ai",
        verification_status: "unverified",
      }));
    if (fieldRows.length > 0) {
      try {
        await this.client.request(
          "/rest/v1/application_fields?on_conflict=application_id,field_key",
          {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify(fieldRows),
          },
        );
      } catch {
        throw new ApiError(
          "dependency_unavailable",
          "AI extracted application fields could not be persisted.",
        );
      }
    }

    const outputRefs = {
      provider: result.provider,
      model: result.model,
      prompt_version: result.promptVersion,
      fields_count: fieldRows.length,
      needs_input: result.needsInput,
      classification: result.classification,
      ...(result.tokenCount === undefined ? {} : { token_count: result.tokenCount }),
      ...(result.costCents === undefined ? {} : { cost_cents: result.costCents }),
      output_sha256: result.outputSha256,
      classification_hash: createHash("sha256")
        .update(JSON.stringify(result.classification))
        .digest("hex"),
    };
    try {
      await this.client.json("/rest/v1/rpc/ai_worker_job_record_result", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: row.id,
          p_lease_id: leaseId,
          p_worker_id: claims.worker_id,
          p_output_refs: outputRefs,
        }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "AI worker result could not be stored.");
    }
  }

  async complete(leaseInput: Lease): Promise<void> {
    const lease = parseLease(leaseInput);
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/ai_worker_job_complete", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: lease.jobId,
          p_lease_id: lease.leaseId,
          p_worker_id: lease.workerId,
        }),
      });
    } catch {
      throw new ApiError("conflict", "AI worker job could not be completed.");
    }
    const row = parseAiJobRow(raw);
    if (row === null || row.status !== "succeeded") {
      throw new ApiError("conflict", "AI worker job completion was rejected.");
    }
    await this.applyCompletion(row);
  }

  async retry(leaseInput: Lease, reason: string, retryAfterMs: number): Promise<void> {
    const lease = parseLease(leaseInput);
    const safeReason = safeErrorCode(reason, "ai_job_failed");
    const delay =
      typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs)
        ? Math.min(Math.max(Math.round(retryAfterMs), 0), 3_600_000)
        : 1_000;
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/ai_worker_job_retry", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: lease.jobId,
          p_lease_id: lease.leaseId,
          p_worker_id: lease.workerId,
          p_error_code: safeReason,
          p_delay_ms: delay,
        }),
      });
    } catch {
      throw new ApiError("conflict", "AI worker job retry was rejected.");
    }
    const row = parseAiJobRow(raw);
    if (row === null) {
      throw new ApiError("dependency_unavailable", "AI worker retry response was invalid.");
    }
    if (row.status === "failed") {
      await this.applyFailure(row, safeReason);
    }
  }

  async fail(leaseInput: Lease, reason: string): Promise<void> {
    const lease = parseLease(leaseInput);
    const safeReason = safeErrorCode(reason, "ai_job_failed");
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/ai_worker_job_fail", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: lease.jobId,
          p_lease_id: lease.leaseId,
          p_worker_id: lease.workerId,
          p_error_code: safeReason,
        }),
      });
    } catch {
      throw new ApiError("conflict", "AI worker job failure could not be recorded.");
    }
    const row = parseAiJobRow(raw);
    if (row === null || row.status !== "failed") {
      throw new ApiError("dependency_unavailable", "AI worker failure response was invalid.");
    }
    await this.applyFailure(row, safeReason);
  }

  async cancel(leaseInput: Lease): Promise<void> {
    const lease = parseLease(leaseInput);
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/ai_worker_job_cancel", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: lease.jobId,
          p_reason: "worker_cancelled",
          p_lease_id: lease.leaseId,
        }),
      });
    } catch {
      throw new ApiError("conflict", "AI worker job could not be cancelled.");
    }
    const row = parseAiJobRow(raw);
    if (row === null || row.status !== "cancelled") {
      throw new ApiError("dependency_unavailable", "AI worker cancel response was invalid.");
    }
    await this.applyFailure(row, "worker_cancelled");
  }

  private assertAiClaims(claims: JobTokenClaims): void {
    if (
      !AI_SCOPES.has(claims.scope) ||
      claims.worker_pool !== "ai" ||
      (claims.job_type !== "ai_extract" && claims.job_type !== "ai_map") ||
      (claims.scope === "ai.extract" && claims.job_type !== "ai_extract") ||
      (claims.scope === "ai.map" && claims.job_type !== "ai_map") ||
      !isUuid(claims.sub) ||
      !isUuid(claims.tenant_id) ||
      !isUuid(claims.customer_id) ||
      !isUuid(claims.application_id)
    ) {
      throw new ApiError("forbidden", "Job token does not authorize AI worker actions.");
    }
  }

  private async applyCompletion(row: AiJobRow): Promise<void> {
    if (row.automation_job_id === null) return;
    const output = row.output_refs;
    const needsInput = stringArray(output.needs_input);
    const nextStatus: "ready_for_submission" | "awaiting_clarification" =
      needsInput.length > 0 ? "awaiting_clarification" : "ready_for_submission";
    const costCents =
      typeof output.cost_cents === "number" &&
      Number.isInteger(output.cost_cents) &&
      output.cost_cents > 0
        ? output.cost_cents
        : 0;
    const patch: Record<string, unknown> = {
      ...(needsInput.length > 0 ? { pause_reason: "needs_input" } : {}),
      ...(costCents > 0 ? { cost_delta_cents: costCents } : {}),
    };
    try {
      await this.client.json("/rest/v1/rpc/automation_job_transition", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: row.automation_job_id,
          p_expected_status: "ai_processing",
          p_next_status: nextStatus,
          p_stage: "filling",
          p_patch: patch,
          p_metadata: {
            output_refs: {
              ai_job_id: row.id,
              fields_count: typeof output.fields_count === "number" ? output.fields_count : 0,
              needs_input_count: needsInput.length,
              classification_count: Array.isArray(output.classification)
                ? output.classification.length
                : 0,
              ...(typeof output.classification_hash === "string"
                ? { classification_hash: output.classification_hash }
                : {}),
            },
            stage_status: "succeeded",
          },
        }),
      });
    } catch {
      throw new ApiError(
        "dependency_unavailable",
        "Automation job AI completion transition failed.",
      );
    }

    if (needsInput.length > 0) {
      await this.notifyBestEffort(row, nextStatus, needsInput.length);
    }
    if (this.completionHandler !== undefined) {
      try {
        await this.completionHandler({
          tenantId: row.tenant_id,
          customerId: row.customer_id,
          applicationId: row.application_id,
          automationJobId: row.automation_job_id,
          aiJobId: row.id,
          nextStatus,
        });
      } catch {
        // Background continuation is retried by the next operator/poller advance.
      }
    }
  }

  private async applyFailure(row: AiJobRow, errorCode: string): Promise<void> {
    if (row.automation_job_id === null) return;
    try {
      await this.client.json("/rest/v1/rpc/automation_job_transition", {
        method: "POST",
        body: JSON.stringify({
          p_job_id: row.automation_job_id,
          p_expected_status: "ai_processing",
          p_next_status: "failed",
          p_stage: "filling",
          p_patch: { error_code: errorCode },
          p_metadata: {
            output_refs: { ai_job_id: row.id, error_code: errorCode },
            stage_status: "failed",
            error_code: errorCode,
          },
        }),
      });
    } catch {
      // The job may already have been moved by an operator; failure is best-effort.
    }
    await this.notifyOperatorFailureBestEffort(row, errorCode);
  }

  private async notifyBestEffort(
    row: AiJobRow,
    _nextStatus: string,
    needsInputCount: number,
  ): Promise<void> {
    const title = "Customer input required";
    const body = "Some application values need confirmation before submission.";
    try {
      await this.client.request("/rest/v1/customer_notifications", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          customer_id: row.customer_id,
          kind: "application_status",
          title,
          body,
          source_type: "automation_job",
          source_id: row.automation_job_id,
          created_at: this.now().toISOString(),
        }),
      });
    } catch {
      // Notification delivery is best-effort; job state remains authoritative.
    }
    try {
      await this.client.request("/rest/v1/organization_audit_events", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          organization_id: row.tenant_id,
          actor_type: "system",
          action: "automation_notification:needs_input",
          target_type: "automation_job",
          target_id: row.automation_job_id,
          metadata: { kind: "needs_input", audience: "both", needs_input_count: needsInputCount },
          created_at: this.now().toISOString(),
        }),
      });
    } catch {
      // Best-effort operator audit notification.
    }
  }

  private async notifyOperatorFailureBestEffort(row: AiJobRow, errorCode: string): Promise<void> {
    try {
      await this.client.request("/rest/v1/organization_audit_events", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          organization_id: row.tenant_id,
          actor_type: "system",
          action: "automation_notification:job_failed",
          target_type: "automation_job",
          target_id: row.automation_job_id,
          metadata: { kind: "job_failed", audience: "operator", error_code: errorCode },
          created_at: this.now().toISOString(),
        }),
      });
    } catch {
      // Best-effort operator audit notification.
    }
  }
}
