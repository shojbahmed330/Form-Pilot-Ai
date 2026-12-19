import { createLocalJWKSet } from "jose";
import { parseBrowserRuntimeConfig } from "../config/browser-env.js";
import { loadWorkerEnv } from "../config/env.js";
import { parseWorkerApiRuntimeConfig } from "../config/worker-api-env.js";
import { createHttpWorkerApiClient } from "../runtime/http-worker-api.js";
import { createJobTokenVerifier } from "../runtime/job-token-core.js";
import { createWorkerIdentity } from "../runtime/worker-identity.js";
import {
  createBrowserWorkerConfig,
  createBrowserWorkerRuntime,
  type BrowserWorkerRuntimeOptions,
} from "./bootstrap.js";

try {
  const env = loadWorkerEnv(process.env, "browser");
  const browserRuntime = parseBrowserRuntimeConfig(process.env);
  const workerApiConfig = parseWorkerApiRuntimeConfig(process.env);
  let runtimeOptions: BrowserWorkerRuntimeOptions = { browserRuntime };

  if (workerApiConfig !== undefined) {
    const client = createHttpWorkerApiClient({
      baseUrl: workerApiConfig.baseUrl,
      workerApiToken: workerApiConfig.token,
      worker: createWorkerIdentity(env),
      timeoutMs: workerApiConfig.timeoutMs,
    });
    const jwks = await client.fetchJwks();
    const tokenVerifier = createJobTokenVerifier({
      jwks: createLocalJWKSet(jwks),
      replayStore: client.replayStore,
      revocationProvider: client.revocationProvider,
    });
    runtimeOptions = {
      browserRuntime,
      queue: client.queue,
      contextBoundary: client.contextBoundary,
      tokenVerifier,
      bundlePort: client.bundlePort,
      authorizationPort: client.authorizationPort,
      handoffPort: client.handoffPort,
      documentLoader: client.documentLoader,
    };
  }

  const runtime = createBrowserWorkerRuntime(createBrowserWorkerConfig(env), runtimeOptions);

  await runtime.start();

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void runtime
      .stop()
      .then(() => {
        process.exit(0);
      })
      .catch(() => {
        process.exit(1);
      });
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch (error) {
  console.error(
    "Browser worker failed to start:",
    error instanceof Error ? error.name : "UnknownError",
  );
  process.exit(1);
}
