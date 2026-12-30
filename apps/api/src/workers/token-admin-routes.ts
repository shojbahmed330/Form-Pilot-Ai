import type { FastifyInstance, FastifyRequest } from "fastify";
import { isUuid } from "@formpilot/shared/ids";
import { ApiError } from "../http/errors.js";
import type { WorkerTokenAdminService } from "./token-admin-service.js";

export type WorkerTokenAdminRouteDeps = {
  service: WorkerTokenAdminService;
};

function readBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return {};
  return body as Record<string, unknown>;
}

function readBearerToken(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return undefined;
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : undefined;
}

async function requireSuperAdmin(
  request: FastifyRequest,
  service: WorkerTokenAdminService,
): Promise<{ authUserId: string }> {
  const accessToken = readBearerToken(request);
  if (accessToken === undefined) {
    throw new ApiError("unauthenticated", "Super Admin sign-in is required.");
  }
  const admin = await service.resolveSuperAdmin(accessToken);
  if (admin === null) {
    throw new ApiError("forbidden", "Platform Super Admin access is required.");
  }
  return admin;
}

function requireUuid(value: unknown, message: string): string {
  if (typeof value !== "string" || !isUuid(value)) {
    throw new ApiError("validation_error", message);
  }
  return value;
}

/**
 * Super Admin panel API for shop-scoped worker tokens. Every route re-verifies
 * the caller's Supabase access token through platform_current_super_admin();
 * non-Super-Admin staff/operators/customers receive 403. Plain tokens appear
 * only once in create/rotate responses and are never logged or persisted.
 */
export function registerWorkerTokenAdminRoutes(
  app: FastifyInstance,
  deps: WorkerTokenAdminRouteDeps,
): void {
  const service = deps.service;

  app.get("/v1/platform/worker-tokens", async (request, reply) => {
    await requireSuperAdmin(request, service);
    const result = await service.listShopsWithTokens();
    reply.header("Cache-Control", "no-store").send(result);
  });

  app.post("/v1/platform/worker-tokens", async (request, reply) => {
    const admin = await requireSuperAdmin(request, service);
    const body = readBody(request);
    const shopId = requireUuid(body.shopId, "Shop ID is invalid.");
    let workerId: string | null | undefined;
    if (body.workerId !== undefined && body.workerId !== null) {
      if (typeof body.workerId !== "string") {
        throw new ApiError("validation_error", "Worker ID is invalid.");
      }
      workerId = body.workerId;
    }
    const created = await service.createToken({
      shopId,
      createdBy: admin.authUserId,
      ...(workerId === undefined ? {} : { workerId }),
    });
    reply.code(201).header("Cache-Control", "no-store").send(created);
  });

  app.post("/v1/platform/worker-tokens/:tokenId/revoke", async (request, reply) => {
    const admin = await requireSuperAdmin(request, service);
    const params = request.params as { tokenId?: unknown };
    const tokenId = requireUuid(params.tokenId, "Token ID is invalid.");
    const record = await service.revokeToken({
      tokenId,
      revokedBy: admin.authUserId,
    });
    reply.header("Cache-Control", "no-store").send({ record });
  });

  app.post("/v1/platform/worker-tokens/:tokenId/rotate", async (request, reply) => {
    const admin = await requireSuperAdmin(request, service);
    const params = request.params as { tokenId?: unknown };
    const tokenId = requireUuid(params.tokenId, "Token ID is invalid.");
    const rotated = await service.rotateToken({
      tokenId,
      createdBy: admin.authUserId,
    });
    reply.header("Cache-Control", "no-store").send(rotated);
  });
}
