export const JOB_TOKEN_VERSION = 2;
export const JOB_TOKEN_VERSION_V1 = 1;
export const JOB_TOKEN_ISSUER = "formpilot-api";
export const JOB_TOKEN_AUDIENCE = "formpilot-worker";
export const JOB_TOKEN_DEFAULT_TTL_SECONDS = 300;
export const JOB_TOKEN_MIN_TTL_SECONDS = 1;
export const JOB_TOKEN_MAX_TTL_SECONDS = 900;
export const JOB_TOKEN_CLOCK_SKEW_SECONDS = 30;

export const JOB_TYPES = ["ai_extract", "ai_map", "submit"] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_SCOPES = ["ai.extract", "ai.map", "submission.execute"] as const;
export type JobScope = (typeof JOB_SCOPES)[number];

export const WORKER_POOLS = ["ai", "browser"] as const;
export type WorkerPool = (typeof WORKER_POOLS)[number];

export const APPROVAL_ROLES = ["internal_review", "customer"] as const;
export type ApprovalRole = (typeof APPROVAL_ROLES)[number];

export type JobApproval = {
  approvalId: string;
  approvalRequestId: string;
  role: ApprovalRole;
};

export const JOB_TYPE_SCOPE: Record<JobType, JobScope> = {
  ai_extract: "ai.extract",
  ai_map: "ai.map",
  submit: "submission.execute",
};

export const JOB_TYPE_POOL: Record<JobType, WorkerPool> = {
  ai_extract: "ai",
  ai_map: "ai",
  submit: "browser",
};

export type JobTokenClaims = {
  iss: string;
  aud: string;
  sub: string;
  jti: string;
  iat: number;
  nbf: number;
  exp: number;
  token_version: number;
  authorization_version: number;
  tenant_id: string;
  customer_id: string;
  application_id: string;
  job_type: JobType;
  scope: JobScope;
  attempt: number;
  worker_id: string;
  instance_id: string;
  lease_id: string;
  worker_pool: WorkerPool;
  document_version_ids?: string[];
  form_template_version_id?: string;
  snapshot_id?: string;
  snapshot_hash?: string;
  integration_id?: string;
  approvals?: JobApproval[];
};
