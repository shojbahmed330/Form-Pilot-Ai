import type {
  AiAuditRecord,
  AiSourceValue,
  AiTargetField,
  ConsentPurpose,
} from "@formpilot/shared/ai";
import type { JobClaim, Lease, WorkerIdentity } from "@formpilot/shared/jobs";
import type { JobTokenClaims } from "@formpilot/shared/job-token";
import type { AuthenticatedJobContext } from "../runtime/authenticated-context.js";

export type AiConsentDecision = {
  allowed: boolean;
  reason: string;
  consentId?: string;
  policyVersionId?: string;
};

export type AiConsentCheckInput = {
  tenantId: string;
  customerId: string;
  purpose: ConsentPurpose;
  policyVersionId?: string;
  now?: Date;
};

/**
 * API-mediated consent enforcement port. The worker never reads consent
 * tables directly; the trusted API evaluates the authoritative consent state.
 */
export type AiConsentPort = {
  checkConsent(input: AiConsentCheckInput): Promise<AiConsentDecision>;
};

export type AiDocumentContent = {
  documentVersionId: string;
  text: string;
  locator?: string;
  sha256?: string;
};

/**
 * API-mediated authorized document content port. The worker has no direct
 * storage/database credentials and only receives job-scoped content.
 */
export type AiDocumentSourcePort = {
  loadDocument(input: {
    tenantId: string;
    customerId: string;
    jobId: string;
    documentVersionId: string;
  }): Promise<AiDocumentContent | null>;
};

export type AiMappingInputs = {
  targetFields: AiTargetField[];
  sourceValues: AiSourceValue[];
};

export type AiMappingSourcePort = {
  loadMappingInputs(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    jobId: string;
    formTemplateVersionId: string;
    documentVersionIds?: string[];
  }): Promise<AiMappingInputs>;
};

export type AiAuditSubmission = {
  record: AiAuditRecord;
  consentId: string;
};

/**
 * API-mediated audit sink. Records contain references/hashes and provider
 * metadata only; raw document text and PII are never submitted.
 */
export type AiAuditPort = {
  recordRun(input: AiAuditSubmission): Promise<void>;
};

export type AiClaimedJob = {
  claim: JobClaim;
  jobToken: string;
};

/**
 * API-mediated queue/lease boundary for the AI worker. Claims are untrusted
 * until matched against authenticated context and a verified job token.
 */
export type AiJobQueuePort = {
  claim(worker: WorkerIdentity): Promise<AiClaimedJob | null>;
  heartbeat(lease: Lease): Promise<Lease>;
  complete(lease: Lease): Promise<void>;
  retry(lease: Lease, reason: string, retryAfterMs: number): Promise<void>;
  fail(lease: Lease, reason: string): Promise<void>;
  cancel(lease: Lease): Promise<void>;
};

export type AiJobTokenVerifier = {
  verify(token: string, context: AuthenticatedJobContext): Promise<JobTokenClaims>;
};
