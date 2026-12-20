import type { FastifyInstance } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import { ApiError } from "../http/errors.js";
import type { BrowserRelayService } from "./relay-service.js";

export type RelayRouteDeps = {
  service: BrowserRelayService;
  sessionResolver: SessionResolver;
};

export function registerRelayRoutes(app: FastifyInstance, deps: RelayRouteDeps): void {
  app.post(
    "/v1/handoffs/:handoffId/relay-ticket",
    {
      schema: {
        params: {
          type: "object",
          required: ["handoffId"],
          additionalProperties: false,
          properties: {
            handoffId: { type: "string", minLength: 1, maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const params = request.params as { handoffId?: unknown };
      if (typeof params.handoffId !== "string") {
        throw new ApiError("validation_error", "Handoff ID is invalid.");
      }
      const principal = await deps.sessionResolver({
        headers: { authorization: request.headers.authorization },
      });
      const issued = await deps.service.issueCustomerTicket(principal, params.handoffId);
      reply.status(201).send(issued);
    },
  );
}
