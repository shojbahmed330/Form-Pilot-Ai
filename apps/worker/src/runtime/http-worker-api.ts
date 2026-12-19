import type { JSONWebKeySet } from "jose";
import type {
  AuthenticatedJobContextData,
  JobClaim,
  Lease,
  WorkerIdentity,
} from "@formpilot/shared/jobs";
import {
  issueAuthenticatedJobContext,
  type AuthenticatedContextBoundary,
} from "./authenticated-context.js";
import type { BrowserClaimedJob, BrowserJobQueuePort } from "../browser/job-loop.js";
import type {
  BrowserJobBundle,
  BrowserJobBundlePort,
  HumanHandoffPort,
  SubmissionAuthorizationDecision,
  SubmissionAuthorizationPort,
} from "../browser/submission-worker.js";
import type { PlaywrightDocumentLoader } from "../browser/playwright-driver.js";
import type {
  ReplayConsumption,
  ReplayStore,
  RevocationCheckInput,
  RevocationProvider,
  RevocationStatus,
} from "./job-token-core.js";

export type HttpWorkerApiClientOptions = {
  baseUrl: string;
  workerApiToken: string;
  worker: WorkerIdentity;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export class HttpWorkerApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message = "Worker API request failed.") {
    super(message);
    this.name = "HttpWorkerApiError";
    this.code = code;
    this.status = status;
  }
}

export type HttpWorkerApiClient = {
  readonly worker: WorkerIdentity;
  claim(): Promise<BrowserClaimedJob | null>;
  fetchJwks(): Promise<JSONWebKeySet>;
  contextBoundary: AuthenticatedContextBoundary;
  queue: BrowserJobQueuePort;
  replayStore: ReplayStore;
  revocationProvider: RevocationProvider;
  bundlePort: BrowserJobBundlePort;
  authorizationPort: SubmissionAuthorizationPort;
  handoffPort: HumanHandoffPort;
  documentLoader: PlaywrightDocumentLoader;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function httpCode(status: number): string {
  return `worker_api_http_${status}`;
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
    throw new HttpWorkerApiError(
      "worker_api_invalid_response",
      0,
      "Worker API lease response was invalid.",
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

function parseClaimedJob(value: unknown): BrowserClaimedJob | null {
  if (value === null) return null;
  if (!isRecord(value) || !isRecord(value.claim) || typeof value.jobToken !== "string") {
    throw new HttpWorkerApiError(
      "worker_api_invalid_response",
      0,
      "Worker API claim response was invalid.",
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
    throw new HttpWorkerApiError(
      "worker_api_invalid_response",
      0,
      "Worker API claim response was invalid.",
    );
  }
  return { claim: value.claim as unknown as JobClaim, jobToken: value.jobToken };
}

function extensionForMime(mimeType: string): string {
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/jpeg") return "jpg";
  return "bin";
}

export function createHttpWorkerApiClient(
  options: HttpWorkerApiClientOptions,
): HttpWorkerApiClient {
  if (options.workerApiToken.length < 32 || /\s/.test(options.workerApiToken)) {
    throw new Error("Worker API token is invalid.");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const jobTokens = new Map<string, string>();
  const attemptJobs = new Map<string, string>();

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
    if (jobToken !== undefined) {
      headers.set("x-worker-job-token", jobToken);
    }
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new HttpWorkerApiError("worker_api_unavailable", 0, "Worker API is unavailable.");
    }
    if (!response.ok) {
      throw new HttpWorkerApiError(
        httpCode(response.status),
        response.status,
        "Worker API rejected the request.",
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
      throw new HttpWorkerApiError(
        "worker_api_invalid_response",
        0,
        "Worker API returned invalid JSON.",
      );
    }
  };

  const requireJobToken = (jobId: string): string => {
    const token = jobTokens.get(jobId);
    if (token === undefined) {
      throw new HttpWorkerApiError("worker_api_unavailable", 0, "Job token is not available.");
    }
    return token;
  };

  const forgetJob = (jobId: string): void => {
    jobTokens.delete(jobId);
    for (const [attemptId, attemptJobId] of attemptJobs) {
      if (attemptJobId === jobId) attemptJobs.delete(attemptId);
    }
  };

  const claim = async (): Promise<BrowserClaimedJob | null> => {
    const response = await requestJson<{ job: unknown }>("/internal/v1/workers/claim", {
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
    const response = await requestJson<{ lease: unknown }>("/internal/v1/workers/heartbeat", {
      method: "POST",
      body: JSON.stringify({ lease }),
    });
    return parseLease(response.lease);
  };

  const complete = async (lease: Lease): Promise<void> => {
    await request("/internal/v1/workers/complete", {
      method: "POST",
      body: JSON.stringify({ lease }),
    });
    forgetJob(lease.jobId);
  };

  const fail = async (lease: Lease, reason: string): Promise<void> => {
    await request("/internal/v1/workers/fail", {
      method: "POST",
      body: JSON.stringify({ lease, reason }),
    });
    forgetJob(lease.jobId);
  };

  const cancel = async (lease: Lease): Promise<void> => {
    await request("/internal/v1/workers/cancel", {
      method: "POST",
      body: JSON.stringify({ lease }),
    });
    forgetJob(lease.jobId);
  };

  const contextBoundary: AuthenticatedContextBoundary = {
    async load(input) {
      const response = await requestJson<{ context: unknown }>("/internal/v1/workers/context", {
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
        throw new HttpWorkerApiError(
          "worker_api_invalid_response",
          0,
          "Worker API context response was invalid.",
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
        {
          method: "POST",
          body: JSON.stringify({ jtiHash, expiresAt }),
        },
      );
      if (response.result !== "consumed" && response.result !== "duplicate") {
        throw new HttpWorkerApiError(
          "worker_api_invalid_response",
          0,
          "Worker API replay response was invalid.",
        );
      }
      return response.result;
    },
  };

  const revocationProvider: RevocationProvider = {
    kind: "durable",
    async check(input: RevocationCheckInput): Promise<RevocationStatus> {
      const response = await requestJson<{ status: unknown }>(
        "/internal/v1/workers/revocation/check",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
      );
      if (
        response.status !== "active" &&
        response.status !== "revoked" &&
        response.status !== "superseded"
      ) {
        throw new HttpWorkerApiError(
          "worker_api_invalid_response",
          0,
          "Worker API revocation response was invalid.",
        );
      }
      return response.status;
    },
  };

  const bundlePort: BrowserJobBundlePort = {
    async load(input) {
      const token = requireJobToken(input.jobId);
      const response = await requestJson<{ bundle: unknown }>(
        "/internal/v1/workers/bundle",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
        token,
      );
      const bundle = response.bundle;
      if (
        !isRecord(bundle) ||
        typeof bundle.integrationRevisionId !== "string" ||
        !isRecord(bundle.integrationSpec) ||
        typeof bundle.idempotencyKey !== "string" ||
        !Array.isArray(bundle.fields) ||
        !Array.isArray(bundle.documents)
      ) {
        throw new HttpWorkerApiError(
          "worker_api_invalid_response",
          0,
          "Worker API bundle response was invalid.",
        );
      }
      return bundle as unknown as BrowserJobBundle;
    },
  };

  const authorizationPort: SubmissionAuthorizationPort = {
    async authorize(input): Promise<SubmissionAuthorizationDecision> {
      const token = requireJobToken(input.jobId);
      const response = await requestJson<{ decision: unknown }>(
        "/internal/v1/workers/submission/authorize",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
        token,
      );
      const decision = response.decision;
      if (!isRecord(decision) || typeof decision.allowed !== "boolean") {
        throw new HttpWorkerApiError(
          "worker_api_invalid_response",
          0,
          "Worker API authorization response was invalid.",
        );
      }
      if (!decision.allowed) {
        return {
          allowed: false,
          reason: typeof decision.reason === "string" ? decision.reason : "not_authorized",
        };
      }
      if (typeof decision.attemptId !== "string" || decision.attemptId.length === 0) {
        throw new HttpWorkerApiError(
          "worker_api_invalid_response",
          0,
          "Worker API authorization response was invalid.",
        );
      }
      attemptJobs.set(decision.attemptId, input.jobId);
      return {
        allowed: true,
        attemptId: decision.attemptId,
        resume: decision.resume === true,
      };
    },
    async markExternalStarted(input) {
      const jobId = attemptJobs.get(input.attemptId);
      if (jobId === undefined) {
        throw new HttpWorkerApiError(
          "worker_api_unavailable",
          0,
          "Submission attempt is not associated with a claimed job.",
        );
      }
      await request(
        "/internal/v1/workers/submission/mark-external-started",
        {
          method: "POST",
          body: JSON.stringify({ attemptId: input.attemptId }),
        },
        requireJobToken(jobId),
      );
    },
    async recordResult(input) {
      const jobId = attemptJobs.get(input.attemptId);
      if (jobId === undefined) {
        throw new HttpWorkerApiError(
          "worker_api_unavailable",
          0,
          "Submission attempt is not associated with a claimed job.",
        );
      }
      await request(
        "/internal/v1/workers/submission/record-result",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
        requireJobToken(jobId),
      );
    },
  };

  const handoffPort: HumanHandoffPort = {
    async create(input) {
      const token = requireJobToken(input.jobId);
      const response = await requestJson<{ handoff: unknown }>(
        "/internal/v1/workers/handoff",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
        token,
      );
      const handoff = response.handoff;
      if (
        !isRecord(handoff) ||
        typeof handoff.handoffId !== "string" ||
        typeof handoff.status !== "string" ||
        typeof handoff.expiresAt !== "string"
      ) {
        throw new HttpWorkerApiError(
          "worker_api_invalid_response",
          0,
          "Worker API handoff response was invalid.",
        );
      }
      return {
        handoffId: handoff.handoffId,
        status: handoff.status,
        expiresAt: handoff.expiresAt,
      };
    },
  };

  const documentLoader: PlaywrightDocumentLoader = async (document, context) => {
    const token = requireJobToken(context.jobId);
    const response = await request(
      `/internal/v1/workers/documents/${encodeURIComponent(document.documentVersionId)}`,
      { method: "GET", headers: { accept: "*/*" } },
      token,
    );
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0) {
      throw new HttpWorkerApiError("worker_api_invalid_response", 0, "Document bytes were empty.");
    }
    const mimeType = (response.headers.get("content-type") ?? "application/octet-stream")
      .split(";")[0]!
      .trim();
    return {
      buffer,
      filename: `document-${document.documentVersionId}.${extensionForMime(mimeType)}`,
      mimeType,
    };
  };

  return {
    worker: options.worker,
    claim,
    async fetchJwks() {
      return requestJson<JSONWebKeySet>("/internal/v1/workers/jwks");
    },
    contextBoundary,
    queue: { claim, heartbeat, complete, fail, cancel },
    replayStore,
    revocationProvider,
    bundlePort,
    authorizationPort,
    handoffPort,
    documentLoader,
  };
}
