import type { FastifyInstance } from "fastify";
import type { StaffInvitationOnboardingService } from "./staff-invitation-onboarding.js";

export type StaffInvitationRouteDeps = {
  service: StaffInvitationOnboardingService;
};

export function registerStaffInvitationRoutes(
  app: FastifyInstance,
  deps: StaffInvitationRouteDeps,
): void {
  app.post(
    "/v1/staff/invitations/inspect",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["token"],
          properties: {
            token: { type: "string", minLength: 1, maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as { token: unknown };
      const invitation = await deps.service.inspectInvitation(body.token);
      reply.send({ ok: true, invitation });
    },
  );

  app.post(
    "/v1/staff/invitations/accept",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["token", "fullName", "password"],
          properties: {
            token: { type: "string", minLength: 1, maxLength: 128 },
            fullName: { type: "string", minLength: 1, maxLength: 200 },
            password: { type: "string", minLength: 8, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as {
        token: unknown;
        fullName: unknown;
        password: unknown;
      };
      const accepted = await deps.service.acceptNewAccount(body);
      reply.status(201).send({ ok: true, ...accepted });
    },
  );
}
