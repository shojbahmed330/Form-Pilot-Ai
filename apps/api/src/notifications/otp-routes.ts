import type { FastifyInstance } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import type { ApplicationApprovalOtpService } from "./otp-service.js";

export type OtpRouteDeps = {
  service: ApplicationApprovalOtpService;
  sessionResolver: SessionResolver;
};

export function registerOtpRoutes(app: FastifyInstance, deps: OtpRouteDeps): void {
  app.get("/v1/notifications/otp/status", async (_request, reply) => {
    reply.send(deps.service.getStatus());
  });

  app.post(
    "/v1/applications/:applicationId/customer-approval-otp",
    {
      schema: {
        params: {
          type: "object",
          required: ["applicationId"],
          properties: {
            applicationId: { type: "string", minLength: 1, maxLength: 64 },
          },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            channel: { type: "string", enum: ["any", "email", "sms"] },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await deps.sessionResolver({
        headers: { authorization: request.headers.authorization },
      });
      const params = request.params as { applicationId: string };
      const body = (request.body ?? {}) as { channel?: unknown };
      const result = await deps.service.sendApplicationApprovalOtp(principal, {
        applicationId: params.applicationId,
        ...(body.channel === undefined ? {} : { channel: body.channel }),
      });
      reply.status(201).send({ ok: true, ...result });
    },
  );

  app.post(
    "/v1/applications/:applicationId/customer-approval-otp/verify",
    {
      schema: {
        params: {
          type: "object",
          required: ["applicationId"],
          properties: {
            applicationId: { type: "string", minLength: 1, maxLength: 64 },
          },
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["challengeId", "code"],
          properties: {
            challengeId: { type: "string", minLength: 1, maxLength: 64 },
            code: { type: "string", minLength: 1, maxLength: 12 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await deps.sessionResolver({
        headers: { authorization: request.headers.authorization },
      });
      const params = request.params as { applicationId: string };
      const body = request.body as { challengeId: unknown; code: unknown };
      const result = await deps.service.verifyApplicationApprovalOtp(principal, {
        applicationId: params.applicationId,
        challengeId: body.challengeId,
        code: body.code,
      });
      reply.send({ ok: true, ...result });
    },
  );
}
