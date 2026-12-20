import type { JobTokenClaims } from "@formpilot/shared/job-token";
import type { WorkerIdentity } from "@formpilot/shared/jobs";
import type { BrowserRuntimeConfig } from "../config/browser-env.js";
import type { WorkerEnvironment, WorkerLogLevel } from "../config/env.js";
import { createSafeLogger, type SafeLogger } from "../observability/logger.js";
import type { AuthenticatedContextBoundary } from "../runtime/authenticated-context.js";
import {
  createWorkerHealthServer,
  type WorkerHealthServer,
  type WorkerHealthState,
} from "../runtime/health.js";
import {
  BrowserWorkerLoop,
  type BrowserJobQueuePort,
  type BrowserJobTokenVerifier,
  type BrowserSubmissionProcessor,
} from "./job-loop.js";
import {
  createPlaywrightBrowserSiteDriver,
  type PlaywrightDocumentLoader,
} from "./playwright-driver.js";
import {
  BrowserSubmissionService,
  BrowserWorkerError,
  createDisabledBrowserSiteDriver,
  type BrowserJobBundlePort,
  type BrowserRelayAttachmentPort,
  type BrowserSiteDriver,
  type HumanHandoffPort,
  type SubmissionAuthorizationPort,
} from "./submission-worker.js";
import { BrowserWorkerRuntime } from "./runtime.js";

export type BrowserWorkerConfig = {
  workerId: string;
  instanceId: string;
  healthHost: string;
  healthPort: number;
  logLevel: WorkerLogLevel;
  intervalMs: number;
  maxJobsPerCycle: number;
  jobTimeoutMs: number;
  version: string;
};

export function createBrowserWorkerConfig(env: WorkerEnvironment): BrowserWorkerConfig {
  return {
    workerId: env.workerId,
    instanceId: env.instanceId,
    healthHost: env.healthHost,
    healthPort: env.healthPort,
    logLevel: env.logLevel,
    intervalMs: 5_000,
    maxJobsPerCycle: 1,
    jobTimeoutMs: env.jobTimeoutMs,
    version: "0.1.0",
  };
}

export type BrowserWorkerRuntimeOptions = {
  queue?: BrowserJobQueuePort;
  contextBoundary?: AuthenticatedContextBoundary;
  tokenVerifier?: BrowserJobTokenVerifier;
  driver?: BrowserSiteDriver;
  bundlePort?: BrowserJobBundlePort;
  authorizationPort?: SubmissionAuthorizationPort;
  handoffPort?: HumanHandoffPort;
  relayPort?: BrowserRelayAttachmentPort;
  submissionService?: BrowserSubmissionProcessor;
  health?: WorkerHealthServer;
  logger?: SafeLogger;
  now?: () => Date;
  browserRuntime?: BrowserRuntimeConfig;
  documentLoader?: PlaywrightDocumentLoader;
};

function unavailableQueue(): BrowserJobQueuePort {
  const unavailable = async (): Promise<never> => {
    throw new BrowserWorkerError("worker_api_unavailable", "Browser worker API is not configured.");
  };

  return {
    async claim() {
      return null;
    },
    heartbeat: unavailable,
    complete: unavailable,
    fail: unavailable,
    cancel: unavailable,
  };
}

function unavailableContextBoundary(): AuthenticatedContextBoundary {
  return {
    async load() {
      throw new Error("authentication_unavailable");
    },
  };
}

function unavailableTokenVerifier(): BrowserJobTokenVerifier {
  return {
    async verify(): Promise<JobTokenClaims> {
      throw new BrowserWorkerError(
        "context_invalid",
        "Browser job token verifier is not configured.",
      );
    },
  };
}

function unavailableBundlePort(): BrowserJobBundlePort {
  return {
    async load() {
      throw new BrowserWorkerError(
        "worker_api_unavailable",
        "Browser job bundle API is not configured.",
      );
    },
  };
}

function unavailableAuthorizationPort(): SubmissionAuthorizationPort {
  const unavailable = async (): Promise<never> => {
    throw new BrowserWorkerError(
      "worker_api_unavailable",
      "Browser submission authorization API is not configured.",
    );
  };

  return {
    authorize: unavailable,
    markExternalStarted: unavailable,
    recordResult: unavailable,
  };
}

function unavailableHandoffPort(): HumanHandoffPort {
  return {
    async create() {
      throw new BrowserWorkerError(
        "worker_api_unavailable",
        "Human handoff API is not configured.",
      );
    },
  };
}

/**
 * Production browser worker wiring. It starts the health/readiness server and
 * polling loop; by default queue/context/authorization/handoff adapters are
 * unavailable and fail closed until the API-mediated adapters are configured.
 * The approved Playwright driver is used only when the runtime is enabled.
 */
export function createBrowserWorkerRuntime(
  config: BrowserWorkerConfig,
  options: BrowserWorkerRuntimeOptions = {},
): BrowserWorkerRuntime {
  const logger =
    options.logger ?? createSafeLogger({ service: "worker-browser", level: config.logLevel });
  const now = options.now ?? (() => new Date());
  const browserRuntime = options.browserRuntime ?? {
    enabled: false,
    headless: true,
    navigationTimeoutMs: 20_000,
    actionTimeoutMs: 20_000,
    submitTimeoutMs: 30_000,
  };
  const driver =
    options.driver ??
    (browserRuntime.enabled
      ? createPlaywrightBrowserSiteDriver({
          headless: browserRuntime.headless,
          navigationTimeoutMs: browserRuntime.navigationTimeoutMs,
          actionTimeoutMs: browserRuntime.actionTimeoutMs,
          submitTimeoutMs: browserRuntime.submitTimeoutMs,
          ...(options.documentLoader === undefined
            ? {}
            : { documentLoader: options.documentLoader }),
        })
      : createDisabledBrowserSiteDriver());
  const subscriptionService =
    options.submissionService ??
    new BrowserSubmissionService({
      driver,
      bundlePort: options.bundlePort ?? unavailableBundlePort(),
      authorizationPort: options.authorizationPort ?? unavailableAuthorizationPort(),
      handoffPort: options.handoffPort ?? unavailableHandoffPort(),
      ...(options.relayPort === undefined ? {} : { relayPort: options.relayPort }),
      now,
    });
  const queue = options.queue ?? unavailableQueue();
  const contextBoundary = options.contextBoundary ?? unavailableContextBoundary();
  const tokenVerifier = options.tokenVerifier ?? unavailableTokenVerifier();
  const worker: WorkerIdentity = {
    workerId: config.workerId,
    pool: "browser",
    instanceId: config.instanceId,
    version: config.version,
  };
  const healthState: WorkerHealthState = {
    status: "starting",
    workerId: config.workerId,
    pool: "browser",
    activeJobs: 0,
    startedAt: now(),
  };
  const health = options.health ?? createWorkerHealthServer(healthState);
  const loop = new BrowserWorkerLoop({
    config: {
      worker,
      maxJobsPerCycle: config.maxJobsPerCycle,
      jobTimeoutMs: config.jobTimeoutMs,
    },
    queue,
    contextBoundary,
    tokenVerifier,
    processor: subscriptionService,
    logger,
    now,
    onActiveJobsChange: (activeJobs) => {
      healthState.activeJobs = activeJobs;
    },
  });
  const runtime = new BrowserWorkerRuntime({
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
    logger.warn("browser.worker.production_adapters_unavailable", {
      reason: "api_mediated_queue_not_configured",
    });
  }

  return runtime;
}
