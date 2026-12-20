import { buildApp } from "./app.js";
import { loadOpenRouterProvider } from "./ai/openrouter-provider.js";
import { loadAuditArchiveDependencies } from "./audit/runtime.js";
import { loadSupabaseSessionResolver } from "./auth/supabase-session-resolver.js";
import { loadApiEnv } from "./config/env.js";
import { loadDocumentRequestDependencies } from "./document-requests/runtime.js";
import { loadDocumentAccessDependencies } from "./documents/runtime.js";
import { loadDocumentUploadService } from "./documents/upload-runtime.js";
import { loadHandoffDependencies } from "./handoffs/runtime.js";
import { loadBrowserRelayService } from "./handoffs/relay-service.js";
import { loadEmailRuntimeDependencies } from "./notifications/runtime.js";
import { createLoggerOptions } from "./observability/logger.js";
import { loadOrchestratorRuntime } from "./orchestrator/runtime.js";
import { loadWorkerApiDependencies } from "./workers/runtime.js";

const env = loadApiEnv();
const sessionResolver = loadSupabaseSessionResolver(process.env);
const documentAccess = loadDocumentAccessDependencies(process.env);
const documentUpload = loadDocumentUploadService(process.env);
const aiProvider = loadOpenRouterProvider(process.env);
const emailRuntime = loadEmailRuntimeDependencies(process.env);
const orchestrator = loadOrchestratorRuntime(process.env, {
  ...(emailRuntime.emailWorkflows === undefined
    ? {}
    : { emailWorkflows: emailRuntime.emailWorkflows }),
});
const documentRequests = loadDocumentRequestDependencies(process.env, {
  ...(orchestrator === undefined
    ? {}
    : {
        resumeSink: {
          enqueueApplicationResume: (input) => orchestrator.enqueueApplicationResume(input),
        },
      }),
});
const handoffs = loadHandoffDependencies(process.env);
const relay = loadBrowserRelayService(process.env);
const auditArchives = loadAuditArchiveDependencies(process.env);
const workerApi = loadWorkerApiDependencies(process.env);
if (workerApi !== undefined && orchestrator !== undefined) {
  workerApi.service.setAiCompletionHandler(async ({ tenantId, automationJobId }) => {
    await orchestrator.resumeAfterBackgroundAi({ tenantId, jobId: automationJobId });
  });
}
const app = buildApp({
  logger: createLoggerOptions(env.logLevel),
  ...(sessionResolver === undefined ? {} : { sessionResolver }),
  ...(documentAccess === undefined ? {} : { documentAccess }),
  ...(documentUpload === undefined ? {} : { documentUpload }),
  ...(documentRequests === undefined ? {} : { documentRequests }),
  ...(orchestrator === undefined ? {} : { orchestrator }),
  ...(handoffs === undefined ? {} : { handoffs }),
  ...(relay === undefined ? {} : { relay }),
  ...(emailRuntime.authEmails === undefined ? {} : { emailAuth: emailRuntime.authEmails }),
  ...(aiProvider === undefined ? {} : { aiProvider }),
  ...(auditArchives === undefined ? {} : { auditArchives }),
  ...(workerApi === undefined ? {} : { workerApi }),
});

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, "Shutting down API");

  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error(
      { errorName: error instanceof Error ? error.name : "UnknownError" },
      "API shutdown failed",
    );
    process.exit(1);
  }
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  await app.listen({ host: env.host, port: env.port });
} catch (error) {
  app.log.error(
    { errorName: error instanceof Error ? error.name : "UnknownError" },
    "API failed to start",
  );
  process.exit(1);
}
