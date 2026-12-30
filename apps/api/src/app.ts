import Fastify, { type FastifyError, type FastifyServerOptions } from "fastify";
import type { OpenRouterProvider } from "./ai/openrouter-provider.js";
import { registerAuditArchiveRoutes } from "./audit/routes.js";
import type { AuditArchiveService } from "./audit/service.js";
import { requireStaff } from "./auth/guards.js";
import { noSessionResolver, type SessionResolver } from "./auth/session.js";
import {
  issueSignedDocumentUrl,
  type DocumentAccessRepository,
  type SignedUrlIssuer,
} from "./documents/access.js";
import { ApiError, toErrorResponse } from "./http/errors.js";
import { registerCors } from "./http/cors.js";
import { registerDocumentRequestRoutes } from "./document-requests/routes.js";
import type { DocumentRequestService } from "./document-requests/service.js";
import { registerRelayRoutes } from "./handoffs/relay-routes.js";
import type { BrowserRelayService } from "./handoffs/relay-service.js";
import { registerHandoffRoutes } from "./handoffs/routes.js";
import type { HandoffService } from "./handoffs/service.js";
import type { DocumentUploadService } from "./documents/upload-service.js";
import type { StaffInvitationOnboardingService } from "./auth/staff-invitation-onboarding.js";
import { registerStaffInvitationRoutes } from "./auth/staff-invitation-routes.js";
import { registerChatRoutes } from "./chat/chat-routes.js";
import type { StaffChatService } from "./chat/chat-service.js";
import type { AuthEmailWorkflowService } from "./notifications/auth-email-workflows.js";
import { registerEmailWorkflowRoutes } from "./notifications/email-routes.js";
import type { ApplicationApprovalOtpService } from "./notifications/otp-service.js";
import { registerOtpRoutes } from "./notifications/otp-routes.js";
import { registerAutomationRoutes } from "./orchestrator/routes.js";
import { registerQrPrintRoutes } from "./qrprint/routes.js";
import type { QrPrintService } from "./qrprint/service.js";
import type { AutomationOrchestratorService } from "./orchestrator/engine.js";
import { registerWorkerApiRoutes, type WorkerRouteDeps } from "./workers/routes.js";
import { registerWorkerTokenAdminRoutes } from "./workers/token-admin-routes.js";
import type { WorkerTokenAdminService } from "./workers/token-admin-service.js";
import {
  buildHealthResponse,
  buildReadinessResponse,
  type ReadinessChecks,
} from "./http/health.js";
import { resolveRequestId } from "./http/request-id.js";
import { createLoggerOptions } from "./observability/logger.js";

export type DocumentAccessDependencies = {
  repository: DocumentAccessRepository;
  issuer: SignedUrlIssuer;
};

export type AppDependencies = {
  sessionResolver?: SessionResolver;
  readinessChecks?: () => Promise<ReadinessChecks>;
  logger?: NonNullable<FastifyServerOptions["logger"]>;
  now?: () => Date;
  documentAccess?: DocumentAccessDependencies;
  documentUpload?: DocumentUploadService;
  documentRequests?: DocumentRequestService;
  orchestrator?: AutomationOrchestratorService;
  handoffs?: HandoffService;
  relay?: BrowserRelayService;
  emailAuth?: AuthEmailWorkflowService;
  staffInvitationOnboarding?: StaffInvitationOnboardingService;
  staffChat?: StaffChatService;
  qrPrint?: QrPrintService;
  otpService?: ApplicationApprovalOtpService;
  aiProvider?: OpenRouterProvider;
  auditArchives?: AuditArchiveService;
  workerApi?: WorkerRouteDeps;
  workerTokenAdmin?: WorkerTokenAdminService;
  corsAllowedOrigins?: readonly string[];
};

const defaultReadinessChecks = async (): Promise<ReadinessChecks> => ({ process: "ok" });

export function buildApp(deps: AppDependencies = {}) {
  const logger = deps.logger ?? createLoggerOptions("info");
  const app = Fastify({
    logger,
    genReqId: (request) => resolveRequestId(request.headers["x-request-id"]),
  });

  app.decorate("services", {
    sessionResolver: deps.sessionResolver ?? noSessionResolver,
  });

  if (deps.corsAllowedOrigins !== undefined) {
    registerCors(app, deps.corsAllowedOrigins);
  }

  app.addContentTypeParser(
    [
      "application/pdf",
      "image/jpeg",
      "image/png",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
    { parseAs: "buffer" },
    (request, body, done) => {
      void request;
      done(null, body);
    },
  );

  if (deps.documentUpload !== undefined) {
    app.post("/v1/documents/upload", { bodyLimit: 52_428_800 }, async (request, reply) => {
      const header = (name: string): string | undefined => {
        const value = request.headers[name];
        if (typeof value === "string") return value;
        if (Array.isArray(value) && value.length === 1) return value[0];
        return undefined;
      };
      const principal = await app.services.sessionResolver({
        headers: { authorization: request.headers.authorization },
      });
      const result = await deps.documentUpload!.upload({
        principal,
        category: header("x-document-category"),
        scope: header("x-document-scope"),
        reusable: header("x-document-reusable"),
        mimeType: header("content-type"),
        bytes: request.body,
        existingDocumentId: header("x-document-id"),
        applicationId: header("x-application-id"),
      });
      reply.status(201).send(result);
    });
  }

  if (deps.documentRequests !== undefined) {
    registerDocumentRequestRoutes(app, {
      service: deps.documentRequests,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.orchestrator !== undefined) {
    registerAutomationRoutes(app, {
      service: deps.orchestrator,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.handoffs !== undefined) {
    registerHandoffRoutes(app, {
      service: deps.handoffs,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.relay !== undefined) {
    registerRelayRoutes(app, {
      service: deps.relay,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.emailAuth !== undefined) {
    registerEmailWorkflowRoutes(app, {
      service: deps.emailAuth,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.staffInvitationOnboarding !== undefined) {
    registerStaffInvitationRoutes(app, { service: deps.staffInvitationOnboarding });
  }

  if (deps.staffChat !== undefined) {
    registerChatRoutes(app, {
      service: deps.staffChat,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.qrPrint !== undefined) {
    registerQrPrintRoutes(app, {
      service: deps.qrPrint,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.otpService !== undefined) {
    registerOtpRoutes(app, {
      service: deps.otpService,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.auditArchives !== undefined) {
    registerAuditArchiveRoutes(app, {
      service: deps.auditArchives,
      sessionResolver: app.services.sessionResolver,
    });
  }

  if (deps.workerApi !== undefined) {
    registerWorkerApiRoutes(app, deps.workerApi);
  }

  if (deps.workerTokenAdmin !== undefined) {
    registerWorkerTokenAdminRoutes(app, { service: deps.workerTokenAdmin });
  }

  if (deps.aiProvider !== undefined) {
    app.get("/v1/ai/provider", async (request, reply) => {
      const principal = await app.services.sessionResolver({
        headers: { authorization: request.headers.authorization },
      });
      const staff = requireStaff(principal);

      if (staff.role !== "owner" && staff.role !== "admin") {
        throw new ApiError("forbidden", "Only Owners and Admins can inspect AI provider status.");
      }

      reply.send({
        provider: deps.aiProvider!.config.provider,
        model: deps.aiProvider!.config.model,
        enabled: deps.aiProvider!.config.enabled,
        timeoutMs: deps.aiProvider!.config.timeoutMs,
        promptVersion: deps.aiProvider!.config.promptVersion,
      });
    });
  }

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("x-request-id", request.id);
    return payload;
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.validation !== undefined) {
      const validationError = new ApiError("validation_error", "Request validation failed.");
      reply.status(validationError.status).send(validationError.toBody(request.id));
      return;
    }

    if (error.statusCode === 413 || error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      const tooLarge = new ApiError("validation_error", "Upload exceeds size limit.", {
        status: 413,
      });
      reply.status(tooLarge.status).send(tooLarge.toBody(request.id));
      return;
    }

    if (error.statusCode === 415 || error.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      const unsupported = new ApiError("validation_error", "Unsupported media type.", {
        status: 415,
      });
      reply.status(unsupported.status).send(unsupported.toBody(request.id));
      return;
    }

    const response = toErrorResponse(error, request.id);

    if (response.statusCode >= 500) {
      request.log.error({ errorName: error.name }, "Request failed");
    }

    reply.status(response.statusCode).send(response.body);
  });

  app.setNotFoundHandler((request, reply) => {
    const error = new ApiError("not_found", "Route not found.");
    reply.status(error.status).send(error.toBody(request.id));
  });

  app.get("/health", async (request, reply) => {
    const now = deps.now === undefined ? new Date() : deps.now();
    reply.send(buildHealthResponse(now, request.id));
  });

  app.get("/ready", async (request, reply) => {
    try {
      const checks = await (deps.readinessChecks ?? defaultReadinessChecks)();
      const response = buildReadinessResponse(checks, request.id);
      reply.status(response.status === "ready" ? 200 : 503).send(response);
    } catch {
      request.log.error({ errorName: "ReadinessCheckError" }, "Readiness check failed");
      const response = buildReadinessResponse(
        { process: "ok", dependencies: "degraded" },
        request.id,
      );
      reply.status(503).send(response);
    }
  });

  app.post(
    "/v1/documents/:documentId/signed-url",
    {
      schema: {
        params: {
          type: "object",
          required: ["documentId"],
          properties: {
            documentId: { type: "string", minLength: 1 },
          },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            expiresInSeconds: { type: "integer", minimum: 30, maximum: 3600 },
          },
        },
      },
    },
    async (request, reply) => {
      if (deps.documentAccess === undefined) {
        throw new ApiError("dependency_unavailable", "Document access service is not configured.");
      }

      const principal = await app.services.sessionResolver({
        headers: { authorization: request.headers.authorization },
      });
      const params = request.params as { documentId: string };
      const body = (request.body ?? {}) as { expiresInSeconds?: number };

      if (body.expiresInSeconds !== undefined && !Number.isInteger(body.expiresInSeconds)) {
        throw new ApiError("validation_error", "Signed URL lifetime must be an integer.");
      }

      const result = await issueSignedDocumentUrl(
        principal,
        {
          documentId: params.documentId,
          ...(body.expiresInSeconds === undefined
            ? {}
            : { expiresInSeconds: body.expiresInSeconds }),
        },
        {
          repository: deps.documentAccess.repository,
          issuer: deps.documentAccess.issuer,
        },
      );

      reply.send(result);
    },
  );

  return app;
}
