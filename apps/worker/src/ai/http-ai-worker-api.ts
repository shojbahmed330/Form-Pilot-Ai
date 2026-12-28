import type { JSONWebKeySet } from "jose";
import type {
  AuthenticatedJobContextData,
  JobClaim,
  Lease,
  WorkerIdentity,
} from "@formpilot/shared/jobs";
import type {
  ReplayConsumption,
  ReplayStore,
  RevocationCheckInput,
  RevocationProvider,
  RevocationStatus,
} from "../runtime/job-token-core.js";
import {
  issueAuthenticatedJobContext,
  type AuthenticatedContextBoundary,
} from "../runtime/authenticated-context.js";
import type { AiClaimedJob, AiJobQueuePort } from "./ports.js";

export type HttpAiWorkerApiClientOptions = {
  baseUrl: string;
  workerApiToken: string;
  worker: WorkerIdentity;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export class HttpAiWorkerApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message = "AI worker API request failed.") {
    super(message);
    this.name = "HttpAiWorkerApiError";
    this.code = code;
    this.status = status;
  }
}

export type HttpAiWorkerApiClient = {
  readonly worker: WorkerIdentity;
  fetchJwks(): Promise<JSONWebKeySet>;
  queue: AiJobQueuePort;
  contextBoundary: AuthenticatedContextBoundary;
  replayStore: ReplayStore;
  revocationProvider: RevocationProvider;
  loadInputs(jobId: string): Promise<unknown>;
  checkConsent(
    jobId: string,
    input: { tenantId: string; customerId: string; purpose: string; policyVersionId?: string },
  ): Promise<{
    allowed: boolean;
    reason: string;
    consentId?: string;
    policyVersionId?: string;
  }>;
  loadDocument(
    jobId: string,
    documentVersionId: string,
  ): Promise<{
    bytes: Buffer;
    mimeType:
      | "application/pdf"
      | "image/jpeg"
      | "image/png"
      | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }>;
  recordAudit(jobId: string, record: unknown): Promise<void>;
  recordResult(jobId: string, leaseId: string, result: unknown): Promise<void>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLease(value: unknown): Lease {
  if (
    !isRecord(value) ||
    typeof value.leaseId !== "string" ||
    typeof value.jobId !== "string" ||
    typeof value.workerId !== "string" ||
    typeof value.instanceId !== "string" ||
    typeof value.attempt !== "number" ||
    typeof value.expiresAt !== "string"
  ) {
    throw new HttpAiWorkerApiError(
      "worker_api_invalid_response",
      0,
      "AI worker API lease response was invalid.",
    );
  }
  return {
    leaseId: value.leaseId,
    jobId: value.jobId,
    workerId: value.workerId,
    instanceId: value.instanceId,
    attempt: value.attempt,
    expiresAt: value.expiresAt,
  };
}

function parseClaimedJob(value: unknown): AiClaimedJob | null {
  if (value === null) return null;
  if (!isRecord(value) || !isRecord(value.claim) || typeof value.jobToken !== "string") {
    throw new HttpAiWorkerApiError(
      "worker_api_invalid_response",
      0,
      "AI worker API claim response was invalid.",
    );
  }
  const claim = value.claim;
  if (
    typeof claim.jobId !== "string" ||
    typeof claim.tenantId !== "string" ||
    typeof claim.customerId !== "string" ||
    typeof claim.applicationId !== "string" ||
    typeof claim.jobType !== "string" ||
    typeof claim.attempt !== "number" ||
    typeof claim.authorizationVersion !== "number" ||
    typeof claim.workerPool !== "string" ||
    typeof claim.workerId !== "string" ||
    typeof claim.instanceId !== "string" ||
    typeof claim.leaseId !== "string" ||
    typeof claim.idempotencyKey !== "string" ||
    typeof claim.expiresAt !== "string"
  ) {
    throw new HttpAiWorkerApiError(
      "worker_api_invalid_response",
      0,
      "AI worker API claim response was invalid.",
    );
  }
  return { claim: claim as unknown as JobClaim, jobToken: value.jobToken };
}

export function createHttpAiWorkerApiClient(
  options: HttpAiWorkerApiClientOptions,
): HttpAiWorkerApiClient {
  if (options.workerApiToken.length < 32 || /\s/.test(options.workerApiToken)) {
    throw new Error("Worker API token is invalid.");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const jobTokens = new Map<string, string>();

  const request = async (
    path: string,
    init: RequestInit = {},
    jobToken?: string,
  ): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${options.workerApiToken}`);
    if (!headers.has("accept")) headers.set("accept", "application/json");
    if (init.body !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    if (jobToken !== undefined) headers.set("x-worker-job-token", jobToken);
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new HttpAiWorkerApiError("worker_api_unavailable", 0, "AI worker API is unavailable.");
    }
    if (!response.ok) {
      throw new HttpAiWorkerApiError(
        `worker_api_http_${response.status}`,
        response.status,
        "AI worker API rejected the request.",
      );
    }
    return response;
  };

  const requestJson = async <T>(
    path: string,
    init: RequestInit = {},
    jobToken?: string,
  ): Promise<T> => {
    const response = await request(path, init, jobToken);
    try {
      return (await response.json()) as T;
    } catch {
      throw new HttpAiWorkerApiError(
        "worker_api_invalid_response",
        0,
        "AI worker API returned invalid JSON.",
      );
    }
  };

  const requireJobToken = (jobId: string): string => {
    const token = jobTokens.get(jobId);
    if (token === undefined) {
      throw new HttpAiWorkerApiError("worker_api_unavailable", 0, "Job token is not available.");
    }
    return token;
  };

  const claim = async (): Promise<AiClaimedJob | null> => {
    const response = await requestJson<{ job: unknown }>("/internal/v1/workers/ai/claim", {
      method: "POST",
      body: JSON.stringify({
        workerId: options.worker.workerId,
        pool: options.worker.pool,
        instanceId: options.worker.instanceId,
        version: options.worker.version,
      }),
    });
    const claimed = parseClaimedJob(response.job);
    if (claimed !== null) {
      jobTokens.set(claimed.claim.jobId, claimed.jobToken);
    }
    return claimed;
  };

  const heartbeat = async (lease: Lease): Promise<Lease> => {
    const response = await requestJson<{ lease: unknown }>("/internal/v1/workers/ai/heartbeat", {
      method: "POST",
      body: JSON.stringify({ lease }),
    });
    return parseLease(response.lease);
  };

  const complete = async (lease: Lease): Promise<void> => {
    await request("/internal/v1/workers/ai/complete", {
      method: "POST",
      body: JSON.stringify({ lease }),
    });
    jobTokens.delete(lease.jobId);
  };

  const fail = async (lease: Lease, reason: string): Promise<void> => {
    await request("/internal/v1/workers/ai/fail", {
      method: "POST",
      body: JSON.stringify({ lease, reason }),
    });
    jobTokens.delete(lease.jobId);
  };

  const retry = async (lease: Lease, reason: string, retryAfterMs: number): Promise<void> => {
    await request("/internal/v1/workers/ai/retry", {
      method: "POST",
      body: JSON.stringify({ lease, reason, retryAfterMs }),
    });
    jobTokens.delete(lease.jobId);
  };

  const cancel = async (lease: Lease): Promise<void> => {
    await request("/internal/v1/workers/ai/cancel", {
      method: "POST",
      body: JSON.stringify({ lease }),
    });
    jobTokens.delete(lease.jobId);
  };

  const contextBoundary: AuthenticatedContextBoundary = {
    async load(input) {
      const response = await requestJson<{ context: unknown }>("/internal/v1/workers/ai/context", {
        method: "POST",
        body: JSON.stringify(input),
      });
      const data = response.context;
      if (
        !isRecord(data) ||
        typeof data.jobId !== "string" ||
        typeof data.tenantId !== "string" ||
        typeof data.customerId !== "string" ||
        typeof data.applicationId !== "string" ||
        typeof data.jobType !== "string" ||
        typeof data.attempt !== "number" ||
        typeof data.authorizationVersion !== "number" ||
        typeof data.workerPool !== "string" ||
        typeof data.workerId !== "string" ||
        typeof data.instanceId !== "string" ||
        typeof data.leaseId !== "string"
      ) {
        throw new HttpAiWorkerApiError(
          "worker_api_invalid_response",
          0,
          "AI worker API context response was invalid.",
        );
      }
      return issueAuthenticatedJobContext(data as unknown as AuthenticatedJobContextData);
    },
  };

  const replayStore: ReplayStore = {
    kind: "durable",
    async consume(jtiHash: string, expiresAt: number): Promise<ReplayConsumption> {
      const response = await requestJson<{ result: unknown }>(
        "/internal/v1/workers/replay/consume",
        { method: "POST", body: JSON.stringify({ jtiHash, expiresAt }) },
      );
      if (response.result !== "consumed" && response.result !== "duplicate") {
        throw new HttpAiWorkerApiError(
          "worker_api_invalid_response",
          0,
          "AI worker API replay response was invalid.",
        );
      }
      return response.result;
    },
  };

  const revocationProvider: RevocationProvider = {
    kind: "durable",
    async check(input: RevocationCheckInput): Promise<RevocationStatus> {
      const response = await requestJson<{ status: unknown }>(
        "/internal/v1/workers/ai/revocation/check",
        { method: "POST", body: JSON.stringify(input) },
      );
      if (
        response.status !== "active" &&
        response.status !== "revoked" &&
        response.status !== "superseded"
      ) {
        throw new HttpAiWorkerApiError(
          "worker_api_invalid_response",
          0,
          "AI worker API revocation response was invalid.",
        );
      }
      return response.status;
    },
  };

  return {
    worker: options.worker,
    async fetchJwks() {
      return requestJson<JSONWebKeySet>("/internal/v1/workers/jwks");
    },
    queue: { claim, heartbeat, complete, retry, fail, cancel },
    contextBoundary,
    replayStore,
    revocationProvider,
    async loadInputs(jobId: string): Promise<unknown> {
      const response = await requestJson<{ inputs: unknown }>(
        "/internal/v1/workers/ai/inputs",
        { method: "POST", body: JSON.stringify({ jobId }) },
        requireJobToken(jobId),
      );
      if (!isRecord(response.inputs)) {
        throw new HttpAiWorkerApiError(
          "worker_api_invalid_response",
          0,
          "AI worker API inputs response was invalid.",
        );
      }
      return response.inputs;
    },
    async checkConsent(jobId, input) {
      const response = await requestJson<{ decision: unknown }>(
        "/internal/v1/workers/ai/consent",
        { method: "POST", body: JSON.stringify({ jobId, ...input }) },
        requireJobToken(jobId),
      );
      const decision = response.decision;
      if (!isRecord(decision) || typeof decision.allowed !== "boolean") {
        throw new HttpAiWorkerApiError(
          "worker_api_invalid_response",
          0,
          "AI worker API consent response was invalid.",
        );
      }
      return {
        allowed: decision.allowed,
        reason: typeof decision.reason === "string" ? decision.reason : "unknown",
        ...(typeof decision.consentId === "string" ? { consentId: decision.consentId } : {}),
        ...(typeof decision.policyVersionId === "string"
          ? { policyVersionId: decision.policyVersionId }
          : {}),
      };
    },
    async loadDocument(jobId, documentVersionId) {
      const response = await request(
        `/internal/v1/workers/ai/documents/${encodeURIComponent(documentVersionId)}`,
        { method: "GET", headers: { accept: "*/*" } },
        requireJobToken(jobId),
      );
      const bytes = Buffer.from(await response.arrayBuffer());
      const mimeType = (response.headers.get("content-type") ?? "")
        .split(";")[0]!
        .trim()
        .toLowerCase();
      if (
        bytes.length === 0 ||
        (mimeType !== "application/pdf" &&
          mimeType !== "image/jpeg" &&
          mimeType !== "image/png" &&
          mimeType !== "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
      ) {
        throw new HttpAiWorkerApiError(
          "worker_api_invalid_response",
          0,
          "AI worker API document response was invalid.",
        );
      }
      return { bytes, mimeType };
    },
    async recordAudit(jobId, record) {
      await request(
        "/internal/v1/workers/ai/audit",
        { method: "POST", body: JSON.stringify({ jobId, record }) },
        requireJobToken(jobId),
      );
    },
    async recordResult(jobId, leaseId, result) {
      await request(
        "/internal/v1/workers/ai/result",
        { method: "POST", body: JSON.stringify({ jobId, leaseId, result }) },
        requireJobToken(jobId),
      );
    },
  };
}
