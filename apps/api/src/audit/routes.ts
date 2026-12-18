import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import type { AuditArchiveService } from "./service.js";

export type AuditArchiveRouteDeps = {
  service: AuditArchiveService;
  sessionResolver: SessionResolver;
};

function readBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return {};
  return body as Record<string, unknown>;
}

export function registerAuditArchiveRoutes(
  app: FastifyInstance,
  deps: AuditArchiveRouteDeps,
): void {
  const resolvePrincipal = (request: FastifyRequest) =>
    deps.sessionResolver({
      headers: { authorization: request.headers.authorization },
    });

  app.get("/v1/audit-archives", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    reply.send({ archives: await deps.service.list(principal) });
  });

  app.post(
    "/v1/audit-archives",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            before: { type: "string", maxLength: 64 },
            limit: { type: "integer", minimum: 1, maximum: 10000 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const body = readBody(request);
      const archive = await deps.service.create(principal, {
        before: body.before,
        limit: body.limit,
      });
      reply.status(201).send({ archive });
    },
  );
}
