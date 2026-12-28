import type { AutomationJobStageName, AutomationJobStatus } from "@formpilot/shared/orchestrator";
import type { StaffRole } from "@formpilot/shared/permissions";

export type OrchestratorErrorCode =
  | "invalid_input"
  | "forbidden"
  | "customer_not_authorized"
  | "idempotency_conflict"
  | "job_not_found"
  | "job_not_active"
  | "invalid_transition"
  | "approval_not_required"
  | "budget_exceeded";

export class OrchestratorError extends Error {
  readonly code: OrchestratorErrorCode;

  constructor(code: OrchestratorErrorCode, message: string) {
    super(message);
    this.name = "OrchestratorError";
    this.code = code;
  }
}

export class OrchestratorStageError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, options: { retryable?: boolean } = {}) {
    super(message);
    this.name = "OrchestratorStageError";
    this.code = code;
    this.retryable = options.retryable ?? true;
  }
}

export type AutomationPlan = {
  instructionText: string;
  customerName?: string;
  institutionName?: string;
  programName?: string;
  deadline?: string;
  siteUrl?: string;
  customerId?: string;
  integrationId?: string;
  integrationRevisionId?: string;
  requiresApproval?: boolean;
  clarificationQuestions: string[];
  readyForPlanning: boolean;
};

export type AutomationJob = {
  id: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  operatorMemberId: string;
  status: AutomationJobStatus;
  instructionText: string;
  instructionHash: string;
  idempotencyKey: string;
  plan: AutomationPlan | null;
  integrationId: string | null;
  integrationRevisionId: string | null;
  requirementSetId: string | null;
  gapReportId: string | null;
  documentRequestId: string | null;
  snapshotId: string | null;
  snapshotHash: string | null;
  receiptReference: string | null;
  attempt: number;
  maxAttempts: number;
  costBudgetCents: number;
  costSpentCents: number;
  approvalRequired: boolean;
  approvalGrantedAt: string | null;
  approvalGrantedByMemberId: string | null;
  pauseReason: string | null;
  resumeStatus: AutomationJobStatus | null;
  errorCode: string | null;
  cancelRequestedAt: string | null;
  leaseId: string | null;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  nextRunAt: string;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type AutomationStageRecord = {
  jobId: string;
  tenantId: string;
  stage: AutomationJobStageName;
  status: "succeeded" | "failed";
  attempt: number;
  inputRefs: Record<string, unknown>;
  outputRefs: Record<string, unknown>;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string;
  createdAt: string;
};

export type AutomationEventRecord = {
  jobId: string;
  tenantId: string;
  stage: AutomationJobStageName | null;
  event: string;
  actorType: "staff" | "customer" | "system" | "worker";
  actorMemberId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type CreateAutomationJobRecord = {
  tenantId: string;
  customerId: string;
  applicationId?: string;
  operatorMemberId: string;
  instructionText: string;
  instructionHash: string;
  idempotencyKey: string;
  plan: AutomationPlan;
  status: "instruction_received" | "awaiting_clarification";
  pauseReason: string | null;
  maxAttempts?: number;
  costBudgetCents?: number;
};

export type AutomationJobRepository = {
  createJob(input: CreateAutomationJobRecord): Promise<{ job: AutomationJob; created: boolean }>;
  findJob(tenantId: string, jobId: string): Promise<AutomationJob | undefined>;
  findJobByDocumentRequest(
    tenantId: string,
    requestId: string,
    input: { customerId: string; applicationId: string },
  ): Promise<AutomationJob | undefined>;
  listJobs(
    tenantId: string,
    filters?: { applicationId?: string; customerId?: string },
  ): Promise<AutomationJob[]>;
  listReadyDocumentResumeCandidates?(): Promise<DocumentResumeCandidate[]>;
  saveJob(job: AutomationJob): Promise<void>;
  appendStage(stage: AutomationStageRecord): Promise<void>;
  appendEvent(event: AutomationEventRecord): Promise<void>;
  listStages(tenantId: string, jobId: string): Promise<AutomationStageRecord[]>;
  listEvents(tenantId: string, jobId: string): Promise<AutomationEventRecord[]>;
};

export type DocumentResumeCandidate = {
  jobId: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  requestId: string;
  status: "awaiting_documents" | "documents_ready";
};

export type CustomerMatch = {
  customerId: string;
  displayName: string;
};

export type CustomerResolverPort = {
  resolveByName(input: { tenantId: string; name: string }): Promise<CustomerMatch[]>;
};

export type StaffCustomerAuthorizationPort = {
  authorizeCustomer(input: {
    tenantId: string;
    staffUserId: string;
    role: StaffRole;
    customerId: string;
  }): Promise<boolean>;
};

export type DiscoveryStageInput = {
  tenantId: string;
  customerId: string;
  applicationId: string;
  plan: AutomationPlan;
};

export type DiscoveryStagePort = {
  discover(input: DiscoveryStageInput): Promise<{
    integrationId: string;
    integrationRevisionId: string;
    costCents?: number;
  }>;
};

export type RequirementsStagePort = {
  createRequirementSet(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    integrationId: string;
    integrationRevisionId: string;
    plan: AutomationPlan;
  }): Promise<{ requirementSetId: string; costCents?: number }>;
};

export type GapStagePort = {
  analyze(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    requirementSetId: string;
  }): Promise<{ gapReportId: string; hasMissingItems: boolean; costCents?: number }>;
};

export type DocumentRequestStagePort = {
  createRequest(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    requirementSetId: string;
    gapReportId: string;
  }): Promise<{ requestId: string; costCents?: number }>;
};

export type AiFillStagePort = {
  prepare(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    jobId: string;
    requirementSetId: string;
    attempt?: number;
  }): Promise<{
    fields: unknown[];
    needsInput: string[];
    costCents?: number;
    pending?: { jobId: string };
  }>;
};

export type SnapshotStagePort = {
  createSnapshot(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    integrationId: string;
    integrationRevisionId: string;
    requirementSetId: string;
  }): Promise<{
    snapshotId: string;
    snapshotHash: string;
    requiresApproval: boolean;
    costCents?: number;
  }>;
};

export type SubmissionStagePort = {
  enqueueSubmission(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    jobId: string;
    snapshotId: string;
    snapshotHash: string;
    integrationId: string;
  }): Promise<{
    status: "submitted" | "needs_review" | "queued";
    receiptReference?: string;
    attemptId?: string;
    costCents?: number;
  }>;
};

export type NotificationPort = {
  notify(input: {
    tenantId: string;
    customerId: string;
    operatorMemberId: string;
    jobId: string;
    audience: "customer" | "operator" | "both";
    kind: string;
    title: string;
    body: string;
  }): Promise<void>;
};

export type AutomationAdapters = {
  customerResolver?: CustomerResolverPort;
  authorizeCustomer: StaffCustomerAuthorizationPort["authorizeCustomer"];
  discovery: DiscoveryStagePort;
  requirements: RequirementsStagePort;
  gap: GapStagePort;
  documentRequests: DocumentRequestStagePort;
  aiFill: AiFillStagePort;
  snapshot: SnapshotStagePort;
  submission: SubmissionStagePort;
  notifications: NotificationPort;
};
