import type { JobTokenClaims } from "@formpilot/shared/job-token";
import type { WorkerIdentity } from "@formpilot/shared/jobs";
import type { WorkerEnvironment, WorkerLogLevel } from "../config/env.js";
import { createSafeLogger, type SafeLogger } from "../observability/logger.js";
import type { AuthenticatedContextBoundary } from "../runtime/authenticated-context.js";
import {
  createWorkerHealthServer,
  type WorkerHealthServer,
  type WorkerHealthState,
} from "../runtime/health.js";
import { createAiWorkerProcessor, type AiWorkerProcessor } from "./processor.js";
import { createDisabledAiProviderAdapter, type AiProviderAdapter } from "./provider.js";
import type {
  AiAuditPort,
  AiConsentPort,
  AiDocumentSourcePort,
  AiJobQueuePort,
  AiJobTokenVerifier,
  AiMappingSourcePort,
} from "./ports.js";
import { AiWorkerError } from "./errors.js";
import { AiWorkerLoop } from "./job-loop.js";
import { AiWorkerRuntime } from "./runtime.js";

export type AiWorkerConfig = {
  workerId: string;
  instanceId: string;
  healthHost: string;
  healthPort: number;
  logLevel: WorkerLogLevel;
  intervalMs: number;
  maxJobsPerCycle: number;
  jobTimeoutMs: number;
  retryBaseMs: number;
  retryMaxMs: number;
  maxAttempts: number;
  minConfidence: number;
  version: string;
};

export function createAiWorkerConfig(env: WorkerEnvironment): AiWorkerConfig {
  return {
    workerId: env.workerId,
    instanceId: env.instanceId,
    healthHost: env.healthHost,
    healthPort: env.healthPort,
    logLevel: env.logLevel,
    intervalMs: 5_000,
    maxJobsPerCycle: 1,
    jobTimeoutMs: env.jobTimeoutMs,
    retryBaseMs: 1_000,
    retryMaxMs: 60_000,
    maxAttempts: 3,
    minConfidence: 0.75,
    version: "0.1.0",
  };
}

export type AiWorkerRuntimeOptions = {
  queue?: AiJobQueuePort;
  contextBoundary?: AuthenticatedContextBoundary;
  tokenVerifier?: AiJobTokenVerifier;
  processor?: AiWorkerProcessor;
  provider?: AiProviderAdapter;
  consentPort?: AiConsentPort;
  documentSource?: AiDocumentSourcePort;
  mappingSource?: AiMappingSourcePort;
  auditPort?: AiAuditPort;
  health?: WorkerHealthServer;
  logger?: SafeLogger;
  now?: () => Date;
};

function createUnavailableJobQueue(): AiJobQueuePort {
  const unavailable = async (): Promise<never> => {
    throw new AiWorkerError("worker_api_unavailable", "Worker API is not configured.", {
      retryable: true,
    });
  };

  return {
    async claim() {
      return null;
    },
    heartbeat: unavailable,
    complete: unavailable,
    retry: unavailable,
    fail: unavailable,
    cancel: unavailable,
  };
}

function createUnavailableContextBoundary(): AuthenticatedContextBoundary {
  return {
    async load() {
      throw new Error("authentication_unavailable");
    },
  };
}

function createUnavailableTokenVerifier(): AiJobTokenVerifier {
  return {
    async verify(): Promise<JobTokenClaims> {
      throw new AiWorkerError("context_invalid", "Job token verifier is not configured.", {
        retryable: false,
      });
    },
  };
}

function createUnavailableConsentPort(): AiConsentPort {
  return {
    async checkConsent() {
      throw new AiWorkerError("consent_unavailable", "Consent API is not configured.", {
        retryable: true,
      });
    },
  };
}

function createUnavailableDocumentSource(): AiDocumentSourcePort {
  return {
    async loadDocument() {
      throw new AiWorkerError("source_port_failed", "Document source API is not configured.", {
        retryable: true,
      });
    },
  };
}

function createUnavailableMappingSource(): AiMappingSourcePort {
  return {
    async loadMappingInputs() {
      throw new AiWorkerError("source_port_failed", "Mapping source API is not configured.", {
        retryable: true,
      });
    },
  };
}

function createUnavailableAuditPort(): AiAuditPort {
  return {
    async recordRun() {
      throw new AiWorkerError("audit_unavailable", "AI audit API is not configured.", {
        retryable: true,
      });
    },
  };
}

export function createAiWorkerRuntime(
  config: AiWorkerConfig,
  options: AiWorkerRuntimeOptions = {},
): AiWorkerRuntime {
  const logger =
    options.logger ?? createSafeLogger({ service: "worker-ai", level: config.logLevel });
  const now = options.now ?? (() => new Date());
  const provider = options.provider ?? createDisabledAiProviderAdapter();
  const consentPort = options.consentPort ?? createUnavailableConsentPort();
  const documentSource = options.documentSource ?? createUnavailableDocumentSource();
  const mappingSource = options.mappingSource ?? createUnavailableMappingSource();
  const auditPort = options.auditPort ?? createUnavailableAuditPort();
  const processor =
    options.processor ??
    createAiWorkerProcessor({
      provider,
      consentPort,
      documentSource,
      mappingSource,
      auditPort,
      minConfidence: config.minConfidence,
      now,
    });
  const queue = options.queue ?? createUnavailableJobQueue();
  const contextBoundary = options.contextBoundary ?? createUnavailableContextBoundary();
  const tokenVerifier = options.tokenVerifier ?? createUnavailableTokenVerifier();
  const worker: WorkerIdentity = {
    workerId: config.workerId,
    pool: "ai",
    instanceId: config.instanceId,
    version: config.version,
  };
  const healthState: WorkerHealthState = {
    status: "starting",
    workerId: config.workerId,
    pool: "ai",
    activeJobs: 0,
    startedAt: now(),
  };
  const health = options.health ?? createWorkerHealthServer(healthState);
  const loop = new AiWorkerLoop({
    config: {
      worker,
      maxJobsPerCycle: config.maxJobsPerCycle,
      maxAttempts: config.maxAttempts,
      retryBaseMs: config.retryBaseMs,
      retryMaxMs: config.retryMaxMs,
      jobTimeoutMs: config.jobTimeoutMs,
    },
    queue,
    contextBoundary,
    tokenVerifier,
    processor,
    logger,
    now,
    onActiveJobsChange: (activeJobs) => {
      healthState.activeJobs = activeJobs;
    },
  });
  const runtime = new AiWorkerRuntime({
    config: {
      workerId: config.workerId,
      healthHost: config.healthHost,
      healthPort: config.healthPort,
      intervalMs: config.intervalMs,
    },
    loop,
    health,
    healthState,
    logger,
  });

  if (options.queue === undefined) {
    logger.warn("ai.worker.production_adapters_unavailable", {
      reason: "api_mediated_queue_not_configured",
    });
  }

  return runtime;
}
