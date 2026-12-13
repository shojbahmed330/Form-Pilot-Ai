import type { WorkerIdentity } from "@formpilot/shared/jobs";
import type { WorkerPool } from "@formpilot/shared/job-token";
import type { WorkerEnvironment } from "../config/env.js";
import { createSafeLogger, type SafeLogger } from "../observability/logger.js";
import { ConcurrencyGate } from "./concurrency.js";
import {
  createWorkerHealthServer,
  type WorkerHealthAddress,
  type WorkerHealthServer,
  type WorkerHealthState,
} from "./health.js";
import { createWorkerLifecycle, type WorkerLifecycle } from "./lifecycle.js";
import { cleanupWorkerTempRoot, createWorkerTempRoot } from "./temp.js";
import type { AuthenticatedContextBoundary } from "./authenticated-context.js";
import type { WorkerApiClient } from "./worker-api.js";
import { createWorkerIdentity, type WorkerIdentityResolver } from "./worker-identity.js";

export type WorkerRuntime = {
  identity: WorkerIdentity;
  environment: WorkerEnvironment;
  health: WorkerHealthServer;
  healthAddress: WorkerHealthAddress;
  lifecycle: WorkerLifecycle;
  logger: SafeLogger;
  api: WorkerApiClient | undefined;
  concurrency: ConcurrencyGate;
  tempRoot: string;
  shutdown(signal: string): Promise<void>;
};

export type StartWorkerOptions = {
  pool: WorkerPool;
  mode: "health-only" | "job-execution";
  env: WorkerEnvironment;
  identityResolver?: WorkerIdentityResolver;
  apiClient?: WorkerApiClient;
  authenticatedContextBoundary?: AuthenticatedContextBoundary;
  logger?: SafeLogger;
  installSignalHandlers?: boolean;
};

export async function startWorker(options: StartWorkerOptions): Promise<WorkerRuntime> {
  if (options.env.pool !== options.pool) {
    throw new Error(`Worker environment pool must be ${options.pool}.`);
  }

  if (options.mode === "job-execution") {
    if (
      options.identityResolver === undefined ||
      options.apiClient === undefined ||
      options.authenticatedContextBoundary === undefined
    ) {
      throw new Error(
        "Authenticated identity resolver, API client, and context boundary are required for job execution.",
      );
    }
  }

  const identity =
    options.identityResolver === undefined
      ? createWorkerIdentity(options.env)
      : await options.identityResolver.resolve();

  if (identity.pool !== options.pool) {
    throw new Error(`Worker identity pool must be ${options.pool}.`);
  }

  const logger =
    options.logger ??
    createSafeLogger({ service: `worker-${options.pool}`, level: options.env.logLevel });
  const lifecycle = createWorkerLifecycle();
  // Gate 3 intentionally has no queue consumer. The concurrency gate and job
  // timeout are primitives for a later authorized runtime path.
  const concurrency = new ConcurrencyGate(options.env.concurrency);
  const api = options.apiClient;
  const tempRoot = await createWorkerTempRoot(options.env.tempRoot, identity.workerId);
  const healthState: WorkerHealthState = {
    status: "starting",
    workerId: identity.workerId,
    pool: identity.pool,
    activeJobs: 0,
    startedAt: new Date(),
  };
  const health = createWorkerHealthServer(healthState);

  lifecycle.registerCleanup(() => health.stop());
  lifecycle.registerCleanup(() => cleanupWorkerTempRoot(tempRoot));
  await lifecycle.start();

  let healthAddress: WorkerHealthAddress;

  try {
    healthAddress = await health.start(options.env.healthHost, options.env.healthPort);
  } catch (error) {
    await lifecycle.shutdown("startup_failure");
    throw error;
  }

  healthState.status = "ready";
  logger.info("worker.started", {
    workerId: identity.workerId,
    pool: identity.pool,
    instanceId: identity.instanceId,
    healthHost: healthAddress.host,
    healthPort: healthAddress.port,
    concurrency: options.env.concurrency,
  });

  let shutdownPromise: Promise<void> | null = null;

  function shutdown(signal: string): Promise<void> {
    if (shutdownPromise !== null) {
      return shutdownPromise;
    }

    healthState.status = "stopping";
    logger.info("worker.stopping", {
      workerId: identity.workerId,
      pool: identity.pool,
      signal,
    });

    shutdownPromise = (async () => {
      try {
        await lifecycle.shutdown(signal);
        logger.info("worker.stopped", {
          workerId: identity.workerId,
          pool: identity.pool,
          signal,
        });
      } catch (error) {
        logger.error("worker.shutdown_failed", {
          workerId: identity.workerId,
          pool: identity.pool,
          signal,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        throw error;
      }
    })();

    return shutdownPromise;
  }

  if (options.installSignalHandlers !== false) {
    const handleSignal = (signal: string): void => {
      void shutdown(signal)
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    };

    process.once("SIGTERM", () => handleSignal("SIGTERM"));
    process.once("SIGINT", () => handleSignal("SIGINT"));
  }

  return {
    identity,
    environment: options.env,
    health,
    healthAddress,
    lifecycle,
    logger,
    api,
    concurrency,
    tempRoot,
    shutdown,
  };
}
