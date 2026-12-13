import type { JWTVerifyGetKey } from "jose";
import { describe, expect, it } from "vitest";
import type { AuthenticatedJobContextData } from "@formpilot/shared/jobs";
import {
  createJobTokenVerifier,
  type JobTokenVerificationContext,
  type JobTokenVerifier,
  type JobTokenVerifierOptions,
  type ReplayStore,
  type RevocationProvider,
} from "./job-token";
import { createTestAuthenticatedContextBoundary } from "../testing/authenticated-context";

const baseContextData: AuthenticatedJobContextData = {
  jobId: "11111111-1111-4111-8111-111111111111",
  tenantId: "22222222-2222-4222-8222-222222222222",
  customerId: "33333333-3333-4333-8333-333333333333",
  applicationId: "44444444-4444-4444-8444-444444444444",
  jobType: "ai_extract",
  attempt: 1,
  authorizationVersion: 1,
  workerPool: "ai",
  workerId: "worker-1",
  instanceId: "instance-1",
  leaseId: "lease-1",
  documentVersionIds: ["55555555-5555-4555-8555-555555555555"],
};

const jwks = (async () => {
  throw new Error("JWKS must not be called before context authentication.");
}) as unknown as JWTVerifyGetKey;

const replayStore: ReplayStore = {
  kind: "durable",
  consume: async () => "consumed",
};

const revocationProvider: RevocationProvider = {
  kind: "durable",
  check: async () => "active",
};

function makeVerifier(): JobTokenVerifier {
  return createJobTokenVerifier({ jwks, replayStore, revocationProvider });
}

async function expectAuthenticationUnavailable(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code: "authentication_unavailable" });
}

describe("production authenticated-context gate", () => {
  it("rejects a plain object context", async () => {
    await expectAuthenticationUnavailable(
      makeVerifier().verify("not-a-token", {
        ...baseContextData,
      } as unknown as JobTokenVerificationContext),
    );
  });

  it("rejects a type-cast context", async () => {
    const cast = baseContextData as unknown as JobTokenVerificationContext;

    await expectAuthenticationUnavailable(makeVerifier().verify("not-a-token", cast));
  });

  it("rejects a forged provenance string", async () => {
    const forged = {
      ...baseContextData,
      provenance: "authenticated-api",
    } as unknown as JobTokenVerificationContext;

    await expectAuthenticationUnavailable(makeVerifier().verify("not-a-token", forged));
  });

  it("rejects a test-issued context", async () => {
    const testContext =
      await createTestAuthenticatedContextBoundary().authenticate(baseContextData);

    await expectAuthenticationUnavailable(makeVerifier().verify("not-a-token", testContext));
  });

  it("ignores an injected policy argument", async () => {
    const create = createJobTokenVerifier as unknown as (
      options: JobTokenVerifierOptions,
      policy: unknown,
    ) => JobTokenVerifier;
    const verifier = create(
      { jwks, replayStore, revocationProvider },
      {
        allowTestProviders: true,
        isAuthenticatedContext: () => true,
      },
    );

    await expectAuthenticationUnavailable(
      verifier.verify("not-a-token", {
        ...baseContextData,
      } as unknown as JobTokenVerificationContext),
    );
  });
});
