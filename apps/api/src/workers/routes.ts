import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import type { JobTokenClaims, WorkerPool } from "@formpilot/shared/job-token";
import { ApiError } from "../http/errors.js";
import { WorkerAuthRateLimiter } from "./auth-rate-limit.js";
import type { JobTokenIssuer } from "./job-token-issuer.js";
import type { WorkerApiService } from "./service.js";
import type { DbWorkerTokenAuth } from "./token-service.js";

export type WorkerRouteAuth =
  | DbWorkerTokenAuth
  | {
      kind: "legacy";
      tokenId: null;
      shopId: null;
      organizationId: null;
      workerId: null;
      tokenPrefix: null;
    };

export type WorkerRouteDeps = {
  service: WorkerApiService;
  issuer: JobTokenIssuer;
  workerApiToken: string;
  /** Optional additional legacy env tokens accepted by the same guard. */
  workerApiTokens?: readonly string[];
  /** Database-backed shop-scoped token verification (Super Admin panel tokens). */
  tokenService?: { authenticate(token: string): Promise<DbWorkerTokenAuth | null> };
  /** When false, WORKER_API_TOKEN(S) are rejected (database tokens only). */
  legacyWorkerTokensEnabled?: boolean;
  authRateLimiter?: WorkerAuthRateLimiter;
};

const WORKER_POOLS: readonly WorkerPool[] = ["ai", "browser"];

function readBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return {};
  return body as Record<string, unknown>;
}

function legacyTokenMatches(provided: string, candidates: readonly string[]): boolean {
  const providedBuffer = Buffer.from(provided, "utf8");
  let matched = false;
  for (const candidate of candidates) {
    const expectedBuffer = Buffer.from(candidate, "utf8");
    if (
      expectedBuffer.length > 0 &&
      providedBuffer.length === expectedBuffer.length &&
      timingSafeEqual(expectedBuffer, providedBuffer)
    ) {
      matched = true;
    }
  }
  return matched;
}

function requireJobToken(
  request: FastifyRequest,
  issuer: JobTokenIssuer,
  expectedJobId?: string,
): JobTokenClaims {
  const header = request.headers["x-worker-job-token"];
  if (typeof header !== "string" || header.trim().length === 0) {
    throw new ApiError("unauthenticated", "Job token authentication is required.");
  }
  let claims: JobTokenClaims;
  try {
    claims = issuer.verify(header.trim());
  } catch {
    throw new ApiError("forbidden", "Job token verification failed.");
  }
  if (expectedJobId !== undefined && claims.sub !== expectedJobId) {
    throw new ApiError("forbidden", "Job token does not match the requested job.");
  }
  return claims;
}

function requireStringField(body: Record<string, unknown>, field: string): string {
  const value = body[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ApiError("validation_error", `Worker request field ${field} is required.`);
  }
  return value;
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
  const additionalTokens = deps.workerApiTokens ?? [];
  const legacyTokensEnabled = deps.legacyWorkerTokensEnabled !== false;
  const limiter = deps.authRateLimiter ?? new WorkerAuthRateLimiter();

  const guard = async (request: FastifyRequest): Promise<WorkerRouteAuth> => {
    const key = request.ip || "unknown";
    if (limiter.isBlocked(key)) {
      throw new ApiError("rate_limited", "Too many failed worker authentication attempts.");
    }
    const header = request.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) {
      limiter.recordFailure(key);
      throw new ApiError("unauthenticated", "Worker authentication is required.");
    }
    const provided = header.slice("Bearer ".length).trim();
    let auth: WorkerRouteAuth | null = null;
    if (provided.length > 0 && deps.tokenService !== undefined) {
      const dbAuth = await deps.tokenService.authenticate(provided);
      if (dbAuth !== null) auth = dbAuth;
    }
    if (
      auth === null &&
      legacyTokensEnabled &&
      provided.length > 0 &&
      legacyTokenMatches(provided, [deps.workerApiToken, ...additionalTokens])
    ) {
      auth = {
        kind: "legacy",
        tokenId: null,
        shopId: null,
        organizationId: null,
        workerId: null,
        tokenPrefix: null,
      };
    }
    if (auth === null) {
      limiter.recordFailure(key);
      throw new ApiError("unauthenticated", "Worker authentication failed.");
    }
    limiter.recordSuccess(key);
    return auth;
  };

  const guardLegacy = async (request: FastifyRequest): Promise<void> => {
    const auth = await guard(request);
    if (auth.kind === "db") {
      throw new ApiError("forbidden", "Worker token is only authorized for browser jobs.");
    }
  };

  const assertOrgScope = (auth: WorkerRouteAuth, tenantId: string): void => {
    if (auth.kind === "db" && auth.organizationId !== tenantId) {
      throw new ApiError("forbidden", "Worker token is not authorized for this job.");
    }
  };

  const assertClaimsScope = (auth: WorkerRouteAuth, claims: JobTokenClaims): void => {
    assertOrgScope(auth, claims.tenant_id);
  };

  const scopedOrg = (auth: WorkerRouteAuth): string | undefined =>
    auth.kind === "db" ? auth.organizationId : undefined;

  app.get("/internal/v1/workers/jwks", async (request, reply) => {
    await guard(request);
    reply.send(deps.issuer.jwks());
  });

  app.post("/internal/v1/workers/claim", async (request, reply) => {
    const auth = await guard(request);
    const worker = parseWorker(readBody(request));
    if (auth.kind === "db" && worker.pool !== "browser") {
      throw new ApiError("forbidden", "Worker token is only authorized for browser jobs.");
    }
    const organizationId = scopedOrg(auth);
    const claimed = await deps.service.claim(
      worker,
      organizationId === undefined ? {} : { organizationId },
    );
    reply.send({ job: validateClaim(claimed) });
  });

  app.post("/internal/v1/workers/context", async (request, reply) => {
    const auth = await guard(request);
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
    assertOrgScope(auth, body.tenantId);
    const context = await deps.service.loadContext(
      {
        jobId: body.jobId,
        tenantId: body.tenantId,
        workerId: body.workerId,
        instanceId: body.instanceId,
        leaseId: body.leaseId,
      },
      scopedOrg(auth),
    );
    reply.send({ context });
  });

  app.post("/internal/v1/workers/heartbeat", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    const lease = await deps.service.heartbeat(parseLeaseInput(body.lease), scopedOrg(auth));
    reply.send({ lease });
  });

  app.post("/internal/v1/workers/complete", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    await deps.service.complete(parseLeaseInput(body.lease), scopedOrg(auth));
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/fail", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    const reason = typeof body.reason === "string" ? body.reason : "worker_failed";
    await deps.service.fail(parseLeaseInput(body.lease), reason, scopedOrg(auth));
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/cancel", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    await deps.service.cancel(parseLeaseInput(body.lease), scopedOrg(auth));
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/replay/consume", async (request, reply) => {
    await guard(request);
    const body = readBody(request);
    if (typeof body.jtiHash !== "string" || typeof body.expiresAt !== "number") {
      throw new ApiError("validation_error", "Replay request is invalid.");
    }
    const result = await deps.service.consumeReplay(body.jtiHash, body.expiresAt);
    reply.send({ result });
  });

  app.post("/internal/v1/workers/revocation/check", async (request, reply) => {
    await guard(request);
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

  app.post("/internal/v1/workers/bundle", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    const input = {
      tenantId: requireStringField(body, "tenantId"),
      customerId: requireStringField(body, "customerId"),
      applicationId: requireStringField(body, "applicationId"),
      jobId: requireStringField(body, "jobId"),
      snapshotId: requireStringField(body, "snapshotId"),
      snapshotHash: requireStringField(body, "snapshotHash"),
      integrationId: requireStringField(body, "integrationId"),
    };
    const claims = requireJobToken(request, deps.issuer, input.jobId);
    assertClaimsScope(auth, claims);
    const bundle = await deps.service.loadBrowserBundle(claims, input);
    reply.send({ bundle });
  });

  app.post("/internal/v1/workers/submission/authorize", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    const input = {
      tenantId: requireStringField(body, "tenantId"),
      customerId: requireStringField(body, "customerId"),
      applicationId: requireStringField(body, "applicationId"),
      jobId: requireStringField(body, "jobId"),
      snapshotId: requireStringField(body, "snapshotId"),
      snapshotHash: requireStringField(body, "snapshotHash"),
      integrationId: requireStringField(body, "integrationId"),
      integrationRevisionId: requireStringField(body, "integrationRevisionId"),
      idempotencyKey: requireStringField(body, "idempotencyKey"),
    };
    const claims = requireJobToken(request, deps.issuer, input.jobId);
    assertClaimsScope(auth, claims);
    const decision = await deps.service.authorizeSubmission(claims, input);
    reply.send({ decision });
  });

  app.post("/internal/v1/workers/submission/mark-external-started", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    const attemptId = requireStringField(body, "attemptId");
    const claims = requireJobToken(
      request,
      deps.issuer,
      typeof body.jobId === "string" ? body.jobId : undefined,
    );
    assertClaimsScope(auth, claims);
    await deps.service.markSubmissionExternalStarted(claims, attemptId);
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/submission/record-result", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    const attemptId = requireStringField(body, "attemptId");
    const status = requireStringField(body, "status");
    if (
      status !== "submitted" &&
      status !== "failed" &&
      status !== "cancelled" &&
      status !== "needs_review"
    ) {
      throw new ApiError("validation_error", "Submission result status is invalid.");
    }
    if (
      body.evidence === null ||
      typeof body.evidence !== "object" ||
      Array.isArray(body.evidence)
    ) {
      throw new ApiError("validation_error", "Submission evidence must be an object.");
    }
    const claims = requireJobToken(
      request,
      deps.issuer,
      typeof body.jobId === "string" ? body.jobId : undefined,
    );
    assertClaimsScope(auth, claims);
    await deps.service.recordSubmissionResult(claims, {
      attemptId,
      status,
      ...(typeof body.receiptReference === "string"
        ? { receiptReference: body.receiptReference }
        : {}),
      evidence: body.evidence as Record<string, unknown>,
      ...(typeof body.errorCode === "string" ? { errorCode: body.errorCode } : {}),
    });
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/handoff", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    const input = {
      tenantId: requireStringField(body, "tenantId"),
      customerId: requireStringField(body, "customerId"),
      applicationId: requireStringField(body, "applicationId"),
      jobId: requireStringField(body, "jobId"),
      handoffType: requireStringField(body, "handoffType"),
      mode: requireStringField(body, "mode"),
      reason: requireStringField(body, "reason"),
      expiresAt: requireStringField(body, "expiresAt"),
      ...(typeof body.instructions === "string" ? { instructions: body.instructions } : {}),
    };
    if (input.mode !== "assisted_kiosk" && input.mode !== "remote_handoff") {
      throw new ApiError("validation_error", "Handoff mode is invalid.");
    }
    const claims = requireJobToken(request, deps.issuer, input.jobId);
    assertClaimsScope(auth, claims);
    const handoff = await deps.service.createHandoff(claims, {
      ...input,
      mode: input.mode,
    });
    reply.send({ handoff });
  });

  app.get("/internal/v1/workers/documents/:documentVersionId", async (request, reply) => {
    const auth = await guard(request);
    const params = request.params as { documentVersionId?: unknown };
    if (typeof params.documentVersionId !== "string") {
      throw new ApiError("validation_error", "Document version ID is invalid.");
    }
    const claims = requireJobToken(request, deps.issuer);
    assertClaimsScope(auth, claims);
    const document = await deps.service.loadAuthorizedDocument(claims, params.documentVersionId);
    reply
      .header("content-type", document.mimeType)
      .header("cache-control", "no-store")
      .header("x-content-type-options", "nosniff")
      .send(document.bytes);
  });

  app.post("/internal/v1/workers/jobs/:jobId/revoke", async (request, reply) => {
    const auth = await guard(request);
    const params = request.params as { jobId?: unknown };
    const body = readBody(request);
    if (typeof params.jobId !== "string") {
      throw new ApiError("validation_error", "Job ID is invalid.");
    }
    const result = await deps.service.revokeJob(
      params.jobId,
      typeof body.reason === "string" ? body.reason : "revoked",
      scopedOrg(auth),
    );
    reply.send({ ok: true, authorizationVersion: result.authorizationVersion });
  });

  // API-mediated background AI worker endpoints (Decision #8).
  app.post("/internal/v1/workers/ai/claim", async (request, reply) => {
    await guardLegacy(request);
    const worker = parseWorker(readBody(request));
    if (worker.pool !== "ai") {
      throw new ApiError("validation_error", "AI worker claim requires the ai pool.");
    }
    const claimed = await deps.service.ai.claim(worker);
    reply.send({ job: validateClaim(claimed) });
  });

  app.post("/internal/v1/workers/ai/context", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    if (
      typeof body.jobId !== "string" ||
      typeof body.tenantId !== "string" ||
      typeof body.workerId !== "string" ||
      typeof body.instanceId !== "string" ||
      typeof body.leaseId !== "string"
    ) {
      throw new ApiError("validation_error", "AI worker context request is invalid.");
    }
    const context = await deps.service.ai.loadContext({
      jobId: body.jobId,
      tenantId: body.tenantId,
      workerId: body.workerId,
      instanceId: body.instanceId,
      leaseId: body.leaseId,
    });
    reply.send({ context });
  });

  app.post("/internal/v1/workers/ai/heartbeat", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    const lease = await deps.service.ai.heartbeat(parseLeaseInput(body.lease));
    reply.send({ lease });
  });

  app.post("/internal/v1/workers/ai/complete", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    await deps.service.ai.complete(parseLeaseInput(body.lease));
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/ai/fail", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    const reason = typeof body.reason === "string" ? body.reason : "ai_job_failed";
    await deps.service.ai.fail(parseLeaseInput(body.lease), reason);
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/ai/retry", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    const retryAfterMs =
      typeof body.retryAfterMs === "number" && Number.isFinite(body.retryAfterMs)
        ? body.retryAfterMs
        : 1000;
    await deps.service.ai.retry(
      parseLeaseInput(body.lease),
      typeof body.reason === "string" ? body.reason : "ai_job_failed",
      retryAfterMs,
    );
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/ai/cancel", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    await deps.service.ai.cancel(parseLeaseInput(body.lease));
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/ai/inputs", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    const claims = requireJobToken(
      request,
      deps.issuer,
      typeof body.jobId === "string" ? body.jobId : undefined,
    );
    const inputs = await deps.service.ai.loadInputs(claims);
    reply.send({ inputs });
  });

  app.post("/internal/v1/workers/ai/consent", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    const claims = requireJobToken(
      request,
      deps.issuer,
      typeof body.jobId === "string" ? body.jobId : undefined,
    );
    const decision = await deps.service.ai.checkConsent(claims, {
      tenantId: body.tenantId,
      customerId: body.customerId,
      purpose: body.purpose,
      ...(body.policyVersionId === undefined ? {} : { policyVersionId: body.policyVersionId }),
    });
    reply.send({ decision });
  });

  app.get("/internal/v1/workers/ai/documents/:documentVersionId", async (request, reply) => {
    await guardLegacy(request);
    const params = request.params as { documentVersionId?: unknown };
    if (typeof params.documentVersionId !== "string") {
      throw new ApiError("validation_error", "Document version ID is invalid.");
    }
    const claims = requireJobToken(request, deps.issuer);
    const document = await deps.service.ai.loadDocument(claims, params.documentVersionId);
    reply
      .header("content-type", document.mimeType)
      .header("cache-control", "no-store")
      .header("x-content-type-options", "nosniff")
      .send(document.bytes);
  });

  app.post("/internal/v1/workers/ai/audit", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    const claims = requireJobToken(
      request,
      deps.issuer,
      typeof body.jobId === "string" ? body.jobId : undefined,
    );
    const record = body.record ?? body;
    await deps.service.ai.recordAudit(claims, record);
    reply.send({ ok: true });
  });

  app.post("/internal/v1/workers/ai/revocation/check", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    if (
      typeof body.jobId !== "string" ||
      typeof body.authorizationVersion !== "number" ||
      typeof body.expectedAuthorizationVersion !== "number" ||
      typeof body.attempt !== "number" ||
      typeof body.expiresAt !== "number"
    ) {
      throw new ApiError("validation_error", "AI revocation check request is invalid.");
    }
    const status = await deps.service.ai.checkRevocation({
      jobId: body.jobId,
      authorizationVersion: body.authorizationVersion,
      expectedAuthorizationVersion: body.expectedAuthorizationVersion,
      attempt: body.attempt,
      expiresAt: body.expiresAt,
    });
    reply.send({ status });
  });

  app.post("/internal/v1/workers/ai/result", async (request, reply) => {
    await guardLegacy(request);
    const body = readBody(request);
    const claims = requireJobToken(
      request,
      deps.issuer,
      typeof body.jobId === "string" ? body.jobId : undefined,
    );
    const leaseId = requireStringField(body, "leaseId");
    await deps.service.ai.recordResult(claims, leaseId, body.result);
    reply.send({ ok: true });
  });

  // Browser relay session control (self-hosted CDP Screencast + WSS gateway).
  app.post("/internal/v1/workers/relay/sessions", async (request, reply) => {
    const auth = await guard(request);
    const body = readBody(request);
    const claims = requireJobToken(
      request,
      deps.issuer,
      typeof body.jobId === "string" ? body.jobId : undefined,
    );
    assertClaimsScope(auth, claims);
    const session = await deps.service.relay.createSessionForWorker({
      claims,
      handoffId: body.handoffId,
      ...(body.ttlSeconds === undefined ? {} : { ttlSeconds: body.ttlSeconds }),
    });
    reply.status(201).send({ session });
  });

  app.post("/internal/v1/workers/relay/tickets/verify", async (request, reply) => {
    await guard(request);
    const body = readBody(request);
    const session = await deps.service.relay.verifyTicketForGateway({
      ticket: body.ticket,
      sessionId: body.sessionId,
    });
    reply.send({ session });
  });

  app.post("/internal/v1/workers/relay/sessions/:sessionId/revoke", async (request, reply) => {
    await guard(request);
    const params = request.params as { sessionId?: unknown };
    const body = readBody(request);
    if (typeof params.sessionId !== "string") {
      throw new ApiError("validation_error", "Relay session ID is invalid.");
    }
    const session = await deps.service.relay.revokeSession(
      params.sessionId,
      typeof body.reason === "string" ? body.reason : "revoked",
    );
    reply.send({ session });
  });

  app.post("/internal/v1/workers/relay/expire", async (request, reply) => {
    await guard(request);
    const expired = await deps.service.relay.expireDue();
    reply.send({ expired });
  });

  app.get("/internal/v1/workers/relay/sessions/:sessionId/status", async (request, reply) => {
    await guard(request);
    const params = request.params as { sessionId?: unknown };
    if (typeof params.sessionId !== "string") {
      throw new ApiError("validation_error", "Relay session ID is invalid.");
    }
    const status = await deps.service.relay.getSessionStatus(params.sessionId);
    reply.send({ status });
  });
}
