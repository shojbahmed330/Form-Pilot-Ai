import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet, type JWK } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { AuthenticatedJobContextData } from "@formpilot/shared/jobs";
import {
  JOB_TOKEN_AUDIENCE,
  JOB_TOKEN_CLOCK_SKEW_SECONDS,
  JOB_TOKEN_ISSUER,
  JOB_TOKEN_MAX_TTL_SECONDS,
  JOB_TOKEN_VERSION,
  JOB_TOKEN_VERSION_V1,
  type JobApproval,
  type JobTokenClaims,
} from "@formpilot/shared/job-token";
import {
  JOB_TOKEN_AUDIENCE as LOCAL_JOB_TOKEN_AUDIENCE,
  JOB_TOKEN_CLOCK_SKEW_SECONDS as LOCAL_JOB_TOKEN_CLOCK_SKEW_SECONDS,
  JOB_TOKEN_DEFAULT_TTL_SECONDS as LOCAL_JOB_TOKEN_DEFAULT_TTL_SECONDS,
  JOB_TOKEN_ISSUER as LOCAL_JOB_TOKEN_ISSUER,
  JOB_TOKEN_MAX_TTL_SECONDS as LOCAL_JOB_TOKEN_MAX_TTL_SECONDS,
  JOB_TOKEN_VERSION as LOCAL_JOB_TOKEN_VERSION,
  JobTokenError,
  createJobTokenVerifier,
  type JobTokenVerificationContext,
  type ReplayStore,
  type RevocationCheckInput,
  type RevocationProvider,
  type RevocationStatus,
} from "./job-token";
import { createTestAuthenticatedContextBoundary } from "../testing/authenticated-context";
import { InMemoryJtiReplayStore } from "../testing/in-memory-jti-replay-store";

vi.mock("./authenticated-context.js", async () => {
  const testContext = await import("../testing/authenticated-context");

  return {
    isAuthenticatedJobContext: testContext.isTestAuthenticatedContext,
  };
});

const nowSeconds = Math.floor(Date.now() / 1000);
const jobId = "11111111-1111-4111-8111-111111111111";
const tenantId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const applicationId = "44444444-4444-4444-8444-444444444444";
const documentId = "55555555-5555-4555-8555-555555555555";
const formTemplateId = "66666666-6666-4666-8666-666666666666";
const snapshotId = "77777777-7777-4777-8777-777777777777";
const snapshotHash = "a".repeat(64);
const integrationId = "88888888-8888-4888-8888-888888888888";
const internalApprovalRequestId = "99999999-9999-4999-8999-999999999999";
const customerApprovalRequestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const internalApprovalId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const customerApprovalId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const workerId = "worker-ai-1";
const instanceId = "instance-ai-1";
const leaseId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const internalApproval: JobApproval = {
  approvalId: internalApprovalId,
  approvalRequestId: internalApprovalRequestId,
  role: "internal_review",
};

const customerApproval: JobApproval = {
  approvalId: customerApprovalId,
  approvalRequestId: customerApprovalRequestId,
  role: "customer",
};

const approvals = [internalApproval, customerApproval];

let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let publicJwk: JWK;
let jwks: ReturnType<typeof createLocalJWKSet>;
let testAuth: ReturnType<typeof createTestAuthenticatedContextBoundary>;
let verifier: ReturnType<typeof makeVerifier>;
let context: JobTokenVerificationContext;
let aiMapContext: JobTokenVerificationContext;
let submitContext: JobTokenVerificationContext;
const baseNow = new Date(nowSeconds * 1000);

class TestRevocationProvider implements RevocationProvider {
  readonly kind: "test" | "durable";
  status: RevocationStatus = "active";
  error: Error | undefined;
  pending = false;
  calls: RevocationCheckInput[] = [];

  constructor(kind: "test" | "durable" = "durable") {
    this.kind = kind;
  }

  async check(input: RevocationCheckInput): Promise<RevocationStatus> {
    this.calls.push(input);

    if (this.error !== undefined) {
      throw this.error;
    }

    if (this.pending) {
      return new Promise<RevocationStatus>(() => {});
    }

    return this.status;
  }
}

const baseClaims: JobTokenClaims = {
  iss: JOB_TOKEN_ISSUER,
  aud: JOB_TOKEN_AUDIENCE,
  sub: jobId,
  jti: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  iat: nowSeconds,
  nbf: nowSeconds,
  exp: nowSeconds + 300,
  token_version: JOB_TOKEN_VERSION,
  authorization_version: 1,
  tenant_id: tenantId,
  customer_id: customerId,
  application_id: applicationId,
  job_type: "ai_extract",
  scope: "ai.extract",
  attempt: 1,
  worker_id: workerId,
  instance_id: instanceId,
  lease_id: leaseId,
  worker_pool: "ai",
  document_version_ids: [documentId],
};

const baseContextData: AuthenticatedJobContextData = {
  jobId,
  tenantId,
  customerId,
  applicationId,
  jobType: "ai_extract",
  workerPool: "ai",
  workerId,
  instanceId,
  leaseId,
  attempt: 1,
  authorizationVersion: 1,
  documentVersionIds: [documentId],
};

const aiMapContextData: AuthenticatedJobContextData = {
  ...baseContextData,
  jobType: "ai_map",
  formTemplateVersionId: formTemplateId,
};

const submitContextData: AuthenticatedJobContextData = {
  jobId,
  tenantId,
  customerId,
  applicationId,
  jobType: "submit",
  workerPool: "browser",
  workerId,
  instanceId,
  leaseId,
  attempt: 1,
  authorizationVersion: 1,
  snapshotId,
  snapshotHash,
  integrationId,
  approvals,
};

async function authenticateContext(
  overrides: Partial<AuthenticatedJobContextData> = {},
  base: AuthenticatedJobContextData = baseContextData,
): Promise<JobTokenVerificationContext> {
  return testAuth.authenticate({ ...base, ...overrides });
}

type ClaimOverrides = {
  [K in keyof JobTokenClaims]?: JobTokenClaims[K] | undefined;
};

function tokenFor(
  overrides: ClaimOverrides = {},
  options: {
    kid?: string | null;
    typ?: string | null;
    alg?: "EdDSA" | "HS256";
    signKey?: CryptoKey | Uint8Array;
    jti?: string;
  } = {},
): Promise<string> {
  const claims = Object.fromEntries(
    Object.entries({
      ...baseClaims,
      ...overrides,
      jti: options.jti ?? overrides.jti ?? randomUUID(),
    }).filter(([, value]) => value !== undefined),
  ) as Record<string, unknown>;
  const protectedHeader: { alg: "EdDSA" | "HS256"; typ?: string; kid?: string } = {
    alg: options.alg ?? "EdDSA",
  };

  if (options.typ !== null) {
    protectedHeader.typ = options.typ ?? "JWT";
  }

  if (options.kid !== null) {
    protectedHeader.kid = options.kid ?? "test-key-1";
  }

  const signer = new SignJWT(claims).setProtectedHeader(protectedHeader);

  return signer.sign(options.signKey ?? privateKey);
}

function submitClaims(overrides: ClaimOverrides = {}): ClaimOverrides {
  return {
    job_type: "submit",
    scope: "submission.execute",
    worker_pool: "browser",
    document_version_ids: undefined,
    snapshot_id: snapshotId,
    snapshot_hash: snapshotHash,
    integration_id: integrationId,
    approvals,
    ...overrides,
  };
}

function makeVerifier(
  options: {
    replayStore?: ReplayStore;
    revocationProvider?: RevocationProvider;
    providerTimeoutMs?: number;
    now?: Date;
  } = {},
): { verify: (token: string, context: JobTokenVerificationContext) => Promise<JobTokenClaims> } {
  const raw = createJobTokenVerifier({
    jwks,
    replayStore: options.replayStore ?? new InMemoryJtiReplayStore(),
    revocationProvider: options.revocationProvider ?? new TestRevocationProvider(),
    clockToleranceSeconds: JOB_TOKEN_CLOCK_SKEW_SECONDS,
    maxLifetimeSeconds: JOB_TOKEN_MAX_TTL_SECONDS,
    providerTimeoutMs: options.providerTimeoutMs ?? 50,
  });

  return {
    verify: (token, context) => raw.verify(token, context, { now: options.now ?? baseNow }),
  };
}

function expectTokenError(promise: Promise<unknown>, code: JobTokenError["code"]): Promise<void> {
  return promise.then(
    () => {
      throw new Error(`Expected JobTokenError with code ${code}`);
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(JobTokenError);
      expect((error as JobTokenError).code).toBe(code);
    },
  );
}

function expectFactoryError(action: () => unknown, code: JobTokenError["code"]): void {
  try {
    action();
    throw new Error(`Expected JobTokenError with code ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(JobTokenError);
    expect((error as JobTokenError).code).toBe(code);
  }
}

beforeAll(async () => {
  const keys = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  const otherKeys = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  privateKey = keys.privateKey;
  otherPrivateKey = otherKeys.privateKey;
  publicJwk = await exportJWK(keys.publicKey);
  jwks = createLocalJWKSet({ keys: [{ ...publicJwk, kid: "test-key-1" }] });
  testAuth = createTestAuthenticatedContextBoundary();
  context = await authenticateContext();
  aiMapContext = await authenticateContext({}, aiMapContextData);
  submitContext = await authenticateContext({}, submitContextData);
  verifier = makeVerifier();
});

describe("job token verification", () => {
  it("matches the shared contract constants", () => {
    expect(LOCAL_JOB_TOKEN_VERSION).toBe(JOB_TOKEN_VERSION);
    expect(LOCAL_JOB_TOKEN_VERSION).toBe(2);
    expect(JOB_TOKEN_VERSION_V1).toBe(1);
    expect(LOCAL_JOB_TOKEN_ISSUER).toBe(JOB_TOKEN_ISSUER);
    expect(LOCAL_JOB_TOKEN_AUDIENCE).toBe(JOB_TOKEN_AUDIENCE);
    expect(LOCAL_JOB_TOKEN_DEFAULT_TTL_SECONDS).toBe(300);
    expect(LOCAL_JOB_TOKEN_MAX_TTL_SECONDS).toBe(JOB_TOKEN_MAX_TTL_SECONDS);
    expect(LOCAL_JOB_TOKEN_CLOCK_SKEW_SECONDS).toBe(JOB_TOKEN_CLOCK_SKEW_SECONDS);
  });

  it("accepts a valid ai_extract token", async () => {
    const claims = await verifier.verify(await tokenFor(), context);

    expect(claims.job_type).toBe("ai_extract");
    expect(claims.document_version_ids).toEqual([documentId]);
    expect(claims.instance_id).toBe(instanceId);
    expect(claims.authorization_version).toBe(1);
  });

  it("accepts a profile-only ai_extract token with an empty document reference list", async () => {
    const profileOnlyContext = await authenticateContext({ documentVersionIds: [] });
    const claims = await verifier.verify(
      await tokenFor({ document_version_ids: [] }),
      profileOnlyContext,
    );

    expect(claims.job_type).toBe("ai_extract");
    expect(claims.document_version_ids).toEqual([]);
  });

  it("accepts a valid ai_map token", async () => {
    const token = await tokenFor({
      job_type: "ai_map",
      scope: "ai.map",
      document_version_ids: [documentId],
      form_template_version_id: formTemplateId,
    });

    const claims = await verifier.verify(token, aiMapContext);

    expect(claims.form_template_version_id).toBe(formTemplateId);
  });

  it("accepts a valid submit token with paired distinct approvals", async () => {
    const token = await tokenFor(submitClaims());
    const claims = await verifier.verify(token, submitContext);

    expect(claims.snapshot_id).toBe(snapshotId);
    expect(claims.approvals).toEqual(approvals);
  });

  it("rejects an unsupported algorithm", async () => {
    const token = await tokenFor({}, { alg: "HS256", signKey: new TextEncoder().encode("secret") });
    await expectTokenError(verifier.verify(token, context), "unsupported_algorithm");
  });

  it("rejects a token signed by an untrusted key", async () => {
    const token = await tokenFor({}, { signKey: otherPrivateKey });
    await expectTokenError(verifier.verify(token, context), "invalid_token");
  });

  it("rejects a malformed token", async () => {
    await expectTokenError(verifier.verify("not-a-jwt", context), "invalid_token");
  });

  it("rejects a token with a missing key id", async () => {
    const token = await tokenFor({}, { kid: null });
    await expectTokenError(verifier.verify(token, context), "unknown_kid");
  });

  it("rejects a token with a missing typ header", async () => {
    const token = await tokenFor({}, { typ: null });
    await expectTokenError(verifier.verify(token, context), "invalid_token");
  });

  it("rejects a wrong issuer", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ iss: "other-issuer" }), context),
      "wrong_issuer",
    );
  });

  it("rejects a wrong audience", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ aud: "other-audience" }), context),
      "wrong_audience",
    );
  });

  it("rejects an expired token", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor({ iat: nowSeconds - 600, nbf: nowSeconds - 600, exp: nowSeconds - 31 }),
        context,
      ),
      "expired",
    );
  });

  it("rejects a token that is not yet valid", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ nbf: nowSeconds + 60 }), context),
      "not_yet_valid",
    );
  });

  it("rejects an issued-at time in the future", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ iat: nowSeconds + 60 }), context),
      "not_yet_valid",
    );
  });

  it("rejects a token exceeding the maximum lifetime", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor({
          iat: nowSeconds,
          nbf: nowSeconds,
          exp: nowSeconds + JOB_TOKEN_MAX_TTL_SECONDS + 1,
        }),
        context,
      ),
      "max_lifetime_exceeded",
    );
  });

  it("rejects an unknown key id", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({}, { kid: "unknown-key" }), context),
      "unknown_kid",
    );
  });

  it("rejects a missing token version", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ token_version: undefined as never }), context),
      "invalid_claims",
    );
  });

  it("rejects a v1 token under the v2 verifier", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ token_version: JOB_TOKEN_VERSION_V1 }), context),
      "invalid_claims",
    );
  });

  it("rejects a missing authorization version", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ authorization_version: undefined as never }), context),
      "invalid_claims",
    );
  });

  it("rejects zero, negative, and non-integer authorization versions", async () => {
    for (const authorizationVersion of [0, -1, 1.5, "1"]) {
      await expectTokenError(
        verifier.verify(
          await tokenFor({ authorization_version: authorizationVersion as never }),
          context,
        ),
        "invalid_claims",
      );
    }
  });

  it("rejects zero and negative context authorization versions", async () => {
    for (const authorizationVersion of [0, -1, 1.5]) {
      await expectTokenError(
        verifier.verify(await tokenFor(), await authenticateContext({ authorizationVersion })),
        "invalid_context",
      );
    }
  });

  it("rejects a missing instance id", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ instance_id: undefined as never }), context),
      "invalid_claims",
    );
  });

  it("rejects a scope that does not match the job type", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ scope: "ai.map" }), context),
      "wrong_scope",
    );
  });

  it("rejects an ai_extract token without document references", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ document_version_ids: undefined }), context),
      "invalid_claims",
    );
  });

  it("rejects an ai_extract token containing submission claims", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ snapshot_id: snapshotId }), context),
      "invalid_claims",
    );
  });

  it("rejects an ai_extract token containing an ai_map claim", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ form_template_version_id: formTemplateId }), context),
      "invalid_claims",
    );
  });

  it("rejects an ai_extract token containing approval records", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ approvals }), context),
      "invalid_claims",
    );
  });

  it("rejects an ai_map token without a form template reference", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor({ job_type: "ai_map", scope: "ai.map" }), aiMapContext),
      "invalid_claims",
    );
  });

  it("rejects an ai_map token containing submission claims", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor({
          job_type: "ai_map",
          scope: "ai.map",
          form_template_version_id: formTemplateId,
          snapshot_id: snapshotId,
        }),
        aiMapContext,
      ),
      "invalid_claims",
    );
  });

  it("rejects a submit token without snapshot and approval claims", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor({
          job_type: "submit",
          scope: "submission.execute",
          worker_pool: "browser",
          document_version_ids: undefined,
        }),
        submitContext,
      ),
      "invalid_claims",
    );
  });

  it("rejects duplicate approval IDs", async () => {
    const duplicateApprovals = [
      internalApproval,
      { ...customerApproval, approvalId: internalApprovalId },
    ];

    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims({ approvals: duplicateApprovals })),
        submitContext,
      ),
      "invalid_claims",
    );
  });

  it("rejects duplicate approval request IDs", async () => {
    const duplicateRequests = [
      internalApproval,
      { ...customerApproval, approvalRequestId: internalApprovalRequestId },
    ];

    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims({ approvals: duplicateRequests })),
        submitContext,
      ),
      "invalid_claims",
    );
  });

  it("rejects two internal-review approvals", async () => {
    const twoInternal = [
      internalApproval,
      { ...customerApproval, role: "internal_review" as const },
    ];

    await expectTokenError(
      verifier.verify(await tokenFor(submitClaims({ approvals: twoInternal })), submitContext),
      "invalid_claims",
    );
  });

  it("rejects two customer approvals", async () => {
    const twoCustomer = [{ ...internalApproval, role: "customer" as const }, customerApproval];

    await expectTokenError(
      verifier.verify(await tokenFor(submitClaims({ approvals: twoCustomer })), submitContext),
      "invalid_claims",
    );
  });

  it("rejects swapped approval roles even when trusted context mirrors the swap", async () => {
    const swapped = [
      { ...internalApproval, role: "customer" as const },
      { ...customerApproval, role: "internal_review" as const },
    ];

    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims({ approvals: swapped })),
        await authenticateContext({ approvals: swapped }, submitContextData),
      ),
      "invalid_claims",
    );
  });

  it("rejects missing approval records", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor(submitClaims({ approvals: undefined })), submitContext),
      "invalid_claims",
    );
  });

  it("rejects an additional unexpected approval record", async () => {
    const extraApprovals = [
      internalApproval,
      customerApproval,
      { ...internalApproval, approvalId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
    ];

    await expectTokenError(
      verifier.verify(await tokenFor(submitClaims({ approvals: extraApprovals })), submitContext),
      "invalid_claims",
    );
  });

  it("rejects a submit token with an invalid snapshot hash", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor(submitClaims({ snapshot_hash: "short" })), submitContext),
      "invalid_claims",
    );
  });

  it("rejects a token used with a different tenant", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ tenantId: "ffffffff-ffff-4fff-8fff-ffffffffffff" }),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token used with a different customer", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ customerId: "ffffffff-ffff-4fff-8fff-ffffffffffff" }),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token used with a different application", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ applicationId: "ffffffff-ffff-4fff-8fff-ffffffffffff" }),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token used with a different job", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ jobId: "ffffffff-ffff-4fff-8fff-ffffffffffff" }),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token used with a different worker pool", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor(), await authenticateContext({ workerPool: "browser" })),
      "context_mismatch",
    );
  });

  it("rejects a token used by a different worker", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor(), await authenticateContext({ workerId: "worker-other" })),
      "context_mismatch",
    );
  });

  it("rejects a token used by a different worker instance", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ instanceId: "instance-other" }),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token used with a different lease", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ leaseId: "ffffffff-ffff-4fff-8fff-ffffffffffff" }),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token used with a different attempt", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor(), await authenticateContext({ attempt: 2 })),
      "context_mismatch",
    );
  });

  it("rejects a token with a different snapshot id", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims()),
        await authenticateContext(
          { snapshotId: "ffffffff-ffff-4fff-8fff-ffffffffffff" },
          submitContextData,
        ),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token with a different snapshot hash", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims()),
        await authenticateContext({ snapshotHash: "b".repeat(64) }, submitContextData),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token with a different integration", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims()),
        await authenticateContext(
          { integrationId: "ffffffff-ffff-4fff-8fff-ffffffffffff" },
          submitContextData,
        ),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token with different approval IDs", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims()),
        await authenticateContext(
          {
            approvals: [
              internalApproval,
              { ...customerApproval, approvalId: "ffffffff-ffff-4fff-8fff-ffffffffffff" },
            ],
          },
          submitContextData,
        ),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token with different approval request IDs", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims()),
        await authenticateContext(
          {
            approvals: [
              internalApproval,
              {
                ...customerApproval,
                approvalRequestId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
              },
            ],
          },
          submitContextData,
        ),
      ),
      "context_mismatch",
    );
  });

  it("rejects a token with invalid approval role pairing in context", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims()),
        await authenticateContext(
          { approvals: [{ ...internalApproval, role: "customer" }, customerApproval] },
          submitContextData,
        ),
      ),
      "invalid_context",
    );
  });

  it("rejects a token with a different authorization version", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor(), await authenticateContext({ authorizationVersion: 2 })),
      "context_mismatch",
    );
  });

  it("rejects a token with a missing authorization version", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ authorizationVersion: undefined as never }),
      ),
      "missing_context",
    );
  });

  it("rejects a caller-created context object", async () => {
    const forged = { ...baseContextData } as unknown as JobTokenVerificationContext;

    await expectTokenError(verifier.verify(await tokenFor(), forged), "authentication_unavailable");
  });

  it("rejects context issued by a fake authenticated provider", async () => {
    const fakeBoundary = {
      async load() {
        return { ...baseContextData };
      },
    };
    const forged = (await fakeBoundary.load()) as unknown as JobTokenVerificationContext;

    await expectTokenError(verifier.verify(await tokenFor(), forged), "authentication_unavailable");
  });

  it("rejects a forged authenticated-context string", async () => {
    const forged = {
      ...baseContextData,
      provenance: "authenticated-api",
    } as unknown as JobTokenVerificationContext;

    await expectTokenError(verifier.verify(await tokenFor(), forged), "authentication_unavailable");
  });

  it("rejects a raw queue claim as authenticated context", async () => {
    const queueClaim = {
      ...baseContextData,
      idempotencyKey: "idem-1",
      expiresAt: "2026-12-13T00:00:00.000Z",
    } as unknown as JobTokenVerificationContext;

    await expectTokenError(
      verifier.verify(await tokenFor(), queueClaim),
      "authentication_unavailable",
    );
  });

  it("rejects an invalid context time", async () => {
    await expectTokenError(
      makeVerifier({ now: new Date("invalid") }).verify(await tokenFor(), context),
      "invalid_context",
    );
  });

  it("rejects a token with a missing submit context", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(submitClaims()),
        await authenticateContext({ snapshotId: undefined as never }, submitContextData),
      ),
      "missing_context",
    );
  });

  it("rejects malformed context identifiers", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ tenantId: "not-a-uuid" as never }),
      ),
      "invalid_context",
    );
  });

  it("requires canonical lowercase UUID representation", async () => {
    const uppercaseTenant = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";

    await expectTokenError(
      verifier.verify(
        await tokenFor({ tenant_id: uppercaseTenant }),
        await authenticateContext({ tenantId: uppercaseTenant }),
      ),
      "invalid_claims",
    );
    await expectTokenError(
      verifier.verify(await tokenFor(), await authenticateContext({ tenantId: uppercaseTenant })),
      "invalid_context",
    );
  });

  it("rejects AI context containing submission-only fields", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor(), await authenticateContext({ snapshotId })),
      "invalid_context",
    );
  });

  it("rejects AI context containing approval records", async () => {
    await expectTokenError(
      verifier.verify(await tokenFor(), await authenticateContext({ approvals })),
      "invalid_context",
    );
  });

  it("rejects AI extract context without document version IDs", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor(),
        await authenticateContext({ documentVersionIds: undefined as never }),
      ),
      "missing_context",
    );
  });

  it("rejects AI map context without a form template version ID", async () => {
    await expectTokenError(
      verifier.verify(
        await tokenFor({
          job_type: "ai_map",
          scope: "ai.map",
          form_template_version_id: formTemplateId,
        }),
        await authenticateContext({ formTemplateVersionId: undefined as never }, aiMapContextData),
      ),
      "missing_context",
    );
  });

  it("rejects a replayed token in the same process", async () => {
    const token = await tokenFor({ jti: "ffffffff-ffff-4fff-8fff-ffffffffffff" });

    await verifier.verify(token, context);
    await expectTokenError(verifier.verify(token, context), "replay");
  });

  it("allows only one concurrent replay attempt", async () => {
    const token = await tokenFor({ jti: randomUUID() });
    const results = await Promise.allSettled([
      verifier.verify(token, context),
      verifier.verify(token, context),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");

    expect(rejected).toBeDefined();
    expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(JobTokenError);
    expect(((rejected as PromiseRejectedResult).reason as JobTokenError).code).toBe("replay");
  });

  it("shares replay state across verifier instances", async () => {
    const store = new InMemoryJtiReplayStore();
    const first = makeVerifier({ replayStore: store });
    const second = makeVerifier({ replayStore: store });
    const token = await tokenFor({ jti: randomUUID() });

    await first.verify(token, context);
    await expectTokenError(second.verify(token, context), "replay");
  });

  it("allows a jti after its replay record expires", async () => {
    let current = 1000;
    const store = new InMemoryJtiReplayStore(() => current);

    expect(await store.consume("hash", 1005)).toBe("consumed");
    expect(await store.consume("hash", 1005)).toBe("duplicate");
    current = 1006;
    expect(await store.consume("hash", 1006)).toBe("consumed");
  });

  it("fails closed when the replay store is missing", () => {
    expectFactoryError(
      () =>
        createJobTokenVerifier({
          jwks,
          revocationProvider: new TestRevocationProvider(),
        }),
      "replay_unavailable",
    );
  });

  it("production verifier rejects a test replay store", () => {
    expectFactoryError(
      () =>
        createJobTokenVerifier({
          jwks,
          replayStore: new InMemoryJtiReplayStore(undefined, "test"),
          revocationProvider: new TestRevocationProvider(),
        }),
      "replay_unavailable",
    );
  });

  it("fails closed when the replay store errors", async () => {
    const store: ReplayStore = {
      kind: "durable",
      consume: async () => {
        throw new Error("store unavailable");
      },
    };

    await expectTokenError(
      makeVerifier({ replayStore: store }).verify(await tokenFor(), context),
      "replay_unavailable",
    );
  });

  it("fails closed when the replay store times out", async () => {
    const store: ReplayStore = {
      kind: "durable",
      consume: () => new Promise<never>(() => {}),
    };

    await expectTokenError(
      makeVerifier({ replayStore: store, providerTimeoutMs: 5 }).verify(await tokenFor(), context),
      "replay_unavailable",
    );
  });

  it("fails closed when the revocation provider is missing", () => {
    const durableStore: ReplayStore = {
      kind: "durable",
      consume: async () => "consumed",
    };

    expectFactoryError(
      () =>
        createJobTokenVerifier({
          jwks,
          replayStore: durableStore,
        }),
      "revocation_unavailable",
    );
  });

  it("production verifier rejects a test revocation provider", () => {
    const durableStore: ReplayStore = {
      kind: "durable",
      consume: async () => "consumed",
    };

    expectFactoryError(
      () =>
        createJobTokenVerifier({
          jwks,
          replayStore: durableStore,
          revocationProvider: new TestRevocationProvider("test"),
        }),
      "revocation_unavailable",
    );
  });

  it("rejects verifier timing configuration that exceeds the approved contract", () => {
    const base = {
      jwks,
      replayStore: new InMemoryJtiReplayStore(),
      revocationProvider: new TestRevocationProvider(),
    };

    expect(() => createJobTokenVerifier({ ...base, maxLifetimeSeconds: 901 })).toThrow(/900/);
    expect(() => createJobTokenVerifier({ ...base, maxLifetimeSeconds: 0 })).toThrow(/positive/);
    expect(() => createJobTokenVerifier({ ...base, maxLifetimeSeconds: -1 })).toThrow(/positive/);
    expect(() => createJobTokenVerifier({ ...base, clockToleranceSeconds: 31 })).toThrow(/30/);
    expect(() => createJobTokenVerifier({ ...base, clockToleranceSeconds: -1 })).toThrow(
      /non-negative/,
    );
    expect(() => createJobTokenVerifier({ ...base, providerTimeoutMs: 0 })).toThrow(/5000/);
    expect(() => createJobTokenVerifier({ ...base, providerTimeoutMs: 5001 })).toThrow(/5000/);
    expect(() => createJobTokenVerifier({ ...base, providerTimeoutMs: 1.5 })).toThrow(/5000/);
    expect(() =>
      createJobTokenVerifier({
        ...base,
        maxLifetimeSeconds: 900,
        clockToleranceSeconds: 30,
        providerTimeoutMs: 5000,
      }),
    ).not.toThrow();
  });

  it("rejects a revoked token", async () => {
    const provider = new TestRevocationProvider();
    provider.status = "revoked";

    await expectTokenError(
      makeVerifier({ revocationProvider: provider }).verify(await tokenFor(), context),
      "revoked",
    );
  });

  it("rejects a superseded token", async () => {
    const provider = new TestRevocationProvider();
    provider.status = "superseded";

    await expectTokenError(
      makeVerifier({ revocationProvider: provider }).verify(await tokenFor(), context),
      "superseded",
    );
  });

  it("fails closed when the revocation provider errors", async () => {
    const provider = new TestRevocationProvider();
    provider.error = new Error("provider unavailable");

    await expectTokenError(
      makeVerifier({ revocationProvider: provider }).verify(await tokenFor(), context),
      "revocation_unavailable",
    );
  });

  it("fails closed when the revocation provider times out", async () => {
    const provider = new TestRevocationProvider();
    provider.pending = true;

    await expectTokenError(
      makeVerifier({ revocationProvider: provider, providerTimeoutMs: 5 }).verify(
        await tokenFor(),
        context,
      ),
      "revocation_unavailable",
    );
  });

  it("passes the revocation check the job, version, attempt, and expiry", async () => {
    const provider = new TestRevocationProvider();
    const token = await tokenFor({ authorization_version: 7, attempt: 3 });

    await makeVerifier({ revocationProvider: provider }).verify(
      token,
      await authenticateContext({ attempt: 3, authorizationVersion: 7 }),
    );

    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]).toMatchObject({
      jobId,
      authorizationVersion: 7,
      expectedAuthorizationVersion: 7,
      attempt: 3,
      expiresAt: nowSeconds + 300,
    });
    expect(provider.calls[0]?.jtiHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rejects a token revoked after initial issuance", async () => {
    const provider = new TestRevocationProvider();
    const verifierWithProvider = makeVerifier({ revocationProvider: provider });

    await verifierWithProvider.verify(await tokenFor({ jti: randomUUID() }), context);
    provider.status = "revoked";

    await expectTokenError(
      verifierWithProvider.verify(await tokenFor({ jti: randomUUID() }), context),
      "revoked",
    );
  });

  it("fails closed on an unknown revocation status", async () => {
    const provider = new TestRevocationProvider();
    provider.status = "unknown" as RevocationStatus;

    await expectTokenError(
      makeVerifier({ revocationProvider: provider }).verify(await tokenFor(), context),
      "revocation_unavailable",
    );
  });

  it("accepts a valid token with no revocation record", async () => {
    const provider = new TestRevocationProvider();
    provider.status = "active";

    const claims = await makeVerifier({ revocationProvider: provider }).verify(
      await tokenFor(),
      context,
    );

    expect(claims.job_type).toBe("ai_extract");
  });
});
