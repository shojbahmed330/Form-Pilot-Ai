import type { FastifyInstance } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import { ApiError } from "../http/errors.js";
import type { StaffChatService } from "./chat-service.js";

export type ChatRouteDeps = {
  service: StaffChatService;
  sessionResolver: SessionResolver;
};

export function registerChatRoutes(app: FastifyInstance, deps: ChatRouteDeps): void {
  app.post(
    "/v1/staff/chat/message",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["message"],
          properties: {
            message: { type: "string", minLength: 1, maxLength: 2000 },
            challengeId: { type: "string", maxLength: 64 },
            sessionId: { type: "string", maxLength: 64 },
            jobId: { type: "string", maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const authorization = request.headers.authorization;
      const accessToken =
        typeof authorization === "string" && authorization.toLowerCase().startsWith("bearer ")
          ? authorization.slice(7).trim()
          : "";
      if (accessToken.length === 0) {
        throw new ApiError("unauthenticated", "Authentication is required.");
      }
      const principal = await deps.sessionResolver({
        headers: { authorization: authorization },
      });
      const body = request.body as {
        message: string;
        challengeId?: string;
        sessionId?: string;
        jobId?: string;
      };
      const chatReply = await deps.service.handleMessage(principal, accessToken, {
        message: body.message,
        ...(body.challengeId === undefined ? {} : { challengeId: body.challengeId }),
        ...(body.sessionId === undefined ? {} : { sessionId: body.sessionId }),
        ...(body.jobId === undefined ? {} : { jobId: body.jobId }),
      });
      reply.send(chatReply);
    },
  );
}
