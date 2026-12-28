import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hasPermission, PERMISSIONS } from "@formpilot/shared/permissions";
import {
  buildDocumentRequestQrUrl,
  buildGapReport,
  selectRequestableGaps,
  validateRequirementSet,
  UPLOAD_TOKEN_MAX_TTL_SECONDS,
  UPLOAD_TOKEN_MAX_USES,
  type DocumentRequestItem,
  type DocumentRequestStatus,
  type GapReport,
  type RequirementSet,
  type VaultDocumentCandidate,
} from "@formpilot/shared/requirements";
import type { CustomerProfileField } from "@formpilot/shared/customer-profile";
import type { DocumentVersionId, RequirementId } from "@formpilot/shared/domain-ids";
import { requireCustomer, requireStaff } from "../auth/guards.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";

export type ApplicationContext = {
  applicationId: string;
  customerId: string;
  tenantId: string;
  title: string;
  destinationName: string;
};

export type StoredDocumentRequestItem = DocumentRequestItem & {
  id: string;
};

export type StoredDocumentRequest = {
  requestId: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  requirementSetId: string;
  gapReportId: string;
  status: DocumentRequestStatus;
  expiresAt: string;
  createdAt: string;
  items: StoredDocumentRequestItem[];
};

export type CreateDocumentRequestRecord = {
  tenantId: string;
  customerId: string;
  applicationId: string;
  requirementSetId: string;
  gapReportId: string;
  expiresAt: string;
  items: DocumentRequestItem[];
};

export type SaveUploadTokenInput = {
  tokenId: string;
  tokenHash: string;
  requestId: string;
  customerId: string;
  createdAt: string;
  expiresAt: string;
  maxUses: number;
};

export type RedeemableDocumentRequest = {
  requestId: string;
  status: DocumentRequestStatus;
  expiresAt: string;
  applicationTitle?: string;
  applicationDestination?: string;
  items: DocumentRequestItem[];
};

export type RedeemUploadTokenResult =
  | {
      ok: true;
      customerId: string;
      request: RedeemableDocumentRequest;
    }
  | {
      ok: false;
      reason:
        | "invalid"
        | "not_authorized"
        | "deletion_pending"
        | "revoked"
        | "expired"
        | "exhausted"
        | "cancelled"
        | "request_expired";
    };

export type RefreshDocumentRequestResult = {
  requestId: string;
  status: DocumentRequestStatus;
  readyItems: number;
  totalItems: number;
  resume: boolean;
};

/**
 * Step 2 → orchestrator hand-off. When a refresh reports `resume`, the durable
 * job for the application is re-queued instead of being advanced inline: the
 * orchestrator owns the state machine, and this service only records the signal.
 */
export type ResumeApplicationSignal = {
  applicationId: string;
  requestId: string;
  reason: "document_request_ready";
  enqueuedAt: string;
};

export type DocumentRequestResumeSink = {
  enqueueApplicationResume(input: {
    tenantId: string;
    customerId: string;
    applicationId: string;
    requestId: string;
    reason: ResumeApplicationSignal["reason"];
  }): Promise<void>;
};

export type CancelDocumentRequestResult = RefreshDocumentRequestResult & {
  cancelledItems: number;
};

export type DocumentRequestRepository = {
  findApplication(applicationId: string): Promise<ApplicationContext | undefined>;
  canStaffManageApplication(input: {
    applicationId: string;
    authUserId: string;
    tenantId: string;
  }): Promise<boolean>;
  listProfileFields(customerId: string): Promise<CustomerProfileField[]>;
  listVaultCandidates(customerId: string): Promise<VaultDocumentCandidate[]>;
  getLatestRequirementSet(applicationId: string): Promise<RequirementSet | undefined>;
  findRequirementSet(requirementSetId: string): Promise<RequirementSet | undefined>;
  saveRequirementSet(set: RequirementSet): Promise<void>;
  findGapReport(gapReportId: string): Promise<GapReport | undefined>;
  saveGapReport(report: GapReport): Promise<void>;
  createDocumentRequest(input: CreateDocumentRequestRecord): Promise<StoredDocumentRequest>;
  findDocumentRequest(requestId: string): Promise<StoredDocumentRequest | undefined>;
  saveUploadToken(input: SaveUploadTokenInput): Promise<void>;
  redeemUploadToken(tokenHash: string, authUserId: string): Promise<RedeemUploadTokenResult>;
  registerUpload(
    requestId: string,
    requirementItemId: string,
    documentVersionId: string,
  ): Promise<void>;
  refreshDocumentRequest(requestId: string): Promise<RefreshDocumentRequestResult>;
  cancelDocumentRequest(requestId: string): Promise<RefreshDocumentRequestResult>;
};

export type DocumentRequestRateLimitOptions = {
  redeemLimit?: number;
  issueLimit?: number;
  windowMs?: number;
};

export type DocumentRequestServiceOptions = {
  repository: DocumentRequestRepository;
  qrBaseUrl: string;
  now?: () => Date;
  rateLimit?: DocumentRequestRateLimitOptions;
  resumeSink?: DocumentRequestResumeSink;
};

export type CreateRequirementSetInput = {
  version: number;
  status?: RequirementSet["status"];
  integrationRevision?: string;
  items: unknown[];
};

export type CreateDocumentRequestInput = {
  applicationId: string;
  gapReportId: string;
  expiresInDays: number;
};

export type IssueUploadTokenInput = {
  ttlSeconds: number;
  maxUses: number;
};

export type IssuedUploadToken = {
  token: string;
  url: string;
  expiresAt: string;
  requestId: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RAW_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Trusted application service for Step 2. Every privileged action resolves the
 * application/request first, then delegates staff authorization to a trusted
 * database check; the QR token is opaque, hashed at rest, TTL-bounded, and
 * redeemed only inside the owning customer's authenticated session.
 */
export class DocumentRequestService {
  private readonly repository: DocumentRequestRepository;
  private readonly qrBaseUrl: string;
  private readonly now: () => Date;
  private readonly redeemLimit: number;
  private readonly issueLimit: number;
  private readonly windowMs: number;
  private readonly windows = new Map<string, { startedAt: number; count: number }>();
  private readonly resumeSink?: DocumentRequestResumeSink;

  constructor(options: DocumentRequestServiceOptions) {
    this.repository = options.repository;
    this.qrBaseUrl = options.qrBaseUrl;
    this.now = options.now ?? (() => new Date());
    this.redeemLimit = options.rateLimit?.redeemLimit ?? 20;
    this.issueLimit = options.rateLimit?.issueLimit ?? 10;
    this.windowMs = options.rateLimit?.windowMs ?? 60_000;

    if (options.resumeSink !== undefined) {
      this.resumeSink = options.resumeSink;
    }
  }

  async createRequirementSet(
    principal: Principal | null,
    applicationId: string,
    input: CreateRequirementSetInput,
  ): Promise<{ requirementSet: RequirementSet }> {
    const staff = await this.requireManagingStaff(principal, applicationId);
    const application = await this.requireApplication(applicationId, staff.tenantId);
    const now = this.now();
    const items = input.items.map((item) => {
      const record = item as Record<string, unknown>;
      return { ...record, requirementId: randomUUID() };
    });
    const requirementSet = validateRequirementSet({
      requirementSetId: randomUUID(),
      applicationId: application.applicationId,
      customerId: application.customerId,
      version: input.version,
      status: input.status ?? "draft",
      items,
      createdAt: now.toISOString(),
      createdBy: `staff:${staff.userId}`,
      ...(input.integrationRevision === undefined
        ? {}
        : { integrationRevision: input.integrationRevision }),
    });

    await this.repository.saveRequirementSet(requirementSet);
    return { requirementSet };
  }

  async createGapReport(
    principal: Principal | null,
    applicationId: string,
  ): Promise<{ report: GapReport }> {
    const staff = await this.requireManagingStaff(principal, applicationId);
    const application = await this.requireApplication(applicationId, staff.tenantId);
    const requirementSet = await this.repository.getLatestRequirementSet(applicationId);

    if (requirementSet === undefined) {
      throw new ApiError(
        "conflict",
        "A requirement set must be saved before a gap report can be produced.",
      );
    }

    if (requirementSet.applicationId !== applicationId) {
      throw new ApiError("conflict", "The requirement set does not match this application.");
    }

    if (requirementSet.status !== "validated") {
      throw new ApiError(
        "conflict",
        "Only a schema-validated requirement set can be analyzed for gaps.",
      );
    }

    const [profileFields, documents] = await Promise.all([
      this.repository.listProfileFields(application.customerId),
      this.repository.listVaultCandidates(application.customerId),
    ]);
    const report = buildGapReport(
      {
        requirementSet,
        profileFields,
        documents,
        now: this.now(),
      },
      { now: this.now() },
    );

    await this.repository.saveGapReport(report);
    return { report };
  }

  async createDocumentRequest(
    principal: Principal | null,
    input: CreateDocumentRequestInput,
  ): Promise<{ request: StoredDocumentRequest }> {
    const staff = await this.requireManagingStaff(principal, input.applicationId);
    const application = await this.requireApplication(input.applicationId, staff.tenantId);

    if (
      !Number.isInteger(input.expiresInDays) ||
      input.expiresInDays < 1 ||
      input.expiresInDays > 30
    ) {
      throw new ApiError(
        "validation_error",
        "Document request expiry must be between 1 and 30 days.",
      );
    }

    const report = await this.repository.findGapReport(input.gapReportId);

    if (report === undefined) {
      throw new ApiError("not_found", "Gap report not found.");
    }

    if (
      report.applicationId !== input.applicationId ||
      report.customerId !== application.customerId
    ) {
      throw new ApiError("forbidden", "The gap report does not belong to this application.");
    }

    const requestable = selectRequestableGaps(report);

    if (requestable.length === 0) {
      throw new ApiError(
        "conflict",
        "This gap report has no customer-actionable document or information items.",
      );
    }

    const requirementSet = await this.repository.findRequirementSet(report.requirementSetId);

    if (requirementSet === undefined) {
      throw new ApiError("conflict", "The requirement set for this gap report is missing.");
    }

    if (requirementSet.status !== "validated") {
      throw new ApiError(
        "conflict",
        "A document request can only be created from a validated requirement set.",
      );
    }

    const requirementById = new Map(
      requirementSet.items.map((item) => [item.requirementId, item] as const),
    );
    const requestItems: DocumentRequestItem[] = [];

    for (const gap of requestable) {
      const requirement = requirementById.get(gap.requirementItemId);

      if (requirement === undefined) {
        throw new ApiError("conflict", "A gap item is missing its requirement.");
      }

      requestItems.push({
        requirementItemId: gap.requirementItemId,
        kind: requirement.kind,
        key: requirement.key,
        label: requirement.label,
        status: "pending",
        ...(requirement.documentCategory === undefined
          ? {}
          : { documentCategory: requirement.documentCategory }),
        ...(requirement.acceptedMimeTypes === undefined
          ? {}
          : { acceptedMimeTypes: requirement.acceptedMimeTypes }),
        ...(requirement.maxSizeBytes === undefined
          ? {}
          : { maxSizeBytes: requirement.maxSizeBytes }),
        ...(requirement.formatHint === undefined ? {} : { formatHint: requirement.formatHint }),
      });
    }

    const now = this.now();
    const expiresAt = new Date(now.getTime() + input.expiresInDays * 86_400_000);
    const request = await this.repository.createDocumentRequest({
      tenantId: staff.tenantId,
      customerId: application.customerId,
      applicationId: application.applicationId,
      requirementSetId: report.requirementSetId,
      gapReportId: report.gapReportId,
      expiresAt: expiresAt.toISOString(),
      items: requestItems,
    });

    return { request };
  }

  async issueUploadToken(
    principal: Principal | null,
    requestId: string,
    input: IssueUploadTokenInput,
  ): Promise<IssuedUploadToken> {
    const staff = requireStaff(principal);
    this.consumeRateLimit(`issue:${staff.userId}`, this.issueLimit);
    const request = await this.requireRequest(requestId);
    await this.assertStaffCanManage(staff, request);

    if (
      request.status === "cancelled" ||
      request.status === "expired" ||
      request.status === "ready" ||
      Date.parse(request.expiresAt) <= this.now().getTime()
    ) {
      throw new ApiError("conflict", "This document request is no longer open.");
    }

    if (
      !Number.isInteger(input.ttlSeconds) ||
      input.ttlSeconds < 1 ||
      input.ttlSeconds > UPLOAD_TOKEN_MAX_TTL_SECONDS
    ) {
      throw new ApiError(
        "validation_error",
        `Upload token TTL must be between 1 and ${UPLOAD_TOKEN_MAX_TTL_SECONDS} seconds.`,
      );
    }

    if (
      !Number.isInteger(input.maxUses) ||
      input.maxUses < 1 ||
      input.maxUses > UPLOAD_TOKEN_MAX_USES
    ) {
      throw new ApiError(
        "validation_error",
        `Upload token uses must be between 1 and ${UPLOAD_TOKEN_MAX_USES}.`,
      );
    }

    const token = randomBytes(32).toString("base64url");
    const issuedAt = this.now();
    const expiresAt = new Date(issuedAt.getTime() + input.ttlSeconds * 1_000);

    await this.repository.saveUploadToken({
      tokenId: randomUUID(),
      tokenHash: hashUploadToken(token),
      requestId: request.requestId,
      customerId: request.customerId,
      // Persist the same issue timestamp used to compute expiry so the DB TTL
      // constraint (expires_at <= created_at + max TTL) is not violated by
      // small clock/network skew at the maximum 30-minute TTL.
      createdAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      maxUses: input.maxUses,
    });

    return {
      token,
      url: buildDocumentRequestQrUrl(this.qrBaseUrl, token),
      expiresAt: expiresAt.toISOString(),
      requestId: request.requestId,
    };
  }

  async resolveUploadToken(
    principal: Principal | null,
    rawToken: string,
  ): Promise<{ request: RedeemableDocumentRequest }> {
    const customer = requireCustomer(principal);

    if (typeof rawToken !== "string" || !RAW_TOKEN_PATTERN.test(rawToken)) {
      throw new ApiError("validation_error", "The document request token is invalid.");
    }

    this.consumeRateLimit(`redeem:${customer.userId}`, this.redeemLimit);

    let result: RedeemUploadTokenResult;

    try {
      result = await this.repository.redeemUploadToken(hashUploadToken(rawToken), customer.userId);
    } catch {
      throw new ApiError(
        "dependency_unavailable",
        "The document request could not be opened right now.",
      );
    }

    if (!result.ok) {
      if (result.reason === "invalid") {
        throw new ApiError("forbidden", "This document request link is not valid.");
      }

      throw new ApiError(
        "forbidden",
        "This document request link is expired, revoked, or not available for this account.",
      );
    }

    if (result.customerId !== customer.customerId) {
      throw new ApiError("forbidden", "This document request belongs to another customer.");
    }

    return { request: result.request };
  }

  async registerUpload(
    principal: Principal | null,
    requestId: string,
    requirementItemId: string,
    documentVersionId: string,
  ): Promise<RefreshDocumentRequestResult> {
    const customer = requireCustomer(principal);

    if (!UUID_PATTERN.test(requirementItemId) || !UUID_PATTERN.test(documentVersionId)) {
      throw new ApiError("validation_error", "The upload reference is invalid.");
    }

    const request = await this.requireRequest(requestId);

    if (request.customerId !== customer.customerId) {
      throw new ApiError("forbidden", "This document request belongs to another customer.");
    }

    if (!request.items.some((item) => item.requirementItemId === requirementItemId)) {
      throw new ApiError("not_found", "The requested document item was not found.");
    }

    try {
      await this.repository.registerUpload(requestId, requirementItemId, documentVersionId);
      const refreshed = await this.repository.refreshDocumentRequest(requestId);
      await this.signalResume(request, refreshed);
      return refreshed;
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }

      throw new ApiError("dependency_unavailable", "The upload could not be registered right now.");
    }
  }

  async refreshDocumentRequest(
    principal: Principal | null,
    requestId: string,
  ): Promise<RefreshDocumentRequestResult> {
    const request = await this.requireRequest(requestId);

    if (principal === null) {
      throw new ApiError("unauthenticated", "Authentication is required.");
    }

    if (principal.type === "customer") {
      if (request.customerId !== principal.customerId) {
        throw new ApiError("forbidden", "This document request belongs to another customer.");
      }
    } else {
      await this.assertStaffCanManage(principal, request);
    }

    return this.repository.refreshDocumentRequest(requestId);
  }

  /**
   * Called by the scan-verdict path (or a staff refresh) once every item is
   * accepted. A failed enqueue is logged by the sink and never blocks the
   * customer's upload confirmation.
   */
  async resumeApplicationWhenReady(requestId: string): Promise<RefreshDocumentRequestResult> {
    const request = await this.requireRequest(requestId);
    const refreshed = await this.repository.refreshDocumentRequest(requestId);
    await this.signalResume(request, refreshed);
    return refreshed;
  }

  private async signalResume(
    request: { requestId: string; applicationId: string; tenantId: string; customerId: string },
    refreshed: RefreshDocumentRequestResult,
  ): Promise<void> {
    if (this.resumeSink === undefined || !refreshed.resume) return;

    await this.resumeSink.enqueueApplicationResume({
      tenantId: request.tenantId,
      customerId: request.customerId,
      applicationId: request.applicationId,
      requestId: request.requestId,
      reason: "document_request_ready",
    });
  }

  /**
   * Staff-only cancellation. Cancelling is terminal: uploaded-but-unscanned
   * documents are never promoted, and the request can no longer be redeemed.
   */
  async cancelDocumentRequest(
    principal: Principal | null,
    requestId: string,
  ): Promise<RefreshDocumentRequestResult> {
    const staff = requireStaff(principal);
    this.consumeRateLimit(`cancel:${staff.userId}`, this.issueLimit);
    const request = await this.requireRequest(requestId);
    await this.assertStaffCanManage(staff, request);

    if (request.status === "cancelled") {
      return {
        requestId: request.requestId,
        status: "cancelled",
        readyItems: 0,
        totalItems: request.items.length,
        resume: false,
      };
    }

    if (request.status === "ready") {
      throw new ApiError("conflict", "A completed document request cannot be cancelled.");
    }

    return this.repository.cancelDocumentRequest(requestId);
  }

  async getDocumentRequest(
    principal: Principal | null,
    requestId: string,
  ): Promise<StoredDocumentRequest> {
    const request = await this.requireRequest(requestId);

    if (principal === null) {
      throw new ApiError("unauthenticated", "Authentication is required.");
    }

    if (principal.type === "customer") {
      if (request.customerId !== principal.customerId) {
        throw new ApiError("forbidden", "This document request belongs to another customer.");
      }
    } else {
      await this.assertStaffCanManage(principal, request);
    }

    return request;
  }

  private async requireManagingStaff(
    principal: Principal | null,
    applicationId: string,
  ): Promise<StaffPrincipal> {
    const staff = requireStaff(principal);

    if (!hasPermission(staff.role, PERMISSIONS.applicationsEdit)) {
      throw new ApiError("forbidden", "The applications.edit permission is required.");
    }

    if (!UUID_PATTERN.test(applicationId)) {
      throw new ApiError("validation_error", "Application ID is invalid.");
    }

    await this.requireApplication(applicationId, staff.tenantId);
    await this.assertStaffCanManage(staff, { applicationId });
    return staff;
  }

  private async requireApplication(
    applicationId: string,
    tenantId: string,
  ): Promise<ApplicationContext> {
    if (!UUID_PATTERN.test(applicationId)) {
      throw new ApiError("validation_error", "Application ID is invalid.");
    }

    const application = await this.repository.findApplication(applicationId);

    if (application === undefined) {
      throw new ApiError("not_found", "Application not found.");
    }

    if (application.tenantId !== tenantId) {
      throw new ApiError("forbidden", "The application belongs to another organization.");
    }

    return application;
  }

  private async requireRequest(requestId: string): Promise<StoredDocumentRequest> {
    if (!UUID_PATTERN.test(requestId)) {
      throw new ApiError("validation_error", "Document request ID is invalid.");
    }

    const request = await this.repository.findDocumentRequest(requestId);

    if (request === undefined) {
      throw new ApiError("not_found", "Document request not found.");
    }

    return request;
  }

  private async assertStaffCanManage(
    staff: StaffPrincipal,
    request: { applicationId: string },
  ): Promise<void> {
    const allowed = await this.repository.canStaffManageApplication({
      applicationId: request.applicationId,
      authUserId: staff.userId,
      tenantId: staff.tenantId,
    });

    if (!allowed) {
      throw new ApiError(
        "forbidden",
        "The required application assignment or customer grant is missing.",
      );
    }
  }

  private consumeRateLimit(key: string, limit: number): void {
    const now = this.now().getTime();
    const window = this.windows.get(key);

    if (window === undefined || now - window.startedAt >= this.windowMs) {
      this.windows.set(key, { startedAt: now, count: 1 });
      return;
    }

    if (window.count >= limit) {
      throw new ApiError("rate_limited", "Too many attempts. Please wait and try again.");
    }

    window.count += 1;
  }
}

export function hashUploadToken(rawToken: string): string {
  if (!RAW_TOKEN_PATTERN.test(rawToken)) {
    throw new Error("Document request token is invalid.");
  }

  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export type { RequirementId, DocumentVersionId };
