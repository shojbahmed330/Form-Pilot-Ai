import { isUuid } from "@formpilot/shared/ids";
import { requireStaff } from "../auth/guards.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";

export type AuditArchiveRecord = {
  archiveId: string;
  organizationId: string;
  periodStart: string;
  periodEnd: string;
  eventCount: number;
  eventsSha256: string;
  createdAt: string;
};

export type AuditArchiveRepository = {
  archiveRange(input: {
    organizationId: string;
    before: string;
    limit: number;
  }): Promise<AuditArchiveRecord>;
  listArchives(organizationId: string): Promise<AuditArchiveRecord[]>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapArchive(value: unknown): AuditArchiveRecord {
  if (!isRecord(value) || !isUuid(value.archive_id ?? value.id)) {
    throw new ApiError("dependency_unavailable", "Audit archive response was invalid.");
  }

  const archiveId = String(value.archive_id ?? value.id);
  const organizationId = String(value.organization_id);
  const periodStart = String(value.period_start);
  const periodEnd = String(value.period_end);
  const eventCount = Number(value.event_count);
  const eventsSha256 = String(value.events_sha256);
  const createdAt = String(value.created_at);

  if (
    !isUuid(organizationId) ||
    !Number.isInteger(eventCount) ||
    eventCount <= 0 ||
    !/^[0-9a-f]{64}$/.test(eventsSha256) ||
    !Number.isFinite(Date.parse(periodStart)) ||
    !Number.isFinite(Date.parse(periodEnd)) ||
    !Number.isFinite(Date.parse(createdAt))
  ) {
    throw new ApiError("dependency_unavailable", "Audit archive response was invalid.");
  }

  return {
    archiveId,
    organizationId,
    periodStart,
    periodEnd,
    eventCount,
    eventsSha256,
    createdAt,
  };
}

export class AuditArchiveService {
  private readonly repository: AuditArchiveRepository;
  private readonly now: () => Date;

  constructor(options: { repository: AuditArchiveRepository; now?: () => Date }) {
    this.repository = options.repository;
    this.now = options.now ?? (() => new Date());
  }

  async list(principal: Principal | null): Promise<AuditArchiveRecord[]> {
    const staff = this.requireAuditor(principal);
    try {
      return await this.repository.listArchives(staff.tenantId);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("dependency_unavailable", "Audit archives are unavailable.");
    }
  }

  async create(
    principal: Principal | null,
    input: { before?: unknown; limit?: unknown } = {},
  ): Promise<AuditArchiveRecord> {
    const staff = this.requireAuditor(principal);
    const before = this.normalizeBefore(input.before);
    let limit = 5000;

    if (input.limit !== undefined) {
      if (
        typeof input.limit !== "number" ||
        !Number.isInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > 10000
      ) {
        throw new ApiError("validation_error", "Archive limit must be between 1 and 10000.");
      }
      limit = input.limit;
    }

    try {
      return await this.repository.archiveRange({
        organizationId: staff.tenantId,
        before,
        limit,
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("audit_archive_empty")) {
        throw new ApiError("conflict", "No audit events were found before that timestamp.");
      }
      if (message.includes("organization_not_found")) {
        throw new ApiError("not_found", "Organization was not found.");
      }
      if (message.includes("audit_archive_limit_invalid")) {
        throw new ApiError("validation_error", "Archive limit is invalid.");
      }
      throw new ApiError("dependency_unavailable", "Audit archive could not be created.");
    }
  }

  private requireAuditor(principal: Principal | null) {
    const staff = requireStaff(principal);
    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can manage audit archives.");
    }
    return staff;
  }

  private normalizeBefore(value: unknown): string {
    if (value === undefined || value === null) {
      return this.now().toISOString();
    }
    if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
      throw new ApiError("validation_error", "Archive cutoff must be an ISO timestamp.");
    }
    return new Date(value).toISOString();
  }
}

export function parseAuditArchiveRpcResult(value: unknown): AuditArchiveRecord {
  if (isRecord(value) && value.ok === true) {
    return mapArchive({
      ...value,
      archive_id: value.archive_id,
    });
  }
  throw new ApiError("dependency_unavailable", "Audit archive response was invalid.");
}
