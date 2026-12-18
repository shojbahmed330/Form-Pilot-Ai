import { createHash, randomBytes } from "node:crypto";
import {
  HUMAN_HANDOFF_MAX_TTL_SECONDS,
  type HumanHandoffMode,
  type HumanHandoffStatus,
  type HumanHandoffType,
} from "@formpilot/shared/browser-automation";
import { isUuid } from "@formpilot/shared/ids";
import { requireCustomer, requireStaff } from "../auth/guards.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";

export const HANDOFF_COMPLETION_ACTORS = ["customer", "staff", "system"] as const;
export type HandoffCompletionActor = (typeof HANDOFF_COMPLETION_ACTORS)[number];

export type HandoffRecord = {
  handoffId: string;
  tenantId: string;
  customerId: string;
  applicationId: string;
  jobId: string;
  handoffType: HumanHandoffType;
  mode: HumanHandoffMode;
  status: HandoffStatus;
  reason: string;
  instructions: string | null;
  expiresAt: string;
  completedAt: string | null;
};

type HandoffStatus = HumanHandoffStatus;

export type StaffHandoffView = HandoffRecord & {
  completedByType: HandoffCompletionActor | null;
  completedByMemberId: string | null;
  completedByCustomerUserId: string | null;
  evidenceHash: string | null;
};

export type CustomerHandoffView = {
  handoffId: string;
  handoffType: HumanHandoffType;
  mode: HumanHandoffMode;
  status: HandoffStatus;
  reason: string;
  instructions: string | null;
  expiresAt: string;
  completedAt: string | null;
};

export type HandoffRepository = {
  findById(handoffId: string): Promise<StaffHandoffView | undefined>;
  canStaffManageCustomer(input: {
    tenantId: string;
    authUserId: string;
    customerId: string;
  }): Promise<boolean>;
  complete(input: {
    handoffId: string;
    completionType: HandoffCompletionActor;
    actorMemberId?: string | null;
    customerUserId?: string | null;
    evidenceHash?: string | null;
  }): Promise<StaffHandoffView>;
  cancel(handoffId: string): Promise<StaffHandoffView>;
  expireDue(nowIso: string): Promise<number>;
  issueRemoteToken(input: {
    handoffId: string;
    tokenHash: string;
    expiresAt: string;
  }): Promise<{ tokenId: string; expiresAt: string }>;
  redeemRemoteToken(input: {
    handoffId: string;
    customerId: string;
    tokenHash: string;
    customerUserId: string;
    evidenceHash: string | null;
  }): Promise<StaffHandoffView>;
};

export type IssuedRemoteHandoffToken = {
  handoffId: string;
  token: string;
  path: string;
  expiresAt: string;
};

const UUID_OR_NULL = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVIDENCE_HASH_PATTERN = /^[0-9a-f]{64}$/;
const REMOTE_HANDOFF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export class HandoffError extends Error {
  readonly code:
    | "invalid_input"
    | "forbidden"
    | "not_found"
    | "conflict"
    | "dependency_unavailable";

  constructor(code: HandoffError["code"], message: string) {
    super(message);
    this.name = "HandoffError";
    this.code = code;
  }
}

function toCustomerView(record: StaffHandoffView): CustomerHandoffView {
  return {
    handoffId: record.handoffId,
    handoffType: record.handoffType,
    mode: record.mode,
    status: record.status,
    reason: record.reason,
    instructions: record.instructions,
    expiresAt: record.expiresAt,
    completedAt: record.completedAt,
  };
}

function normalizeEvidenceHash(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== "string") {
    throw new ApiError("validation_error", "Evidence hash must be a SHA-256 hex string.");
  }

  const normalized = value.trim().toLowerCase();

  if (normalized.length === 0) {
    return null;
  }

  if (!EVIDENCE_HASH_PATTERN.test(normalized)) {
    throw new ApiError("validation_error", "Evidence hash must be a SHA-256 hex string.");
  }

  return normalized;
}

export class HandoffService {
  private readonly repository: HandoffRepository;
  private readonly now: () => Date;

  constructor(options: { repository: HandoffRepository; now?: () => Date }) {
    this.repository = options.repository;
    this.now = options.now ?? (() => new Date());
  }

  async getForStaff(principal: Principal | null, handoffId: string): Promise<StaffHandoffView> {
    const staff = requireStaff(principal);
    const handoff = await this.requireHandoff(handoffId);
    await this.assertStaffCanAccess(staff, handoff);
    return handoff;
  }

  async completeForStaff(
    principal: Principal | null,
    handoffId: string,
    input: { evidenceHash?: unknown; actorMemberId?: unknown } = {},
  ): Promise<StaffHandoffView> {
    const staff = requireStaff(principal);
    const handoff = await this.requireHandoff(handoffId);
    await this.assertStaffCanAccess(staff, handoff);
    const evidenceHash = normalizeEvidenceHash(input.evidenceHash);
    const actorMemberId = this.resolveStaffMemberId(staff, input.actorMemberId);

    try {
      return await this.repository.complete({
        handoffId: handoff.handoffId,
        completionType: "staff",
        actorMemberId,
        customerUserId: null,
        evidenceHash,
      });
    } catch (error) {
      throw this.mapRepositoryError(error);
    }
  }

  async cancelForStaff(principal: Principal | null, handoffId: string): Promise<StaffHandoffView> {
    const staff = requireStaff(principal);
    const handoff = await this.requireHandoff(handoffId);
    await this.assertStaffCanAccess(staff, handoff);

    try {
      return await this.repository.cancel(handoff.handoffId);
    } catch (error) {
      throw this.mapRepositoryError(error);
    }
  }

  async expireDueForStaff(
    principal: Principal | null,
    nowIso?: unknown,
  ): Promise<{ expired: number }> {
    const staff = requireStaff(principal);

    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can expire handoffs.");
    }

    const now = this.normalizeNow(nowIso);

    try {
      const expired = await this.repository.expireDue(now);
      return { expired };
    } catch (error) {
      throw this.mapRepositoryError(error);
    }
  }

  async issueRemoteTokenForStaff(
    principal: Principal | null,
    handoffId: string,
    ttlSecondsInput?: unknown,
  ): Promise<IssuedRemoteHandoffToken> {
    const staff = requireStaff(principal);
    const handoff = await this.requireHandoff(handoffId);
    await this.assertStaffCanAccess(staff, handoff);

    if (handoff.mode !== "remote_handoff") {
      throw new ApiError("conflict", "Remote handoff tokens require a remote handoff session.");
    }

    if (handoff.status !== "pending" && handoff.status !== "in_progress") {
      throw new ApiError("conflict", "Handoff is no longer active.");
    }

    const nowMs = this.now().getTime();
    const handoffExpiresMs = Date.parse(handoff.expiresAt);

    if (!Number.isFinite(handoffExpiresMs) || handoffExpiresMs <= nowMs) {
      throw new ApiError("conflict", "Handoff has expired.");
    }

    const ttlSeconds = ttlSecondsInput ?? HUMAN_HANDOFF_MAX_TTL_SECONDS;

    if (
      typeof ttlSeconds !== "number" ||
      !Number.isInteger(ttlSeconds) ||
      ttlSeconds < 30 ||
      ttlSeconds > HUMAN_HANDOFF_MAX_TTL_SECONDS
    ) {
      throw new ApiError(
        "validation_error",
        `Remote handoff token TTL must be an integer between 30 and ${HUMAN_HANDOFF_MAX_TTL_SECONDS} seconds.`,
      );
    }

    const expiresMs = Math.min(nowMs + ttlSeconds * 1_000, handoffExpiresMs);
    const expiresAt = new Date(expiresMs).toISOString();
    const token = randomBytes(32).toString("base64url");
    const tokenHash = sha256Hex(token);

    try {
      const issued = await this.repository.issueRemoteToken({
        handoffId: handoff.handoffId,
        tokenHash,
        expiresAt,
      });
      return {
        handoffId: handoff.handoffId,
        token,
        path: `/portal/handoffs/${handoff.handoffId}?token=${encodeURIComponent(token)}`,
        expiresAt: issued.expiresAt,
      };
    } catch (error) {
      throw this.mapRepositoryError(error);
    }
  }

  async completeRemoteForCustomer(
    principal: Principal | null,
    handoffId: string,
    input: { token?: unknown; evidenceHash?: unknown } = {},
  ): Promise<CustomerHandoffView> {
    const customer = requireCustomer(principal);
    const handoff = await this.requireCustomerHandoff(customer.customerId, handoffId);

    if (handoff.mode !== "remote_handoff") {
      throw new ApiError("conflict", "This handoff is not a remote handoff.");
    }

    if (typeof input.token !== "string" || !REMOTE_HANDOFF_TOKEN_PATTERN.test(input.token)) {
      throw new ApiError("validation_error", "Remote handoff token is invalid.");
    }

    const evidenceHash = normalizeEvidenceHash(input.evidenceHash);
    const customerUserId = isUuid(customer.userId) ? customer.userId : null;

    if (customerUserId === null) {
      throw new ApiError("forbidden", "A valid customer user identity is required.");
    }

    try {
      const completed = await this.repository.redeemRemoteToken({
        handoffId: handoff.handoffId,
        customerId: customer.customerId,
        tokenHash: sha256Hex(input.token),
        customerUserId,
        evidenceHash,
      });
      return toCustomerView(completed);
    } catch (error) {
      throw this.mapRepositoryError(error);
    }
  }

  async getForCustomer(
    principal: Principal | null,
    handoffId: string,
  ): Promise<CustomerHandoffView> {
    const customer = requireCustomer(principal);
    const handoff = await this.requireCustomerHandoff(customer.customerId, handoffId);
    return toCustomerView(handoff);
  }

  async completeForCustomer(
    principal: Principal | null,
    handoffId: string,
    input: { evidenceHash?: unknown } = {},
  ): Promise<CustomerHandoffView> {
    const customer = requireCustomer(principal);
    const handoff = await this.requireCustomerHandoff(customer.customerId, handoffId);
    const evidenceHash = normalizeEvidenceHash(input.evidenceHash);
    const customerUserId = isUuid(customer.userId) ? customer.userId : null;

    try {
      const completed = await this.repository.complete({
        handoffId: handoff.handoffId,
        completionType: "customer",
        actorMemberId: null,
        customerUserId,
        evidenceHash,
      });
      return toCustomerView(completed);
    } catch (error) {
      throw this.mapRepositoryError(error);
    }
  }

  private async requireHandoff(handoffId: string): Promise<StaffHandoffView> {
    if (typeof handoffId !== "string" || !UUID_OR_NULL.test(handoffId)) {
      throw new ApiError("validation_error", "Handoff ID must be a UUID.");
    }

    const handoff = await this.repository.findById(handoffId);

    if (handoff === undefined) {
      throw new ApiError("not_found", "Handoff was not found.");
    }

    return handoff;
  }

  private async requireCustomerHandoff(
    customerId: string,
    handoffId: string,
  ): Promise<StaffHandoffView> {
    const handoff = await this.requireHandoff(handoffId);

    if (handoff.customerId !== customerId) {
      throw new ApiError("not_found", "Handoff was not found.");
    }

    return handoff;
  }

  private async assertStaffCanAccess(
    staff: StaffPrincipal,
    handoff: StaffHandoffView,
  ): Promise<void> {
    if (handoff.tenantId !== staff.tenantId) {
      throw new ApiError("not_found", "Handoff was not found.");
    }

    const allowed = await this.repository.canStaffManageCustomer({
      tenantId: staff.tenantId,
      authUserId: staff.userId,
      customerId: handoff.customerId,
    });

    if (!allowed) {
      throw new ApiError("forbidden", "The required customer assignment or grant is missing.");
    }
  }

  private resolveStaffMemberId(staff: StaffPrincipal, explicit: unknown): string | null {
    if (explicit !== undefined && explicit !== null) {
      if (typeof explicit !== "string" || !isUuid(explicit)) {
        throw new ApiError("validation_error", "Actor member ID must be a UUID.");
      }

      if (explicit !== staff.memberId && explicit !== staff.userId) {
        throw new ApiError(
          "forbidden",
          "Actor member ID must match the authenticated staff member.",
        );
      }

      return explicit;
    }

    return staff.memberId !== undefined && isUuid(staff.memberId) ? staff.memberId : null;
  }

  private normalizeNow(value: unknown): string {
    if (value === undefined || value === null) {
      return new Date().toISOString();
    }

    if (typeof value !== "string") {
      throw new ApiError("validation_error", "Expiry timestamp must be an ISO date.");
    }

    const parsed = Date.parse(value);

    if (!Number.isFinite(parsed)) {
      throw new ApiError("validation_error", "Expiry timestamp must be an ISO date.");
    }

    return new Date(parsed).toISOString();
  }

  private mapRepositoryError(error: unknown): unknown {
    if (error instanceof ApiError) {
      return error;
    }

    if (error instanceof HandoffError) {
      const code =
        error.code === "invalid_input"
          ? "validation_error"
          : error.code === "not_found"
            ? "not_found"
            : error.code === "forbidden"
              ? "forbidden"
              : error.code === "conflict"
                ? "conflict"
                : "dependency_unavailable";
      return new ApiError(code, error.message);
    }

    return new ApiError("dependency_unavailable", "Handoff service is temporarily unavailable.");
  }
}
