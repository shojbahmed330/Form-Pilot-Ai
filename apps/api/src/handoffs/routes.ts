import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import { ApiError } from "../http/errors.js";
import type { HandoffService } from "./service.js";

export type HandoffRouteDeps = {
  service: HandoffService;
  sessionResolver: SessionResolver;
};

const handoffIdParams = {
  type: "object",
  required: ["handoffId"],
  properties: { handoffId: { type: "string", minLength: 1, maxLength: 100 } },
} as const;

function readBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }
  return body as Record<string, unknown>;
}

export function registerHandoffRoutes(app: FastifyInstance, deps: HandoffRouteDeps): void {
  const resolvePrincipal = (request: FastifyRequest) =>
    deps.sessionResolver({
      headers: { authorization: request.headers.authorization },
    });

  app.get(
    "/v1/handoffs/:handoffId",
    { schema: { params: handoffIdParams } },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { handoffId: string };

      if (principal?.type === "customer") {
        reply.send({ handoff: await deps.service.getForCustomer(principal, params.handoffId) });
        return;
      }

      reply.send({ handoff: await deps.service.getForStaff(principal, params.handoffId) });
    },
  );

  app.post(
    "/v1/handoffs/:handoffId/complete",
    {
      schema: {
        params: handoffIdParams,
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            evidenceHash: { type: "string", maxLength: 128 },
            actorMemberId: { type: "string", maxLength: 100 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { handoffId: string };
      const body = readBody(request);

      if (principal?.type === "customer") {
        reply.send({
          handoff: await deps.service.completeForCustomer(principal, params.handoffId, {
            evidenceHash: body.evidenceHash,
          }),
        });
        return;
      }

      reply.send({
        handoff: await deps.service.completeForStaff(principal, params.handoffId, {
          evidenceHash: body.evidenceHash,
          actorMemberId: body.actorMemberId,
        }),
      });
    },
  );

  app.post(
    "/v1/handoffs/:handoffId/remote-token",
    {
      schema: {
        params: handoffIdParams,
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            ttlSeconds: { type: "integer", minimum: 30, maximum: 900 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { handoffId: string };
      const body = readBody(request);

      if (principal?.type === "customer") {
        throw new ApiError("forbidden", "Customers cannot issue remote handoff tokens.");
      }

      const token = await deps.service.issueRemoteTokenForStaff(
        principal,
        params.handoffId,
        body.ttlSeconds,
      );
      reply.status(201).send(token);
    },
  );

  app.post(
    "/v1/handoffs/:handoffId/remote-complete",
    {
      schema: {
        params: handoffIdParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["token"],
          properties: {
            token: { type: "string", minLength: 43, maxLength: 43 },
            evidenceHash: { type: "string", maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { handoffId: string };
      const body = readBody(request);

      if (principal?.type !== "customer") {
        throw new ApiError("forbidden", "Only the customer can complete a remote handoff.");
      }

      reply.send({
        handoff: await deps.service.completeRemoteForCustomer(principal, params.handoffId, {
          token: body.token,
          evidenceHash: body.evidenceHash,
        }),
      });
    },
  );

  app.post(
    "/v1/handoffs/:handoffId/cancel",
    { schema: { params: handoffIdParams } },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { handoffId: string };

      if (principal?.type === "customer") {
        throw new ApiError("forbidden", "Customers cannot cancel internal handoff sessions.");
      }

      reply.send({ handoff: await deps.service.cancelForStaff(principal, params.handoffId) });
    },
  );

  app.post(
    "/v1/handoffs/expire-due",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          properties: { now: { type: "string", maxLength: 64 } },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const body = readBody(request);
      reply.send(await deps.service.expireDueForStaff(principal, body.now));
    },
  );
}
