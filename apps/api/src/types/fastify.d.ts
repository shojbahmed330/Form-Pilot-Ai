import type { SessionResolver } from "../auth/session.js";

declare module "fastify" {
  interface FastifyInstance {
    services: {
      sessionResolver: SessionResolver;
    };
  }
}
