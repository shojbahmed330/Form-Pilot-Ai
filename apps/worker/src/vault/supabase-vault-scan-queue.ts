import type {
  VaultScanClaim,
  VaultScanCompletion,
  VaultScanCompletionResult,
  VaultScanJobState,
  VaultScanQueue,
} from "./scan-job-queue.js";

export type SupabaseVaultScanQueueConfig = {
  url: string;
  serviceRoleKey: string;
  leaseMs?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class VaultScanQueueError extends Error {
  readonly status: number;
  readonly operation: string;

  constructor(status: number, operation: string) {
    super(`Vault scan queue ${operation} failed with status ${status}.`);
    this.name = "VaultScanQueueError";
    this.status = status;
    this.operation = operation;
  }
}

const WORKER_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,120}$/;
const ERROR_CODE_PATTERN = /^[a-z0-9._:-]{1,120}$/;
const DEFAULT_LEASE_MS = 90_000;

/**
 * Service-role-only scan queue adapter. The worker never reads queue tables
 * directly: claim/complete go through RPCs that enforce leases and attempts.
 */
export class SupabaseVaultScanQueue implements VaultScanQueue {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly leaseMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: SupabaseVaultScanQueueConfig) {
    this.baseUrl = normalizeSupabaseUrl(config.url);
    this.serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
    this.leaseMs = requireInteger(config.leaseMs ?? DEFAULT_LEASE_MS, 1_000, 3_600_000, "leaseMs");
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async claim(workerId: string): Promise<VaultScanClaim | null> {
    const worker = requireWorkerId(workerId);
    const payload = await this.rpc("document_scan_claim_job", {
      p_worker_id: worker,
      p_lease_ms: this.leaseMs,
    });

    if (payload === null) {
      return null;
    }

    return parseClaim(payload);
  }

  async complete(input: VaultScanCompletion): Promise<VaultScanCompletionResult> {
    const jobId = requireUuid(input.jobId, "job_id_required");
    const worker = requireWorkerId(input.workerId);
    const retryAfterMs = input.retryAfterMs ?? 0;
    const errorCode = input.errorCode;

    if (input.outcome !== "completed" && input.outcome !== "retry" && input.outcome !== "failed") {
      throw new VaultScanQueueError(0, "outcome_invalid");
    }

    if (!Number.isInteger(retryAfterMs) || retryAfterMs < 0 || retryAfterMs > 3_600_000) {
      throw new VaultScanQueueError(0, "retry_after_invalid");
    }

    if (errorCode !== undefined && !ERROR_CODE_PATTERN.test(errorCode)) {
      throw new VaultScanQueueError(0, "error_code_invalid");
    }

    const payload = await this.rpc("document_scan_complete_job", {
      p_job_id: jobId,
      p_worker_id: worker,
      p_outcome: input.outcome,
      p_retry_after_ms: retryAfterMs,
      p_error_code: errorCode ?? null,
    });

    return parseCompletion(payload);
  }

  private async rpc(functionName: string, args: Record<string, unknown>): Promise<unknown> {
    const headers = new Headers();
    headers.set("apikey", this.serviceRoleKey);
    headers.set("Authorization", `Bearer ${this.serviceRoleKey}`);
    headers.set("Content-Type", "application/json");
    headers.set("Accept", "application/json");

    const response = await this.fetchImpl(`${this.baseUrl}/rest/v1/rpc/${functionName}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new VaultScanQueueError(response.status, "rpc_request_failed");
    }

    const text = await response.text();

    // PostgREST returns the JSON literal `null` when the RPC yields SQL NULL.
    if (text.trim().length === 0) {
      throw new VaultScanQueueError(response.status, "rpc_empty_response");
    }

    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new VaultScanQueueError(response.status, "rpc_invalid_json");
    }
  }
}

function parseClaim(payload: unknown): VaultScanClaim {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new VaultScanQueueError(200, "claim_invalid_response");
  }

  const record = payload as Record<string, unknown>;
  const claim: VaultScanClaim = {
    jobId: requireUuid(record.job_id, "claim_invalid_response"),
    documentVersionId: requireUuid(record.document_version_id, "claim_invalid_response"),
    customerId: requireUuid(record.customer_id, "claim_invalid_response"),
    attempt: requirePositiveInteger(record.attempt, "claim_invalid_response"),
    maxAttempts: requirePositiveInteger(record.max_attempts, "claim_invalid_response"),
    sourceBucket: requireString(record.source_bucket, "claim_invalid_response"),
    sourcePath: requireObjectPath(record.source_path, "claim_invalid_response"),
    targetBucket: requireString(record.target_bucket, "claim_invalid_response"),
    targetPath: requireObjectPath(record.target_path, "claim_invalid_response"),
  };

  if (claim.attempt > claim.maxAttempts) {
    throw new VaultScanQueueError(200, "claim_invalid_response");
  }

  if (claim.sourceBucket !== "customer-document-quarantine") {
    throw new VaultScanQueueError(200, "claim_invalid_response");
  }

  if (claim.targetBucket !== "customer-document-vault") {
    throw new VaultScanQueueError(200, "claim_invalid_response");
  }

  if (!claim.targetPath.startsWith(`${claim.customerId}/clean/`)) {
    throw new VaultScanQueueError(200, "claim_invalid_response");
  }

  return claim;
}

function parseCompletion(payload: unknown): VaultScanCompletionResult {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new VaultScanQueueError(200, "complete_invalid_response");
  }

  const record = payload as Record<string, unknown>;
  const state = record.state;

  if (state !== "queued" && state !== "completed" && state !== "failed") {
    throw new VaultScanQueueError(200, "complete_invalid_response");
  }

  return {
    state: state satisfies VaultScanJobState,
    attempt: requirePositiveInteger(record.attempt, "complete_invalid_response"),
  };
}

function requireWorkerId(value: string): string {
  const trimmed = value.trim();

  if (!WORKER_ID_PATTERN.test(trimmed)) {
    throw new VaultScanQueueError(0, "worker_id_invalid");
  }

  return trimmed;
}

function requireUuid(value: unknown, operation: string): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new VaultScanQueueError(200, operation);
  }

  return value;
}

function requireString(value: unknown, operation: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new VaultScanQueueError(200, operation);
  }

  return value;
}

function requireObjectPath(value: unknown, operation: string): string {
  const path = requireString(value, operation);

  if (
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((segment) => segment === ".." || segment.length === 0)
  ) {
    throw new VaultScanQueueError(200, operation);
  }

  return path;
}

function requirePositiveInteger(value: unknown, operation: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) {
    throw new VaultScanQueueError(200, operation);
  }

  return value as number;
}

function requireInteger(value: number, minimum: number, maximum: number, name: string): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }

  return value;
}

function normalizeSupabaseUrl(value: string): string {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error("Supabase URL must be a valid URL.");
  }

  const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";

  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
    throw new Error("Supabase URL must use HTTPS, except for localhost development.");
  }

  return url.toString().replace(/\/+$/, "");
}

function requireServiceRoleKey(value: string): string {
  const trimmed = value.trim();

  if (trimmed.length < 20) {
    throw new Error("A Supabase service-role key is required for vault scanning.");
  }

  if (/\s/.test(trimmed)) {
    throw new Error("Supabase service-role key must not contain whitespace.");
  }

  return trimmed;
}
