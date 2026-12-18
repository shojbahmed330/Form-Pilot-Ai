import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import { ApiError } from "../http/errors.js";
import type { AutomationOrchestratorService, CreateAutomationJobInput } from "./engine.js";
import { OrchestratorError } from "./types.js";
import type { OrchestratorErrorCode } from "./types.js";

export type AutomationRouteDeps = {
  service: AutomationOrchestratorService;
  sessionResolver: SessionResolver;
};

const ERROR_MAP: Record<
  OrchestratorErrorCode,
  "validation_error" | "forbidden" | "conflict" | "not_found"
> = {
  invalid_input: "validation_error",
  forbidden: "forbidden",
  customer_not_authorized: "forbidden",
  idempotency_conflict: "conflict",
  job_not_found: "not_found",
  job_not_active: "conflict",
  invalid_transition: "conflict",
  approval_not_required: "conflict",
  budget_exceeded: "validation_error",
};

function mapError(error: unknown): never {
  if (error instanceof ApiError) {
    throw error;
  }

  if (error instanceof OrchestratorError) {
    throw new ApiError(ERROR_MAP[error.code], error.message);
  }

  throw error;
}

function readBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }

  return body as Record<string, unknown>;
}

const jobIdParams = {
  type: "object",
  required: ["jobId"],
  properties: { jobId: { type: "string", minLength: 1, maxLength: 200 } },
} as const;

export function registerAutomationRoutes(app: FastifyInstance, deps: AutomationRouteDeps): void {
  const resolvePrincipal = (request: FastifyRequest) =>
    deps.sessionResolver({
      headers: { authorization: request.headers.authorization },
    });

  app.post(
    "/v1/automation/plan",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["instruction"],
          properties: {
            instruction: { type: "string", minLength: 1, maxLength: 2000 },
            customerId: { type: "string", minLength: 1, maxLength: 100 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const body = readBody(request);
        const result = await deps.service.previewInstruction(principal, body.instruction, {
          ...(typeof body.customerId === "string" ? { customerId: body.customerId } : {}),
        });

        reply.send(result);
      } catch (error) {
        mapError(error);
      }
    },
  );

  app.post(
    "/v1/automation/jobs",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["customerId", "instruction", "idempotencyKey"],
          properties: {
            customerId: { type: "string", minLength: 1, maxLength: 100 },
            instruction: { type: "string", minLength: 1, maxLength: 2000 },
            idempotencyKey: { type: "string", minLength: 1, maxLength: 120 },
            applicationId: { type: "string", minLength: 1, maxLength: 100 },
            maxAttempts: { type: "integer", minimum: 1, maximum: 20 },
            costBudgetCents: { type: "integer", minimum: 0, maximum: 1_000_000 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const body = readBody(request);
        const input: CreateAutomationJobInput = {
          customerId: String(body.customerId),
          instruction: String(body.instruction),
          idempotencyKey: String(body.idempotencyKey),
          ...(typeof body.applicationId === "string" ? { applicationId: body.applicationId } : {}),
          ...(typeof body.maxAttempts === "number" ? { maxAttempts: body.maxAttempts } : {}),
          ...(typeof body.costBudgetCents === "number"
            ? { costBudgetCents: body.costBudgetCents }
            : {}),
        };
        const result = await deps.service.createJob(principal, input);
        reply.status(201).send(result);
      } catch (error) {
        mapError(error);
      }
    },
  );

  app.get("/v1/automation/jobs", async (request, reply) => {
    try {
      const principal = await resolvePrincipal(request);
      const jobs = await deps.service.listJobs(principal);
      reply.send({ jobs });
    } catch (error) {
      mapError(error);
    }
  });

  app.get(
    "/v1/automation/jobs/:jobId",
    { schema: { params: jobIdParams } },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const params = request.params as { jobId: string };
        const result = await deps.service.getJob(principal, params.jobId);
        reply.send(result);
      } catch (error) {
        mapError(error);
      }
    },
  );

  app.post(
    "/v1/automation/jobs/:jobId/advance",
    { schema: { params: jobIdParams } },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const params = request.params as { jobId: string };
        const job = await deps.service.advanceJob(principal, params.jobId);
        reply.send({ job });
      } catch (error) {
        mapError(error);
      }
    },
  );

  app.post(
    "/v1/automation/jobs/:jobId/pause",
    {
      schema: {
        params: jobIdParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["reason"],
          properties: { reason: { type: "string", minLength: 1, maxLength: 500 } },
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const params = request.params as { jobId: string };
        const body = readBody(request);
        const job = await deps.service.pauseJob(principal, params.jobId, String(body.reason));
        reply.send({ job });
      } catch (error) {
        mapError(error);
      }
    },
  );

  app.post(
    "/v1/automation/jobs/:jobId/resume",
    { schema: { params: jobIdParams } },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const params = request.params as { jobId: string };
        const job = await deps.service.resumeJob(principal, params.jobId);
        reply.send({ job });
      } catch (error) {
        mapError(error);
      }
    },
  );

  app.post(
    "/v1/automation/jobs/:jobId/retry",
    { schema: { params: jobIdParams } },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const params = request.params as { jobId: string };
        const job = await deps.service.retryJob(principal, params.jobId);
        reply.send({ job });
      } catch (error) {
        mapError(error);
      }
    },
  );

  app.post(
    "/v1/automation/jobs/:jobId/cancel",
    {
      schema: {
        params: jobIdParams,
        body: {
          type: "object",
          additionalProperties: false,
          properties: { reason: { type: "string", maxLength: 500 } },
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const params = request.params as { jobId: string };
        const body = readBody(request);
        const job = await deps.service.cancelJob(
          principal,
          params.jobId,
          typeof body.reason === "string" ? body.reason : undefined,
        );
        reply.send({ job });
      } catch (error) {
        mapError(error);
      }
    },
  );

  app.post(
    "/v1/automation/jobs/:jobId/approve",
    { schema: { params: jobIdParams } },
    async (request, reply) => {
      try {
        const principal = await resolvePrincipal(request);
        const params = request.params as { jobId: string };
        const job = await deps.service.approveJob(principal, params.jobId);
        reply.send({ job });
      } catch (error) {
        mapError(error);
      }
    },
  );
}
