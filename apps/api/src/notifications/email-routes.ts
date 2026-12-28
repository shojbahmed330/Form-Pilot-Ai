import type { FastifyInstance } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import { ApiError } from "../http/errors.js";
import type { AuthEmailWorkflowService } from "./auth-email-workflows.js";

export type EmailWorkflowRouteDeps = {
  service: AuthEmailWorkflowService;
  sessionResolver: SessionResolver;
};

export function registerEmailWorkflowRoutes(
  app: FastifyInstance,
  deps: EmailWorkflowRouteDeps,
): void {
  app.get("/v1/notifications/email/status", async (_request, reply) => {
    reply.send(deps.service.getStatus());
  });

  app.post(
    "/v1/auth/register",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["email", "password", "fullName"],
          properties: {
            email: { type: "string", minLength: 3, maxLength: 320 },
            password: { type: "string", minLength: 8, maxLength: 200 },
            fullName: { type: "string", minLength: 1, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as Record<string, unknown>;
      const result = await deps.service.registerCustomer({
        email: body.email,
        password: body.password,
        fullName: body.fullName,
      });
      reply.status(201).send({ ok: true, ...result });
    },
  );

  app.post(
    "/v1/auth/password-reset",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["email"],
          properties: {
            email: { type: "string", minLength: 3, maxLength: 320 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as Record<string, unknown>;
      await deps.service.sendPasswordReset({ email: body.email });
      // Always generic to avoid account enumeration.
      reply.send({
        ok: true,
        message:
          "If an account exists for this email, a password reset link has been sent. Please check your inbox.",
      });
    },
  );

  app.post(
    "/v1/staff/invitations/email",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["email", "role", "token"],
          properties: {
            email: { type: "string", minLength: 3, maxLength: 320 },
            role: { type: "string", minLength: 3, maxLength: 20 },
            token: { type: "string", minLength: 1, maxLength: 128 },
            expiresAt: { type: "string", maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as Record<string, unknown>;
      if (
        body.role !== "owner" &&
        body.role !== "admin" &&
        body.role !== "operator" &&
        body.role !== "reviewer"
      ) {
        throw new ApiError("validation_error", "Invitation role is invalid.");
      }
      const principal = await deps.sessionResolver({
        headers: { authorization: request.headers.authorization },
      });
      const result = await deps.service.sendStaffInvitationEmail(principal, {
        email: body.email,
        role: body.role,
        token: body.token,
        ...(body.expiresAt === undefined ? {} : { expiresAt: body.expiresAt }),
      });
      reply.status(201).send({ ok: true, ...result });
    },
  );

  app.post(
    "/v1/customers/invitations/email",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["email"],
          properties: {
            email: { type: "string", minLength: 3, maxLength: 320 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as Record<string, unknown>;
      const principal = await deps.sessionResolver({
        headers: { authorization: request.headers.authorization },
      });
      const result = await deps.service.sendCustomerInvitationEmail(principal, {
        email: body.email,
      });
      reply.status(201).send({ ok: true, ...result });
    },
  );
}
