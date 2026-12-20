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
import { createHttpRelayControlClient } from "./relay-control.js";
import { parseRelayListenConfig } from "./relay-env.js";
import { BrowserRelayGateway } from "./relay-gateway.js";

try {
  const env = loadWorkerEnv(process.env, "browser");
  const browserRuntime = parseBrowserRuntimeConfig(process.env);
  const workerApiConfig = parseWorkerApiRuntimeConfig(process.env);
  const relayListen = parseRelayListenConfig(process.env);
  let runtimeOptions: BrowserWorkerRuntimeOptions = { browserRuntime };
  let relayGateway: BrowserRelayGateway | undefined;
  let relayExpireTimer: ReturnType<typeof setInterval> | undefined;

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

    if (relayListen !== undefined) {
      const relayControl = createHttpRelayControlClient({
        baseUrl: workerApiConfig.baseUrl,
        workerApiToken: workerApiConfig.token,
        timeoutMs: workerApiConfig.timeoutMs,
      });
      const gateway = new BrowserRelayGateway({
        host: relayListen.host,
        port: relayListen.port,
        ...(relayListen.pathPrefix === undefined ? {} : { pathPrefix: relayListen.pathPrefix }),
        verifyTicket: (input) => relayControl.verifyTicket(input),
        checkSessionActive: (sessionId) => relayControl.sessionStatus(sessionId),
        onRevoke: async ({ sessionId, reason }) => {
          await relayControl.revokeSession(sessionId, reason).catch(() => undefined);
        },
      });
      await gateway.start();
      relayGateway = gateway;
      relayExpireTimer = setInterval(() => {
        void relayControl.expireDue().catch(() => undefined);
      }, 60_000);
      relayExpireTimer.unref?.();
      runtimeOptions = {
        ...runtimeOptions,
        relayPort: {
          async attach({ handoffId, jobId, jobToken, source }) {
            const session = await relayControl.createSession({
              jobId,
              jobToken,
              handoffId,
              ttlSeconds: 900,
            });
            gateway.attachSessionSource(session.sessionId, source);
          },
        },
      };
    }
  } else if (relayListen !== undefined) {
    throw new Error(
      "Browser relay requires WORKER_API_BASE_URL and WORKER_API_TOKEN_FILE to be configured.",
    );
  }

  const runtime = createBrowserWorkerRuntime(createBrowserWorkerConfig(env), runtimeOptions);

  await runtime.start();

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (relayExpireTimer !== undefined) {
      clearInterval(relayExpireTimer);
      relayExpireTimer = undefined;
    }
    void runtime
      .stop()
      .then(() => relayGateway?.stop())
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
