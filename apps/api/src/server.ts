import { buildApp } from "./app.js";
import { loadOpenRouterProvider } from "./ai/openrouter-provider.js";
import { loadAuditArchiveDependencies } from "./audit/runtime.js";
import { loadSupabaseSessionResolver } from "./auth/supabase-session-resolver.js";
import { loadStaffInvitationOnboardingService } from "./auth/staff-invitation-onboarding.js";
import { loadStaffChatService } from "./chat/chat-service.js";
import { loadApiEnv } from "./config/env.js";
import { loadDocumentRequestDependencies } from "./document-requests/runtime.js";
import { loadDocumentAccessDependencies } from "./documents/runtime.js";
import { loadDocumentUploadService, parseDocumentScanEnabled } from "./documents/upload-runtime.js";
import { loadHandoffDependencies } from "./handoffs/runtime.js";
import { loadBrowserRelayService } from "./handoffs/relay-service.js";
import { loadEmailRuntimeDependencies } from "./notifications/runtime.js";
import { createLoggerOptions } from "./observability/logger.js";
import { resolveCorsAllowedOrigins } from "./http/cors.js";
import { loadOrchestratorRuntime } from "./orchestrator/runtime.js";
import { loadQrPrintService } from "./qrprint/service.js";
import { loadWorkerApiDependencies, loadWorkerTokenAdminService } from "./workers/runtime.js";

const env = loadApiEnv();
const corsAllowedOrigins = resolveCorsAllowedOrigins(process.env);
const sessionResolver = loadSupabaseSessionResolver(process.env);
const documentAccess = loadDocumentAccessDependencies(process.env);
const documentUpload = loadDocumentUploadService(process.env);
const aiProvider = loadOpenRouterProvider(process.env);
const emailRuntime = loadEmailRuntimeDependencies(process.env);
const staffInvitationOnboarding = loadStaffInvitationOnboardingService(process.env);
const orchestrator = loadOrchestratorRuntime(process.env, {
  ...(emailRuntime.emailWorkflows === undefined
    ? {}
    : { emailWorkflows: emailRuntime.emailWorkflows }),
  ...(aiProvider === undefined ? {} : { aiProvider }),
});
const documentRequests = loadDocumentRequestDependencies(process.env, {
  ...(orchestrator === undefined
    ? {}
    : {
        resumeSink: {
          enqueueApplicationResume: async (input) => {
            await orchestrator.enqueueApplicationResume(input);
          },
        },
      }),
});
const qrPrint = loadQrPrintService(process.env);
const staffChat = loadStaffChatService(process.env, {
  ...(emailRuntime.emailWorkflows === undefined
    ? {}
    : { emailWorkflows: emailRuntime.emailWorkflows }),
  ...(emailRuntime.smsWorkflows === undefined ? {} : { smsWorkflows: emailRuntime.smsWorkflows }),
  ...(orchestrator === undefined ? {} : { orchestrator }),
  ...(documentRequests === undefined ? {} : { documentRequests }),
  ...(emailRuntime.authEmails === undefined ? {} : { authEmails: emailRuntime.authEmails }),
  ...(aiProvider === undefined ? {} : { aiProvider }),
});
const handoffs = loadHandoffDependencies(process.env);
const relay = loadBrowserRelayService(process.env);
const auditArchives = loadAuditArchiveDependencies(process.env);
const workerApi = loadWorkerApiDependencies(process.env);
const workerTokenAdmin = loadWorkerTokenAdminService(process.env);
if (workerApi !== undefined && orchestrator !== undefined) {
  workerApi.service.setAiCompletionHandler(async ({ tenantId, automationJobId }) => {
    await orchestrator.resumeAfterBackgroundAi({ tenantId, jobId: automationJobId });
  });
}
const documentScanEnabled = parseDocumentScanEnabled(process.env);
const app = buildApp({
  logger: createLoggerOptions(env.logLevel),
  corsAllowedOrigins,
  ...(sessionResolver === undefined ? {} : { sessionResolver }),
  ...(documentAccess === undefined ? {} : { documentAccess }),
  ...(documentUpload === undefined ? {} : { documentUpload }),
  ...(documentRequests === undefined ? {} : { documentRequests }),
  ...(orchestrator === undefined ? {} : { orchestrator }),
  ...(handoffs === undefined ? {} : { handoffs }),
  ...(relay === undefined ? {} : { relay }),
  ...(emailRuntime.authEmails === undefined ? {} : { emailAuth: emailRuntime.authEmails }),
  ...(staffInvitationOnboarding === undefined ? {} : { staffInvitationOnboarding }),
  ...(staffChat === undefined ? {} : { staffChat }),
  ...(qrPrint === undefined ? {} : { qrPrint }),
  ...(emailRuntime.otpService === undefined ? {} : { otpService: emailRuntime.otpService }),
  ...(aiProvider === undefined ? {} : { aiProvider }),
  ...(auditArchives === undefined ? {} : { auditArchives }),
  ...(workerApi === undefined ? {} : { workerApi }),
  ...(workerTokenAdmin === undefined ? {} : { workerTokenAdmin }),
});

if (documentUpload !== undefined && !documentScanEnabled) {
  app.log.warn(
    { event: "document.scan_disabled" },
    "ClamAV/Vault scanning is disabled (DOCUMENT_SCAN_ENABLED is not true); uploaded documents are finalized directly without virus scanning.",
  );
}

let documentResumeTimer: ReturnType<typeof setInterval> | undefined;
let documentResumeRunning = false;

function runDocumentResumeTick(): void {
  if (orchestrator === undefined || documentResumeRunning) return;
  documentResumeRunning = true;
  void orchestrator
    .resumeReadyDocumentRequests()
    .catch((error: unknown) => {
      app.log.error(
        { errorName: error instanceof Error ? error.name : "UnknownError" },
        "Document resume reconciliation failed",
      );
    })
    .finally(() => {
      documentResumeRunning = false;
    });
}

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, "Shutting down API");

  if (documentResumeTimer !== undefined) {
    clearInterval(documentResumeTimer);
    documentResumeTimer = undefined;
  }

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

  // Startup auto-migration: rewrite any previously saved old QR Print
  // customer URLs (e.g. the legacy qr-print-cloud.onrender.com host) to the
  // configured public domain so the shopkeeper does not have to change anything.
  if (qrPrint !== undefined) {
    void qrPrint
      .migrateLegacyCustomerUrls()
      .then((result) => {
        if (result.migrated > 0 || result.failed > 0) {
          app.log.info(
            {
              event: "qrprint.customer_url.migrated",
              checked: result.checked,
              migrated: result.migrated,
              failed: result.failed,
            },
            "QR Print customer URL migration finished",
          );
        }
      })
      .catch((error: unknown) => {
        app.log.error(
          { errorName: error instanceof Error ? error.name : "UnknownError" },
          "QR Print customer URL migration failed",
        );
      });
  }

  // PostgreSQL remains authoritative: periodically resume automation jobs whose
  // document request became ready after a clean vault scan.
  if (orchestrator !== undefined) {
    documentResumeTimer = setInterval(runDocumentResumeTick, 5_000);
    documentResumeTimer.unref?.();
    setImmediate(runDocumentResumeTick);
  }
} catch (error) {
  app.log.error(
    { errorName: error instanceof Error ? error.name : "UnknownError" },
    "API failed to start",
  );
  process.exit(1);
}
