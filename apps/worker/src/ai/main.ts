import { createLocalJWKSet } from "jose";
import { loadWorkerEnv } from "../config/env.js";
import { parseWorkerApiRuntimeConfig } from "../config/worker-api-env.js";
import { createJobTokenVerifier } from "../runtime/job-token-core.js";
import { createWorkerIdentity } from "../runtime/worker-identity.js";
import {
  createAiWorkerConfig,
  createAiWorkerRuntime,
  type AiWorkerRuntimeOptions,
} from "./bootstrap.js";
import { createDocumentPipelineProcessor, type WorkerAiInputs } from "./document-pipeline.js";
import { createHttpAiWorkerApiClient } from "./http-ai-worker-api.js";
import { createOpenRouterVisionProvider, parseOpenRouterVisionEnv } from "./openrouter-vision.js";

try {
  const env = loadWorkerEnv(process.env, "ai");
  const workerApiConfig = parseWorkerApiRuntimeConfig(process.env);
  let runtimeOptions: AiWorkerRuntimeOptions = {};

  if (workerApiConfig !== undefined) {
    const worker = createWorkerIdentity(env);
    const client = createHttpAiWorkerApiClient({
      baseUrl: workerApiConfig.baseUrl,
      workerApiToken: workerApiConfig.token,
      worker,
      timeoutMs: workerApiConfig.timeoutMs,
    });
    const jwks = await client.fetchJwks();
    const tokenVerifier = createJobTokenVerifier({
      jwks: createLocalJWKSet(jwks),
      replayStore: client.replayStore,
      revocationProvider: client.revocationProvider,
    });
    const visionProvider = createOpenRouterVisionProvider(parseOpenRouterVisionEnv(process.env));
    const processor = createDocumentPipelineProcessor({
      provider: visionProvider,
      loadInputs: (jobId) => client.loadInputs(jobId) as Promise<WorkerAiInputs>,
      checkConsent: (input) => client.checkConsent(input.jobId, input),
      loadDocument: (input) => client.loadDocument(input.jobId, input.documentVersionId),
      recordAudit: (input) => client.recordAudit(input.jobId, input.record),
      recordResult: (input) => client.recordResult(input.jobId, input.leaseId, input.result),
    });
    runtimeOptions = {
      queue: client.queue,
      contextBoundary: client.contextBoundary,
      tokenVerifier,
      processor,
    };
  }

  const runtime = createAiWorkerRuntime(createAiWorkerConfig(env), runtimeOptions);

  await runtime.start();

  let shuttingDown = false;

  const shutdown = (): void => {
    if (shuttingDown) {
      return;
    }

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
  console.error("AI worker failed to start:", error instanceof Error ? error.name : "UnknownError");
  process.exit(1);
}
