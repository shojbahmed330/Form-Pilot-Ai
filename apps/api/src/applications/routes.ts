import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import type { ManualSubmissionService } from "./manual-submission.js";

export type ManualSubmissionRouteDeps = {
  service: ManualSubmissionService;
  sessionResolver: SessionResolver;
};

const applicationIdParams = {
  type: "object",
  required: ["applicationId"],
  properties: { applicationId: { type: "string", minLength: 1, maxLength: 100 } },
} as const;

export function registerManualSubmissionRoutes(
  app: FastifyInstance,
  deps: ManualSubmissionRouteDeps,
): void {
  const resolvePrincipal = (request: FastifyRequest) =>
    deps.sessionResolver({ headers: { authorization: request.headers.authorization } });

  app.post(
    "/v1/applications/:applicationId/manual-submission",
    {
      schema: {
        params: applicationIdParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["receiptReference"],
          properties: {
            receiptReference: { type: "string", minLength: 1, maxLength: 200 },
            note: { type: "string", maxLength: 1000 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { applicationId: string };
      const body = (request.body ?? {}) as { receiptReference?: unknown; note?: unknown };
      const submission = await deps.service.record(principal, {
        applicationId: params.applicationId,
        receiptReference: typeof body.receiptReference === "string" ? body.receiptReference : "",
        ...(typeof body.note === "string" ? { note: body.note } : {}),
      });
      reply.status(201).send({ submission });
    },
  );
}
