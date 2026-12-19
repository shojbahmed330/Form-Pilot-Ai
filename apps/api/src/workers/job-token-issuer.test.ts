import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createJobTokenIssuer, parseEd25519PrivateKeyPem } from "./job-token-issuer.js";

function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privatePem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  return { privatePem, publicKey };
}

const jobIds = {
  jobId: "44444444-4444-4444-8444-444444444444",
  tenantId: "11111111-1111-4111-8111-111111111111",
  customerId: "22222222-2222-4222-8222-222222222222",
  applicationId: "33333333-3333-4333-8333-333333333333",
  leaseId: "55555555-5555-4555-8555-555555555555",
  snapshotId: "66666666-6666-4666-8666-666666666666",
  integrationId: "77777777-7777-4777-8777-777777777777",
};

describe("createJobTokenIssuer", () => {
  it("issues verifiable EdDSA v2 job tokens and a matching JWKS", () => {
    const { privatePem, publicKey } = keyPair();
    const issuer = createJobTokenIssuer({
      privateKey: parseEd25519PrivateKeyPem(privatePem),
      kid: "test-key-1",
      ttlSeconds: 300,
      now: () => new Date("2026-12-20T10:00:00.000Z"),
    });

    const issued = issuer.sign({
      jobId: jobIds.jobId,
      tenantId: jobIds.tenantId,
      customerId: jobIds.customerId,
      applicationId: jobIds.applicationId,
      jobType: "submit",
      scope: "submission.execute",
      workerPool: "browser",
      attempt: 1,
      authorizationVersion: 3,
      workerId: "browser-worker-1",
      instanceId: "instance-1",
      leaseId: jobIds.leaseId,
      snapshotId: jobIds.snapshotId,
      snapshotHash: "a".repeat(64),
      integrationId: jobIds.integrationId,
    });

    const parts = issued.token.split(".");
    expect(parts).toHaveLength(3);
    const header = JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    expect(header).toEqual({ alg: "EdDSA", typ: "JWT", kid: "test-key-1" });
    expect(issued.claims).toMatchObject({
      iss: "formpilot-api",
      aud: "formpilot-worker",
      sub: jobIds.jobId,
      token_version: 2,
      authorization_version: 3,
      job_type: "submit",
      scope: "submission.execute",
      worker_pool: "browser",
      iat: Math.floor(Date.parse("2026-12-20T10:00:00.000Z") / 1000),
      exp: Math.floor(Date.parse("2026-12-20T10:00:00.000Z") / 1000) + 300,
    });
    expect(
      verify(
        null,
        Buffer.from(`${parts[0]}.${parts[1]}`, "utf8"),
        publicKey,
        Buffer.from(parts[2]!, "base64url"),
      ),
    ).toBe(true);

    const jwks = issuer.jwks();
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).toMatchObject({
      kty: "OKP",
      crv: "Ed25519",
      kid: "test-key-1",
      use: "sig",
      alg: "EdDSA",
    });
    const imported = createPublicKey({
      key: jwks.keys[0] as unknown as Record<string, unknown>,
      format: "jwk",
    });
    expect(imported.export({ format: "pem", type: "spki" }).toString()).toBe(
      publicKey.export({ format: "pem", type: "spki" }).toString(),
    );

    const tampered = `${parts[0]}.${parts[1]}.${Buffer.from("tampered").toString("base64url")}`;
    const tamperedParts = tampered.split(".");
    expect(
      verify(
        null,
        Buffer.from(`${tamperedParts[0]}.${tamperedParts[1]}`, "utf8"),
        publicKey,
        Buffer.from(tamperedParts[2]!, "base64url"),
      ),
    ).toBe(false);
  });

  it("rejects non-Ed25519 keys and invalid TTL/kid values", () => {
    expect(() => parseEd25519PrivateKeyPem("not-a-key")).toThrow(/Ed25519/);
    const { privatePem } = keyPair();
    const privateKey = parseEd25519PrivateKeyPem(privatePem);
    expect(() => createJobTokenIssuer({ privateKey, kid: "bad kid", ttlSeconds: 300 })).toThrow(
      /kid/,
    );
    expect(() => createJobTokenIssuer({ privateKey, kid: "ok", ttlSeconds: 901 })).toThrow(/TTL/);
  });
});
