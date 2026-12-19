import { createPrivateKey, createPublicKey, randomUUID, sign, type KeyObject } from "node:crypto";
import {
  JOB_TOKEN_AUDIENCE,
  JOB_TOKEN_DEFAULT_TTL_SECONDS,
  JOB_TOKEN_ISSUER,
  JOB_TOKEN_MAX_TTL_SECONDS,
  JOB_TOKEN_VERSION,
  type JobApproval,
  type JobScope,
  type JobTokenClaims,
  type JobType,
  type WorkerPool,
} from "@formpilot/shared/job-token";

export type JobTokenIssuerConfig = {
  privateKey: KeyObject;
  kid: string;
  ttlSeconds: number;
  now?: () => Date;
};

export type IssueJobTokenInput = {
  jobId: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  jobType: JobType;
  attempt: number;
  authorizationVersion: number;
  workerId: string;
  instanceId: string;
  leaseId: string;
  workerPool: WorkerPool;
  scope: JobScope;
  documentVersionIds?: string[];
  formTemplateVersionId?: string;
  snapshotId?: string;
  snapshotHash?: string;
  integrationId?: string;
  approvals?: JobApproval[];
  ttlSeconds?: number;
};

export type IssuedJobToken = {
  token: string;
  claims: JobTokenClaims;
};

export type JobTokenIssuer = {
  readonly kid: string;
  sign(input: IssueJobTokenInput): IssuedJobToken;
  jwks(): { keys: Array<Record<string, unknown>> };
};

const SAFE_KID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export function parseEd25519PrivateKeyPem(value: string): KeyObject {
  const normalized = value.replace(/\\n/g, "\n").trim();

  if (normalized.length === 0) {
    throw new Error("Worker job token private key is required.");
  }

  let key: KeyObject;

  try {
    key = createPrivateKey(normalized);
  } catch {
    throw new Error("Worker job token private key must be a valid Ed25519 PEM key.");
  }

  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error("Worker job token private key must be an Ed25519 key.");
  }

  return key;
}

export function createJobTokenIssuer(config: JobTokenIssuerConfig): JobTokenIssuer {
  if (!SAFE_KID_PATTERN.test(config.kid)) {
    throw new Error("Worker job token kid is invalid.");
  }

  if (
    !Number.isInteger(config.ttlSeconds) ||
    config.ttlSeconds < 1 ||
    config.ttlSeconds > JOB_TOKEN_MAX_TTL_SECONDS
  ) {
    throw new Error(
      `Worker job token TTL must be an integer between 1 and ${JOB_TOKEN_MAX_TTL_SECONDS} seconds.`,
    );
  }

  const now = config.now ?? (() => new Date());
  const publicJwk = createPublicKey(config.privateKey).export({ format: "jwk" }) as Record<
    string,
    unknown
  >;

  if (publicJwk.kty !== "OKP" || publicJwk.crv !== "Ed25519" || typeof publicJwk.x !== "string") {
    throw new Error("Worker job token key could not be exported as an Ed25519 JWK.");
  }

  const jwk = {
    kty: "OKP",
    crv: "Ed25519",
    x: publicJwk.x,
    kid: config.kid,
    use: "sig",
    alg: "EdDSA",
  };

  return {
    kid: config.kid,
    sign(input) {
      const ttlSeconds = input.ttlSeconds ?? config.ttlSeconds;

      if (
        !Number.isInteger(ttlSeconds) ||
        ttlSeconds < 1 ||
        ttlSeconds > JOB_TOKEN_MAX_TTL_SECONDS
      ) {
        throw new Error("Issued job token TTL is invalid.");
      }

      const issuedAt = Math.floor(now().getTime() / 1000);
      const expiresAt = issuedAt + ttlSeconds;
      const claims: JobTokenClaims = {
        iss: JOB_TOKEN_ISSUER,
        aud: JOB_TOKEN_AUDIENCE,
        sub: input.jobId,
        jti: randomUUID(),
        iat: issuedAt,
        nbf: issuedAt,
        exp: expiresAt,
        token_version: JOB_TOKEN_VERSION,
        authorization_version: input.authorizationVersion,
        tenant_id: input.tenantId,
        customer_id: input.customerId,
        application_id: input.applicationId,
        job_type: input.jobType,
        scope: input.scope,
        attempt: input.attempt,
        worker_id: input.workerId,
        instance_id: input.instanceId,
        lease_id: input.leaseId,
        worker_pool: input.workerPool,
        ...(input.documentVersionIds === undefined
          ? {}
          : { document_version_ids: input.documentVersionIds }),
        ...(input.formTemplateVersionId === undefined
          ? {}
          : { form_template_version_id: input.formTemplateVersionId }),
        ...(input.snapshotId === undefined ? {} : { snapshot_id: input.snapshotId }),
        ...(input.snapshotHash === undefined ? {} : { snapshot_hash: input.snapshotHash }),
        ...(input.integrationId === undefined ? {} : { integration_id: input.integrationId }),
        ...(input.approvals === undefined ? {} : { approvals: input.approvals }),
      };
      const header = { alg: "EdDSA", typ: "JWT", kid: config.kid };
      const signingInput = `${base64urlJson(header)}.${base64urlJson(claims)}`;
      const signature = sign(null, Buffer.from(signingInput, "utf8"), config.privateKey);

      return {
        token: `${signingInput}.${signature.toString("base64url")}`,
        claims,
      };
    },
    jwks() {
      return { keys: [jwk] };
    },
  };
}

export function parseJobTokenIssuerEnv(
  env: Record<string, string | undefined>,
  options: { now?: () => Date } = {},
): JobTokenIssuer | undefined {
  const privateKeyPem = env.WORKER_JOB_TOKEN_PRIVATE_KEY?.trim() ?? "";
  const kid = env.WORKER_JOB_TOKEN_KID?.trim() || "formpilot-worker-v1";
  const rawTtl = env.WORKER_JOB_TOKEN_TTL_SECONDS?.trim();
  const ttlSeconds =
    rawTtl === undefined || rawTtl.length === 0 ? JOB_TOKEN_DEFAULT_TTL_SECONDS : Number(rawTtl);

  if (privateKeyPem.length === 0) {
    return undefined;
  }

  return createJobTokenIssuer({
    privateKey: parseEd25519PrivateKeyPem(privateKeyPem),
    kid,
    ttlSeconds,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}
