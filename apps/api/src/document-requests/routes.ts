import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import { ApiError } from "../http/errors.js";
import type {
  CreateDocumentRequestInput,
  CreateRequirementSetInput,
  DocumentRequestService,
  IssueUploadTokenInput,
} from "./service.js";
import {
  REQUIREMENT_SET_STATUSES,
  UPLOAD_TOKEN_MAX_TTL_SECONDS,
  UPLOAD_TOKEN_MAX_USES,
} from "@formpilot/shared/requirements";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type DocumentRequestRouteDeps = {
  service: DocumentRequestService;
  sessionResolver: SessionResolver;
};

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new ApiError("validation_error", `${label} is invalid.`);
  }

  return value;
}

function readBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }

  return body as Record<string, unknown>;
}

const requestIdParams = {
  type: "object",
  required: ["requestId"],
  properties: { requestId: { type: "string", minLength: 1 } },
} as const;

const applicationIdParams = {
  type: "object",
  required: ["applicationId"],
  properties: { applicationId: { type: "string", minLength: 1 } },
} as const;

/**
 * Step 2 operator-facing HTTP surface. Every route resolves the principal from
 * the authorization header and delegates authorization to the trusted service;
 * the QR token is returned once to the requesting staff member and is never
 * stored (only its SHA-256 digest is persisted).
 */
export function registerDocumentRequestRoutes(
  app: FastifyInstance,
  deps: DocumentRequestRouteDeps,
): void {
  const resolvePrincipal = (request: FastifyRequest) =>
    deps.sessionResolver({
      headers: { authorization: request.headers.authorization },
    });

  app.post(
    "/v1/applications/:applicationId/requirement-sets",
    {
      schema: {
        params: applicationIdParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["version", "items"],
          properties: {
            version: { type: "integer", minimum: 1 },
            status: { type: "string", enum: [...REQUIREMENT_SET_STATUSES] },
            integrationRevision: { type: "string", minLength: 1, maxLength: 200 },
            items: { type: "array", items: { type: "object" } },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { applicationId: string };
      const body = readBody(request);
      const input: CreateRequirementSetInput = {
        version: Number(body.version),
        items: Array.isArray(body.items) ? body.items : [],
        ...(typeof body.status === "string"
          ? {
              status: body.status as NonNullable<CreateRequirementSetInput["status"]>,
            }
          : {}),
        ...(typeof body.integrationRevision === "string"
          ? { integrationRevision: body.integrationRevision }
          : {}),
      };

      const result = await deps.service.createRequirementSet(
        principal,
        requireUuid(params.applicationId, "Application ID"),
        input,
      );

      reply.status(201).send(result);
    },
  );

  app.post(
    "/v1/applications/:applicationId/gap-reports",
    { schema: { params: applicationIdParams } },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { applicationId: string };
      const result = await deps.service.createGapReport(
        principal,
        requireUuid(params.applicationId, "Application ID"),
      );

      reply.status(201).send(result);
    },
  );

  app.post(
    "/v1/document-requests",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["applicationId", "gapReportId", "expiresInDays"],
          properties: {
            applicationId: { type: "string", minLength: 1 },
            gapReportId: { type: "string", minLength: 1 },
            expiresInDays: { type: "integer", minimum: 1, maximum: 30 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const body = readBody(request);
      const input: CreateDocumentRequestInput = {
        applicationId: requireUuid(body.applicationId, "Application ID"),
        gapReportId: requireUuid(body.gapReportId, "Gap report ID"),
        expiresInDays: Number(body.expiresInDays),
      };

      const result = await deps.service.createDocumentRequest(principal, input);
      reply.status(201).send(result);
    },
  );

  app.post(
    "/v1/document-requests/:requestId/upload-token",
    {
      schema: {
        params: requestIdParams,
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            ttlSeconds: { type: "integer", minimum: 1 },
            maxUses: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { requestId: string };
      const body = readBody(request);
      const input: IssueUploadTokenInput = {
        ttlSeconds:
          body.ttlSeconds === undefined ? UPLOAD_TOKEN_MAX_TTL_SECONDS : Number(body.ttlSeconds),
        maxUses: body.maxUses === undefined ? UPLOAD_TOKEN_MAX_USES : Number(body.maxUses),
      };

      const issued = await deps.service.issueUploadToken(
        principal,
        requireUuid(params.requestId, "Document request ID"),
        input,
      );

      reply.send(issued);
    },
  );

  app.get(
    "/v1/document-requests/:requestId",
    { schema: { params: requestIdParams } },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { requestId: string };
      const result = await deps.service.getDocumentRequest(
        principal,
        requireUuid(params.requestId, "Document request ID"),
      );

      reply.send(result);
    },
  );

  app.post(
    "/v1/document-requests/:requestId/refresh",
    { schema: { params: requestIdParams } },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { requestId: string };
      const result = await deps.service.refreshDocumentRequest(
        principal,
        requireUuid(params.requestId, "Document request ID"),
      );

      reply.send(result);
    },
  );

  app.post(
    "/v1/document-requests/:requestId/cancel",
    {
      schema: {
        params: requestIdParams,
        body: {
          type: "object",
          properties: { reason: { type: "string", maxLength: 500 } },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { requestId: string };

      const result = await deps.service.cancelDocumentRequest(
        principal,
        requireUuid(params.requestId, "Document request ID"),
      );

      reply.send(result);
    },
  );
}
