import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import type { WorkerPool } from "@formpilot/shared/job-token";
import { ApiError } from "../http/errors.js";
import type { JobTokenIssuer } from "./job-token-issuer.js";
import type { WorkerApiService } from "./service.js";

export type WorkerRouteDeps = {
  service: WorkerApiService;
  issuer: JobTokenIssuer;
  workerApiToken: string;
};

const WORKER_POOLS: readonly WorkerPool[] = ["ai", "browser"];

function readBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return {};
  return body as Record<string, unknown>;
}

function requireWorkerToken(request: FastifyRequest, expected: string): void {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) {
    throw new ApiError("unauthenticated", "Worker authentication is required.");
  }
  const provided = header.slice("Bearer ".length);
  const expectedBuffer = Buffer.from(expected, "utf8");
  const providedBuffer = Buffer.from(provided, "utf8");
  if (
    expectedBuffer.length === 0 ||
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    throw new ApiError("forbidden", "Worker authentication failed.");
  }
}

function parseWorker(body: Record<string, unknown>): WorkerIdentity {
  const workerId = body.workerId;
  const pool = body.pool;
  const instanceId = body.instanceId;
  const version = body.version;
  if (
    typeof workerId !== "string" ||
    workerId.trim().length === 0 ||
    workerId.length > 120 ||
    typeof pool !== "string" ||
    !WORKER_POOLS.includes(pool as WorkerPool) ||
    typeof instanceId !== "string" ||
    instanceId.trim().length === 0 ||
    instanceId.length > 120 ||
    typeof version !== "string" ||
    version.trim().length === 0 ||
    version.length > 60
  ) {
    throw new ApiError("validation_error", "Worker identity is invalid.");
  }
  return {
    workerId: workerId.trim(),
    pool: pool as WorkerPool,
    instanceId: instanceId.trim(),
    version: version.trim(),
  };
}

function parseLeaseInput(value: unknown): Lease {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("validation_error", "Worker lease is invalid.");
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.leaseId !== "string" ||
    typeof record.jobId !== "string" ||
    typeof record.workerId !== "string" ||
    typeof record.instanceId !== "string" ||
    typeof record.attempt !== "number" ||
    typeof record.expiresAt !== "string"
  ) {
    throw new ApiError("validation_error", "Worker lease is invalid.");
  }
  return {
    leaseId: record.leaseId,
    jobId: record.jobId,
    workerId: record.workerId,
    instanceId: record.instanceId,
    attempt: record.attempt,
    expiresAt: record.expiresAt,
  };
}

function validateClaim(value: unknown): { claim: JobClaim; jobToken: string } | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("dependency_unavailable", "Worker claim response was invalid.");
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.jobToken !== "string" ||
    typeof record.claim !== "object" ||
    record.claim === null
  ) {
    throw new ApiError("dependency_unavailable", "Worker claim response was invalid.");
  }
  return { claim: record.claim as JobClaim, jobToken: record.jobToken };
}

export function registerWorkerApiRoutes(app: FastifyInstance, deps: WorkerRouteDeps): void {
  const guard = (request: FastifyRequest) => requireWorkerToken(request, deps.workerApiToken);

  app.get("/internal/v1/workers/jwks", async (request, reply) => {
    guard(request);
    reply.send(deps.issuer.jwks());
  });

  app.post("/internal/v1/workers/claim", async (request, reply) => {
    guard(request);
    const worker = parseWorker(readBody(request));
    const claimed = await deps.service.claim(worker);
    reply.send({ job: validateClaim(claimed) });
  });

  app.post("/internal/v1/workers/context", async (request, reply) => {
    guard(request);
    const body = readBody(request);
    if (
      typeof body.jobId !== "string" ||
      typeof body.tenantId !== "string" ||
      typeof body.workerId !== "string" ||
      typeof body.instanceId !== "string" ||
      typeof body.leaseId !== "string"
    ) {
      throw new ApiError("validation_error", "Worker context request is invalid.");
    }
    const context = await deps.service.loadContext({
      jobId: body.jobId,
      tenantId: body.tenantId,
      workerId: body.workerId,
      instanceId: body.instanceId,
      leaseId: body.leaseId,
    });
    reply.send({ context });
  });

  app.post("/internal/v1/workers/heartbeat", async (request, reply) => {
    guard(request);
    const body = readBody(request);
    const lease = await deps.service.heartbeat(parseLeaseInput(body.lease));
    reply.send({ lease });
  });

  app.post("/internal/v1/workers/complete", async (request, reply) => {
    guard(request);
    const body = readBody(request);
    await deps.service.complete(parseLeaseInput(body.lease));
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/fail", async (request, reply) => {
    guard(request);
    const body = readBody(request);
    const reason = typeof body.reason === "string" ? body.reason : "worker_failed";
    await deps.service.fail(parseLeaseInput(body.lease), reason);
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/cancel", async (request, reply) => {
    guard(request);
    const body = readBody(request);
    await deps.service.cancel(parseLeaseInput(body.lease));
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/replay/consume", async (request, reply) => {
    guard(request);
    const body = readBody(request);
    if (typeof body.jtiHash !== "string" || typeof body.expiresAt !== "number") {
      throw new ApiError("validation_error", "Replay request is invalid.");
    }
    const result = await deps.service.consumeReplay(body.jtiHash, body.expiresAt);
    reply.send({ result });
  });

  app.post("/internal/v1/workers/revocation/check", async (request, reply) => {
    guard(request);
    const body = readBody(request);
    if (
      typeof body.jtiHash !== "string" ||
      typeof body.jobId !== "string" ||
      typeof body.authorizationVersion !== "number" ||
      typeof body.expectedAuthorizationVersion !== "number" ||
      typeof body.attempt !== "number" ||
      typeof body.expiresAt !== "number"
    ) {
      throw new ApiError("validation_error", "Revocation check request is invalid.");
    }
    const status = await deps.service.checkRevocation({
      jtiHash: body.jtiHash,
      jobId: body.jobId,
      authorizationVersion: body.authorizationVersion,
      expectedAuthorizationVersion: body.expectedAuthorizationVersion,
      attempt: body.attempt,
      expiresAt: body.expiresAt,
    });
    reply.send({ status });
  });

  app.post("/internal/v1/workers/jobs/:jobId/revoke", async (request, reply) => {
    guard(request);
    const params = request.params as { jobId?: unknown };
    const body = readBody(request);
    if (typeof params.jobId !== "string") {
      throw new ApiError("validation_error", "Job ID is invalid.");
    }
    const result = await deps.service.revokeJob(
      params.jobId,
      typeof body.reason === "string" ? body.reason : "revoked",
    );
    reply.send({ ok: true, authorizationVersion: result.authorizationVersion });
  });
}
