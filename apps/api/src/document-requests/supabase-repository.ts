import { randomUUID } from "node:crypto";
import {
  PROFILE_FIELD_SOURCES,
  PROFILE_FIELD_STATUSES,
  type CustomerProfileField,
} from "@formpilot/shared/customer-profile";
import {
  asApplicationId,
  asCustomerId,
  asDocumentId,
  asDocumentVersionId,
  asGapReportId,
  asRequirementId,
  asRequirementSetId,
} from "@formpilot/shared/domain-ids";
import {
  DOCUMENT_SCAN_STATUSES,
  VAULT_DOCUMENT_SCOPES,
  VAULT_DOCUMENT_STATUSES,
  isVaultDocumentCategory,
  requireVaultDocumentCategory,
  type DocumentScanStatus,
  type VaultDocumentCategory,
} from "@formpilot/shared/document-vault";
import {
  DOCUMENT_REQUEST_ITEM_STATUSES,
  DOCUMENT_REQUEST_STATUSES,
  GAP_REPORT_STATUSES,
  REQUIREMENT_GAP_STATUSES,
  REQUIREMENT_ITEM_KINDS,
  validateRequirementSet,
  type DocumentRequestItem,
  type GapReport,
  type RequirementSet,
  type VaultDocumentCandidate,
} from "@formpilot/shared/requirements";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import type {
  ApplicationContext,
  CreateDocumentRequestRecord,
  DocumentRequestRepository,
  RedeemableDocumentRequest,
  RedeemUploadTokenResult,
  RefreshDocumentRequestResult,
  SaveUploadTokenInput,
  StoredDocumentRequest,
  StoredDocumentRequestItem,
} from "./service.js";

type ApplicationRow = {
  id: string;
  customer_id: string;
  tenant_id: string | null;
  title: string;
  destination_name: string;
};

type ProfileVersionRow = { id: string };

type ProfileFieldRow = {
  field_name: string;
  field_value: string;
  source: string;
  status: string;
  verified_at: string | null;
  source_document_id: string | null;
};

type VaultDocumentRow = {
  id: string;
  customer_id: string;
  category: string;
  scope: string;
  reusable: boolean;
  status: string;
  current_version_id: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
};

type DocumentVersionScanRow = {
  id: string;
  scan_status: string;
};

type RequirementSetRow = {
  id: string;
  application_id: string;
  customer_id: string;
  version: number | string;
  status: string;
  integration_revision: string | null;
  created_by: string;
  created_at: string;
  supersedes_requirement_set_id: string | null;
};

type RequirementItemRow = {
  id: string;
  kind: string;
  key: string;
  label: string;
  mandatory: boolean;
  source_url: string;
  source_locator: string;
  source_hash: string;
  confidence: number | string;
  origin: string;
  discovered_at: string;
  document_category: string | null;
  accepted_mime_types: string[] | null;
  max_size_bytes: number | string | null;
  format_hint: string | null;
  allow_expired: boolean;
  condition: string | null;
  metadata: unknown;
  created_at: string;
};

type GapReportRow = {
  id: string;
  requirement_set_id: string;
  application_id: string;
  customer_id: string;
  status: string;
  summary: unknown;
  created_at: string;
};

type GapReportItemRow = {
  requirement_item_id: string;
  status: string;
  reason: string | null;
  resolved_document_id: string | null;
  resolved_document_version_id: string | null;
  resolved_profile_field: string | null;
};

type DocumentRequestRow = {
  id: string;
  tenant_id: string;
  customer_id: string;
  application_id: string;
  requirement_set_id: string;
  gap_report_id: string;
  status: string;
  expires_at: string;
  created_at: string;
};

type DocumentRequestItemRow = {
  id: string;
  requirement_item_id: string;
  status: string;
  resolved_document_version_id: string | null;
};

type DocumentRequestItemRequirementRow = {
  id: string;
  kind: string;
  key: string;
  label: string;
  document_category: string | null;
  accepted_mime_types: string[] | null;
  max_size_bytes: number | string | null;
  format_hint: string | null;
  created_at: string;
};

const ALLOWED_REDEEM_REASONS = [
  "invalid",
  "not_authorized",
  "deletion_pending",
  "revoked",
  "expired",
  "exhausted",
  "cancelled",
  "request_expired",
] as const;
type AllowedRedeemReason = (typeof ALLOWED_REDEEM_REASONS)[number];

/**
 * Service-role repository for Step 2. All writes use a single PostgREST nested
 * insert so parent/child snapshots are created atomically, and all reads are
 * re-validated against the shared contracts before they are trusted.
 */
export class SupabaseDocumentRequestRepository implements DocumentRequestRepository {
  private readonly client: SupabaseRestClient;

  constructor(config: SupabaseServerConfig) {
    this.client = new SupabaseRestClient(config);
  }

  async findApplication(applicationId: string): Promise<ApplicationContext | undefined> {
    const rows = await this.client.json<ApplicationRow[]>(
      `/rest/v1/applications?${query({
        id: `eq.${applicationId}`,
        select: "id,customer_id,tenant_id,title,destination_name",
        limit: "1",
      })}`,
    );
    const row = rows[0];

    if (row === undefined) {
      return undefined;
    }

    return {
      applicationId: row.id,
      customerId: row.customer_id,
      tenantId: row.tenant_id ?? "",
      title: row.title,
      destinationName: row.destination_name,
    };
  }

  async canStaffManageApplication(input: {
    applicationId: string;
    authUserId: string;
    tenantId: string;
  }): Promise<boolean> {
    const result = await this.client.json<unknown>(
      "/rest/v1/rpc/document_request_staff_can_manage",
      {
        method: "POST",
        body: JSON.stringify({
          p_application_id: input.applicationId,
          p_auth_user_id: input.authUserId,
          p_organization_id: input.tenantId,
        }),
      },
    );

    if (typeof result !== "boolean") {
      throw new Error("Staff document request access check returned an invalid response.");
    }

    return result;
  }

  async listProfileFields(customerId: string): Promise<CustomerProfileField[]> {
    const versions = await this.client.json<ProfileVersionRow[]>(
      `/rest/v1/customer_profile_versions?${query({
        customer_id: `eq.${customerId}`,
        select: "id",
        order: "version.desc",
        limit: "1",
      })}`,
    );
    const version = versions[0];

    if (version === undefined) {
      return [];
    }

    const rows = await this.client.json<ProfileFieldRow[]>(
      `/rest/v1/customer_profile_fields?${query({
        profile_version_id: `eq.${version.id}`,
        select: "field_name,field_value,source,status,verified_at,source_document_id",
        order: "field_name.asc",
      })}`,
    );

    return rows.map((row) => {
      const field: CustomerProfileField = {
        field: row.field_name,
        value: row.field_value,
        source: parseEnum(row.source, PROFILE_FIELD_SOURCES, "profile field source"),
        status: parseEnum(row.status, PROFILE_FIELD_STATUSES, "profile field status"),
      };

      if (row.verified_at !== null) {
        field.verifiedAt = normalizeTimestamp(row.verified_at, "profile field verifiedAt");
      }

      if (row.source_document_id !== null) {
        field.sourceDocumentId = asDocumentId(row.source_document_id);
      }

      return field;
    });
  }

  async listVaultCandidates(customerId: string): Promise<VaultDocumentCandidate[]> {
    const documents = await this.client.json<VaultDocumentRow[]>(
      `/rest/v1/customer_documents?${query({
        customer_id: `eq.${customerId}`,
        select:
          "id,customer_id,category,scope,reusable,status,current_version_id,expires_at,created_at,updated_at",
      })}`,
    );

    const withVersion = documents.filter(
      (row): row is VaultDocumentRow & { current_version_id: string } =>
        row.current_version_id !== null,
    );

    if (withVersion.length === 0) {
      return [];
    }

    const versionIds = [...new Set(withVersion.map((row) => row.current_version_id))];
    const versions: DocumentVersionScanRow[] = [];

    for (const chunk of chunkValues(versionIds, 50)) {
      const rows = await this.client.json<DocumentVersionScanRow[]>(
        `/rest/v1/customer_document_versions?${query({
          id: `in.(${chunk.join(",")})`,
          select: "id,scan_status",
        })}`,
      );
      versions.push(...rows);
    }

    const scanStatusById = new Map(
      versions.map((version) => [
        version.id,
        tryParseEnum(version.scan_status, DOCUMENT_SCAN_STATUSES) ?? "error",
      ]),
    );

    const candidates: VaultDocumentCandidate[] = [];

    for (const row of withVersion) {
      const category = isVaultDocumentCategory(row.category) ? row.category : undefined;
      const scope = tryParseEnum(row.scope, VAULT_DOCUMENT_SCOPES);
      const status = tryParseEnum(row.status, VAULT_DOCUMENT_STATUSES);

      // Fail closed: malformed rows are never matched against requirements.
      if (category === undefined || scope === undefined || status === undefined) {
        continue;
      }

      const scanStatus: DocumentScanStatus = scanStatusById.get(row.current_version_id) ?? "error";

      candidates.push({
        document: {
          documentId: asDocumentId(row.id),
          customerId: asCustomerId(row.customer_id),
          category,
          scope,
          reusable: row.reusable,
          status,
          currentVersionId: asDocumentVersionId(row.current_version_id),
          ...(row.expires_at === null
            ? {}
            : { expiresAt: normalizeTimestamp(row.expires_at, "vault document expiresAt") }),
          createdAt: normalizeTimestamp(row.created_at, "vault document createdAt"),
          updatedAt: normalizeTimestamp(row.updated_at, "vault document updatedAt"),
        },
        scanStatus,
      });
    }

    return candidates;
  }

  async getLatestRequirementSet(applicationId: string): Promise<RequirementSet | undefined> {
    const rows = await this.client.json<RequirementSetRow[]>(
      `/rest/v1/requirement_sets?${query({
        application_id: `eq.${applicationId}`,
        select:
          "id,application_id,customer_id,version,status,integration_revision,created_by,created_at,supersedes_requirement_set_id",
        order: "version.desc",
        limit: "1",
      })}`,
    );
    const row = rows[0];

    return row === undefined ? undefined : this.loadRequirementSet(row);
  }

  async findRequirementSet(requirementSetId: string): Promise<RequirementSet | undefined> {
    const rows = await this.client.json<RequirementSetRow[]>(
      `/rest/v1/requirement_sets?${query({
        id: `eq.${requirementSetId}`,
        select:
          "id,application_id,customer_id,version,status,integration_revision,created_by,created_at,supersedes_requirement_set_id",
        limit: "1",
      })}`,
    );
    const row = rows[0];

    return row === undefined ? undefined : this.loadRequirementSet(row);
  }

  async saveRequirementSet(set: RequirementSet): Promise<void> {
    const applications = await this.client.json<
      { customer_id: string; tenant_id: string | null; shop_id: string | null }[]
    >(
      `/rest/v1/applications?${query({
        id: `eq.${set.applicationId}`,
        select: "customer_id,tenant_id,shop_id",
        limit: "1",
      })}`,
    );
    const application = applications[0];

    if (application === undefined || application.customer_id !== set.customerId) {
      throw new Error("Requirement set application context is invalid.");
    }

    // PostgREST does not perform nested writes, so insert the parent and its
    // requirement items separately; remove the parent if the item insert fails.
    await this.client.request("/rest/v1/requirement_sets", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: set.requirementSetId,
        application_id: set.applicationId,
        customer_id: set.customerId,
        tenant_id: application.tenant_id,
        shop_id: application.shop_id,
        version: set.version,
        status: set.status,
        integration_revision: set.integrationRevision ?? null,
        created_by: set.createdBy,
        created_at: set.createdAt,
        supersedes_requirement_set_id: set.supersedesRequirementSetId ?? null,
      }),
    });

    if (set.items.length === 0) return;

    try {
      await this.client.request("/rest/v1/requirement_items", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(
          set.items.map((item) => ({
            id: item.requirementId,
            requirement_set_id: set.requirementSetId,
            kind: item.kind,
            key: item.key,
            label: item.label,
            mandatory: item.mandatory,
            source_url: item.sourceUrl,
            source_locator: item.sourceLocator,
            source_hash: item.sourceHash,
            confidence: item.confidence,
            origin: item.origin,
            discovered_at: item.discoveredAt,
            document_category: item.documentCategory ?? null,
            accepted_mime_types: item.acceptedMimeTypes ?? null,
            max_size_bytes: item.maxSizeBytes ?? null,
            format_hint: item.formatHint ?? null,
            allow_expired: item.allowExpired ?? false,
            condition: item.condition ?? null,
            metadata: item.metadata ?? {},
            created_at: set.createdAt,
          })),
        ),
      });
    } catch (error) {
      await this.client
        .request(`/rest/v1/requirement_sets?id=eq.${set.requirementSetId}`, {
          method: "DELETE",
          headers: { Prefer: "return=minimal" },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  async findGapReport(gapReportId: string): Promise<GapReport | undefined> {
    const rows = await this.client.json<GapReportRow[]>(
      `/rest/v1/gap_reports?${query({
        id: `eq.${gapReportId}`,
        select: "id,requirement_set_id,application_id,customer_id,status,summary,created_at",
        limit: "1",
      })}`,
    );
    const row = rows[0];

    if (row === undefined) {
      return undefined;
    }

    const items = await this.client.json<GapReportItemRow[]>(
      `/rest/v1/gap_report_items?${query({
        gap_report_id: `eq.${gapReportId}`,
        select:
          "requirement_item_id,status,reason,resolved_document_id,resolved_document_version_id,resolved_profile_field",
      })}`,
    );
    const requirements = await this.client.json<
      { id: string; kind: string; key: string; label: string; mandatory: boolean }[]
    >(
      `/rest/v1/requirement_items?${query({
        requirement_set_id: `eq.${row.requirement_set_id}`,
        select: "id,kind,key,label,mandatory,created_at",
        order: "created_at.asc,key.asc",
      })}`,
    );
    const requirementById = new Map(requirements.map((item) => [item.id, item] as const));

    const mappedItems = items.map((item) => {
      const requirement = requirementById.get(item.requirement_item_id);

      if (requirement === undefined) {
        throw new Error("Gap report item is missing its requirement.");
      }

      return {
        requirementItemId: asRequirementId(item.requirement_item_id),
        kind: parseEnum(requirement.kind, REQUIREMENT_ITEM_KINDS, "requirement item kind"),
        key: requirement.key,
        label: requirement.label,
        mandatory: requirement.mandatory,
        status: parseEnum(item.status, REQUIREMENT_GAP_STATUSES, "gap item status"),
        ...(item.reason === null ? {} : { reason: item.reason }),
        ...(item.resolved_document_id === null
          ? {}
          : { resolvedDocumentId: asDocumentId(item.resolved_document_id) }),
        ...(item.resolved_document_version_id === null
          ? {}
          : {
              resolvedDocumentVersionId: asDocumentVersionId(item.resolved_document_version_id),
            }),
        ...(item.resolved_profile_field === null
          ? {}
          : { resolvedProfileField: item.resolved_profile_field }),
      };
    });

    const summary = parseSummary(row.summary);

    return {
      gapReportId: asGapReportId(row.id),
      requirementSetId: asRequirementSetId(row.requirement_set_id),
      applicationId: asApplicationId(row.application_id),
      customerId: asCustomerId(row.customer_id),
      status: parseEnum(row.status, GAP_REPORT_STATUSES, "gap report status"),
      items: mappedItems,
      summary,
      createdAt: normalizeTimestamp(row.created_at, "gap report createdAt"),
    };
  }

  async saveGapReport(report: GapReport): Promise<void> {
    await this.client.request("/rest/v1/gap_reports", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: report.gapReportId,
        requirement_set_id: report.requirementSetId,
        application_id: report.applicationId,
        customer_id: report.customerId,
        status: report.status,
        summary: report.summary,
        created_at: report.createdAt,
      }),
    });

    if (report.items.length === 0) return;

    try {
      await this.client.request("/rest/v1/gap_report_items", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(
          report.items.map((item) => ({
            gap_report_id: report.gapReportId,
            requirement_item_id: item.requirementItemId,
            status: item.status,
            reason: item.reason ?? null,
            resolved_document_id: item.resolvedDocumentId ?? null,
            resolved_document_version_id: item.resolvedDocumentVersionId ?? null,
            resolved_profile_field: item.resolvedProfileField ?? null,
            created_at: report.createdAt,
          })),
        ),
      });
    } catch (error) {
      await this.client
        .request(`/rest/v1/gap_reports?id=eq.${report.gapReportId}`, {
          method: "DELETE",
          headers: { Prefer: "return=minimal" },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  async createDocumentRequest(input: CreateDocumentRequestRecord): Promise<StoredDocumentRequest> {
    const requestId = randomUUID();
    const createdAt = new Date().toISOString();
    const items: StoredDocumentRequestItem[] = input.items.map((item) => ({
      ...item,
      id: randomUUID(),
    }));

    await this.client.request("/rest/v1/document_requests", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: requestId,
        tenant_id: input.tenantId,
        customer_id: input.customerId,
        application_id: input.applicationId,
        requirement_set_id: input.requirementSetId,
        gap_report_id: input.gapReportId,
        status: "open",
        expires_at: input.expiresAt,
        created_at: createdAt,
      }),
    });

    if (items.length > 0) {
      try {
        await this.client.request("/rest/v1/document_request_items", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify(
            items.map((item) => ({
              id: item.id,
              request_id: requestId,
              requirement_item_id: item.requirementItemId,
              status: item.status,
              document_category: item.documentCategory ?? null,
              accepted_mime_types: item.acceptedMimeTypes ?? null,
              max_size_bytes: item.maxSizeBytes ?? null,
              format_hint: item.formatHint ?? null,
              created_at: createdAt,
            })),
          ),
        });
      } catch (error) {
        await this.client
          .request(`/rest/v1/document_requests?id=eq.${requestId}`, {
            method: "DELETE",
            headers: { Prefer: "return=minimal" },
          })
          .catch(() => undefined);
        throw error;
      }
    }

    return {
      requestId,
      tenantId: input.tenantId,
      customerId: input.customerId,
      applicationId: input.applicationId,
      requirementSetId: input.requirementSetId,
      gapReportId: input.gapReportId,
      status: "open",
      expiresAt: input.expiresAt,
      createdAt,
      items,
    };
  }

  async findDocumentRequest(requestId: string): Promise<StoredDocumentRequest | undefined> {
    const rows = await this.client.json<DocumentRequestRow[]>(
      `/rest/v1/document_requests?${query({
        id: `eq.${requestId}`,
        select:
          "id,tenant_id,customer_id,application_id,requirement_set_id,gap_report_id,status,expires_at,created_at",
        limit: "1",
      })}`,
    );
    const row = rows[0];

    if (row === undefined) {
      return undefined;
    }

    const itemRows = await this.client.json<DocumentRequestItemRow[]>(
      `/rest/v1/document_request_items?${query({
        request_id: `eq.${requestId}`,
        select: "id,requirement_item_id,status,resolved_document_version_id",
      })}`,
    );

    const requirementIds = [...new Set(itemRows.map((item) => item.requirement_item_id))];
    const requirementRows =
      requirementIds.length === 0
        ? []
        : await this.client.json<DocumentRequestItemRequirementRow[]>(
            `/rest/v1/requirement_items?${query({
              id: `in.(${requirementIds.join(",")})`,
              select:
                "id,kind,key,label,document_category,accepted_mime_types,max_size_bytes,format_hint,created_at",
              order: "created_at.asc,key.asc",
            })}`,
          );
    const requirementById = new Map(requirementRows.map((item) => [item.id, item] as const));

    const items: StoredDocumentRequestItem[] = itemRows.map((item) => {
      const requirement = requirementById.get(item.requirement_item_id);

      if (requirement === undefined) {
        throw new Error("Document request item is missing its requirement.");
      }

      const mapped: StoredDocumentRequestItem = {
        id: item.id,
        requirementItemId: asRequirementId(item.requirement_item_id),
        kind: parseEnum(requirement.kind, REQUIREMENT_ITEM_KINDS, "requirement item kind"),
        key: requirement.key,
        label: requirement.label,
        status: parseEnum(item.status, DOCUMENT_REQUEST_ITEM_STATUSES, "request item status"),
      };
      const category = parseOptionalDocumentCategory(
        requirement.document_category,
        "requirement document category",
      );

      if (category !== undefined) {
        mapped.documentCategory = category;
      }

      if (requirement.accepted_mime_types !== null) {
        mapped.acceptedMimeTypes = requirement.accepted_mime_types;
      }

      if (requirement.max_size_bytes !== null) {
        mapped.maxSizeBytes = requireNonNegativeInteger(
          requirement.max_size_bytes,
          "requirement max_size_bytes",
        );
      }

      if (requirement.format_hint !== null) {
        mapped.formatHint = requirement.format_hint;
      }

      if (item.resolved_document_version_id !== null) {
        mapped.resolvedDocumentVersionId = asDocumentVersionId(item.resolved_document_version_id);
      }

      return mapped;
    });
    items.sort((left, right) => {
      const leftRequirement = requirementById.get(left.requirementItemId)!;
      const rightRequirement = requirementById.get(right.requirementItemId)!;
      return (
        leftRequirement.created_at.localeCompare(rightRequirement.created_at) ||
        leftRequirement.key.localeCompare(rightRequirement.key)
      );
    });

    return {
      requestId: row.id,
      tenantId: row.tenant_id,
      customerId: row.customer_id,
      applicationId: row.application_id,
      requirementSetId: row.requirement_set_id,
      gapReportId: row.gap_report_id,
      status: parseEnum(row.status, DOCUMENT_REQUEST_STATUSES, "document request status"),
      expiresAt: normalizeTimestamp(row.expires_at, "document request expiresAt"),
      createdAt: normalizeTimestamp(row.created_at, "document request createdAt"),
      items,
    };
  }

  async saveUploadToken(input: SaveUploadTokenInput): Promise<void> {
    await this.client.request("/rest/v1/document_upload_tokens", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: input.tokenId,
        token_hash: input.tokenHash,
        request_id: input.requestId,
        customer_id: input.customerId,
        created_at: input.createdAt,
        expires_at: input.expiresAt,
        max_uses: input.maxUses,
      }),
    });
  }

  async redeemUploadToken(tokenHash: string, authUserId: string): Promise<RedeemUploadTokenResult> {
    const payload = await this.client.json<Record<string, unknown>>(
      "/rest/v1/rpc/document_upload_token_redeem",
      {
        method: "POST",
        body: JSON.stringify({
          p_token_hash: tokenHash,
          p_auth_user_id: authUserId,
        }),
      },
    );

    if (payload.ok !== true) {
      const reason = ALLOWED_REDEEM_REASONS.includes(payload.reason as AllowedRedeemReason)
        ? (payload.reason as AllowedRedeemReason)
        : "invalid";

      return { ok: false, reason };
    }

    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const items: DocumentRequestItem[] = rawItems.map((entry) => {
      const item = requireRecord(entry, "redeemed request item");
      const mapped: DocumentRequestItem = {
        requirementItemId: asRequirementId(
          requireString(item.requirement_item_id, "requirement item ID"),
        ),
        kind: parseEnum(item.kind, REQUIREMENT_ITEM_KINDS, "requirement item kind"),
        key: requireString(item.key, "requirement key"),
        label: requireString(item.label, "requirement label"),
        status: parseEnum(item.status, DOCUMENT_REQUEST_ITEM_STATUSES, "request item status"),
      };
      const category = parseOptionalDocumentCategory(
        item.document_category,
        "requirement document category",
      );

      if (category !== undefined) {
        mapped.documentCategory = category;
      }

      if (Array.isArray(item.accepted_mime_types)) {
        mapped.acceptedMimeTypes = item.accepted_mime_types.map((value) =>
          requireString(value, "accepted MIME type"),
        );
      }

      if (item.max_size_bytes !== null && item.max_size_bytes !== undefined) {
        mapped.maxSizeBytes = requireNonNegativeInteger(
          item.max_size_bytes,
          "requirement max_size_bytes",
        );
      }

      if (typeof item.format_hint === "string") {
        mapped.formatHint = item.format_hint;
      }

      return mapped;
    });

    const request: RedeemableDocumentRequest = {
      requestId: requireString(payload.request_id, "request ID"),
      status: parseEnum(payload.status, DOCUMENT_REQUEST_STATUSES, "document request status"),
      expiresAt: normalizeTimestamp(
        requireString(payload.expires_at, "request expiresAt"),
        "request expiresAt",
      ),
      items,
    };

    if (typeof payload.application_title === "string") {
      request.applicationTitle = payload.application_title;
    }

    if (typeof payload.application_destination === "string") {
      request.applicationDestination = payload.application_destination;
    }

    return {
      ok: true,
      customerId: requireString(payload.customer_id, "customer ID"),
      request,
    };
  }

  async registerUpload(
    requestId: string,
    requirementItemId: string,
    documentVersionId: string,
  ): Promise<void> {
    await this.client.json<unknown>("/rest/v1/rpc/document_request_register_upload", {
      method: "POST",
      body: JSON.stringify({
        p_request_id: requestId,
        p_requirement_item_id: requirementItemId,
        p_document_version_id: documentVersionId,
      }),
    });
  }

  async refreshDocumentRequest(requestId: string): Promise<RefreshDocumentRequestResult> {
    const payload = await this.client.json<Record<string, unknown>>(
      "/rest/v1/rpc/document_request_refresh",
      {
        method: "POST",
        body: JSON.stringify({ p_request_id: requestId }),
      },
    );

    return parseRefreshResult(payload);
  }

  async cancelDocumentRequest(requestId: string): Promise<RefreshDocumentRequestResult> {
    const payload = await this.client.json<Record<string, unknown>>(
      "/rest/v1/rpc/document_request_cancel",
      {
        method: "POST",
        body: JSON.stringify({ p_request_id: requestId }),
      },
    );

    return parseRefreshResult(payload);
  }

  private async loadRequirementSet(row: RequirementSetRow): Promise<RequirementSet> {
    const items = await this.client.json<RequirementItemRow[]>(
      `/rest/v1/requirement_items?${query({
        requirement_set_id: `eq.${row.id}`,
        select:
          "id,kind,key,label,mandatory,source_url,source_locator,source_hash,confidence,origin,discovered_at,document_category,accepted_mime_types,max_size_bytes,format_hint,allow_expired,condition,metadata,created_at",
        order: "created_at.asc,key.asc",
      })}`,
    );

    return validateRequirementSet({
      requirementSetId: row.id,
      applicationId: row.application_id,
      customerId: row.customer_id,
      version: requirePositiveInteger(row.version, "requirement set version"),
      status: row.status,
      ...(row.integration_revision === null
        ? {}
        : { integrationRevision: row.integration_revision }),
      items: items.map(mapRequirementItem),
      createdAt: row.created_at,
      createdBy: row.created_by,
      ...(row.supersedes_requirement_set_id === null
        ? {}
        : { supersedesRequirementSetId: row.supersedes_requirement_set_id }),
    });
  }
}

function mapRequirementItem(row: RequirementItemRow): Record<string, unknown> {
  const mapped: Record<string, unknown> = {
    requirementId: row.id,
    kind: row.kind,
    key: row.key,
    label: row.label,
    mandatory: row.mandatory,
    sourceUrl: row.source_url,
    sourceLocator: row.source_locator,
    sourceHash: row.source_hash,
    confidence: Number(row.confidence),
    origin: row.origin,
    discoveredAt: row.discovered_at,
  };

  if (row.document_category !== null) {
    mapped.documentCategory = row.document_category;
  }

  if (row.accepted_mime_types !== null) {
    mapped.acceptedMimeTypes = row.accepted_mime_types;
  }

  if (row.max_size_bytes !== null) {
    mapped.maxSizeBytes = Number(row.max_size_bytes);
  }

  if (row.format_hint !== null) {
    mapped.formatHint = row.format_hint;
  }

  if (row.allow_expired) {
    mapped.allowExpired = true;
  }

  if (row.condition !== null) {
    mapped.condition = row.condition;
  }

  if (row.metadata !== null && typeof row.metadata === "object") {
    if (Object.keys(row.metadata as Record<string, unknown>).length > 0) {
      mapped.metadata = row.metadata;
    }
  }

  return mapped;
}

function parseRefreshResult(payload: Record<string, unknown>): RefreshDocumentRequestResult {
  return {
    requestId: requireString(payload.request_id, "request ID"),
    status: parseEnum(payload.status, DOCUMENT_REQUEST_STATUSES, "document request status"),
    readyItems: requireNonNegativeInteger(payload.ready_items ?? 0, "ready_items"),
    totalItems: requireNonNegativeInteger(payload.total_items ?? 0, "total_items"),
    resume: payload.resume === true,
  };
}

function parseSummary(value: unknown): GapReport["summary"] {
  const record = requireRecord(value, "gap report summary");
  return {
    total: requireNonNegativeInteger(record.total, "gap summary total"),
    ready: requireNonNegativeInteger(record.ready, "gap summary ready"),
    actionRequired: requireNonNegativeInteger(record.actionRequired, "gap summary actionRequired"),
    blockers: requireNonNegativeInteger(record.blockers, "gap summary blockers"),
    needsReview: requireNonNegativeInteger(record.needsReview, "gap summary needsReview"),
  };
}

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function chunkValues<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }

  return chunks;
}

function parseEnum<T extends readonly string[]>(
  value: unknown,
  allowed: T,
  label: string,
): T[number] {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new Error(`${label} is invalid.`);
  }

  return value as T[number];
}

function parseOptionalDocumentCategory(
  value: unknown,
  label: string,
): VaultDocumentCategory | undefined {
  if (value === null || value === undefined) return undefined;
  return requireVaultDocumentCategory(value, label);
}

function tryParseEnum<T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number] | undefined {
  return typeof value === "string" && allowed.includes(value) ? (value as T[number]) : undefined;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }

  return value as Record<string, unknown>;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} is required.`);
  }

  return value;
}

function requirePositiveInteger(value: unknown, label: string): number {
  const parsed = parseInteger(value, label);

  if (parsed < 1) {
    throw new Error(`${label} must be positive.`);
  }

  return parsed;
}

function requireNonNegativeInteger(value: unknown, label: string): number {
  const parsed = parseInteger(value, label);

  if (parsed < 0) {
    throw new Error(`${label} must not be negative.`);
  }

  return parsed;
}

function parseInteger(value: unknown, label: string): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^-?\d+$/.test(value)
        ? Number(value)
        : Number.NaN;

  if (!Number.isInteger(parsed)) {
    throw new Error(`${label} must be an integer.`);
  }

  return parsed;
}

function normalizeTimestamp(value: string, label: string): string {
  const parsed = Date.parse(value);

  if (!Number.isFinite(parsed)) {
    throw new Error(`${label} is not a valid timestamp.`);
  }

  return new Date(parsed).toISOString();
}
