import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SessionResolver } from "../auth/session.js";
import { ApiError } from "../http/errors.js";
import type { StaffChatService } from "./chat-service.js";

export type ChatRouteDeps = {
  service: StaffChatService;
  sessionResolver: SessionResolver;
  streamDelayMs?: number;
};

const messageBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["message"],
  properties: {
    message: { type: "string", minLength: 1, maxLength: 2000 },
    challengeId: { type: "string", maxLength: 64 },
    sessionId: { type: "string", maxLength: 64 },
    jobId: { type: "string", maxLength: 64 },
    conversationId: { type: "string", maxLength: 64 },
  },
} as const;

function sleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

const conversationParams = {
  type: "object",
  required: ["conversationId"],
  properties: {
    conversationId: { type: "string", minLength: 1, maxLength: 64 },
  },
} as const;

export function registerChatRoutes(app: FastifyInstance, deps: ChatRouteDeps): void {
  const resolvePrincipal = (request: FastifyRequest) =>
    deps.sessionResolver({ headers: { authorization: request.headers.authorization } });

  const resolveMessageInput = async (request: FastifyRequest) => {
    const authorization = request.headers.authorization;
    const accessToken =
      typeof authorization === "string" && authorization.toLowerCase().startsWith("bearer ")
        ? authorization.slice(7).trim()
        : "";
    if (accessToken.length === 0) {
      throw new ApiError("unauthenticated", "Authentication is required.");
    }
    const principal = await resolvePrincipal(request);
    const body = request.body as {
      message: string;
      challengeId?: string;
      sessionId?: string;
      jobId?: string;
      conversationId?: string;
    };
    return {
      principal,
      accessToken,
      input: {
        message: body.message,
        ...(body.challengeId === undefined ? {} : { challengeId: body.challengeId }),
        ...(body.sessionId === undefined ? {} : { sessionId: body.sessionId }),
        ...(body.jobId === undefined ? {} : { jobId: body.jobId }),
        ...(body.conversationId === undefined ? {} : { conversationId: body.conversationId }),
      },
    };
  };

  app.post(
    "/v1/staff/chat/message",
    { schema: { body: messageBodySchema } },
    async (request, reply) => {
      const { principal, accessToken, input } = await resolveMessageInput(request);
      const chatReply = await deps.service.handleMessage(principal, accessToken, input);
      reply.send(chatReply);
    },
  );

  app.post(
    "/v1/staff/chat/stream",
    { schema: { body: messageBodySchema } },
    async (request, reply) => {
      const { principal, accessToken, input } = await resolveMessageInput(request);
      const chatReply = await deps.service.handleMessage(principal, accessToken, input);

      const raw = reply.raw;
      const headers: Record<string, string> = {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      };
      const allowOrigin = reply.getHeader("access-control-allow-origin");
      if (typeof allowOrigin === "string") headers["Access-Control-Allow-Origin"] = allowOrigin;
      const vary = reply.getHeader("vary");
      if (typeof vary === "string") headers.Vary = vary;
      reply.hijack();
      raw.writeHead(200, headers);

      let closed = false;
      request.raw.on("close", () => {
        closed = true;
      });
      const send = (event: string, data: unknown) => {
        if (closed || raw.writableEnded) return;
        raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      send("start", { conversationId: chatReply.conversationId ?? null });
      const characters = Array.from(chatReply.reply);
      const chunkSize = 18;
      for (let index = 0; index < characters.length && !closed; index += chunkSize) {
        send("delta", { text: characters.slice(index, index + chunkSize).join("") });
        await sleep(deps.streamDelayMs ?? 12);
      }
      send("done", chatReply);
      if (!raw.writableEnded) raw.end();
    },
  );

  app.get("/v1/staff/chat/conversations", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    const conversations = await deps.service.listConversations(principal);
    reply.send({ conversations });
  });

  app.post(
    "/v1/staff/chat/conversations",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          properties: { title: { type: "string", minLength: 1, maxLength: 200 } },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const body = (request.body ?? {}) as { title?: unknown };
      const conversation = await deps.service.createConversation(principal, body.title);
      reply.status(201).send({ ok: true, conversation });
    },
  );

  app.get(
    "/v1/staff/chat/conversations/:conversationId",
    { schema: { params: conversationParams } },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { conversationId: string };
      const detail = await deps.service.getConversation(principal, params.conversationId);
      reply.send(detail);
    },
  );

  app.patch(
    "/v1/staff/chat/conversations/:conversationId",
    {
      schema: {
        params: conversationParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: { title: { type: "string", minLength: 1, maxLength: 200 } },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { conversationId: string };
      const body = request.body as { title: unknown };
      const conversation = await deps.service.renameConversation(
        principal,
        params.conversationId,
        body.title,
      );
      reply.send({ ok: true, conversation });
    },
  );

  app.delete(
    "/v1/staff/chat/conversations/:conversationId",
    { schema: { params: conversationParams } },
    async (request, reply) => {
      const principal = await resolvePrincipal(request);
      const params = request.params as { conversationId: string };
      await deps.service.deleteConversation(principal, params.conversationId);
      reply.send({ ok: true });
    },
  );
}
