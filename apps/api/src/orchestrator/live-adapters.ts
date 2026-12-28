import { randomUUID } from "node:crypto";
import type { OpenRouterProvider } from "../ai/openrouter-provider.js";
import {
  AutoDiscoveryError,
  autoDiscoverAndRegisterIntegration,
} from "../discovery/auto-discovery.js";
import type { DiscoveryDnsLookup } from "../discovery/ssrf-guard.js";
import {
  AI_TARGET_FIELD_TYPES,
  type AiSourceValue,
  type AiTargetField,
  type AiTargetFieldType,
} from "@formpilot/shared/ai";
import { isVaultDocumentCategory } from "@formpilot/shared/document-vault";
import { isUuid } from "@formpilot/shared/ids";
import { validateIntegrationSpec, type IntegrationSpec } from "@formpilot/shared/integrations";
import { WORD_DOCX_MIME } from "@formpilot/shared/office";
import {
  buildGapReport,
  selectRequestableGaps,
  validateRequirementSet,
  type DocumentRequestItem,
} from "@formpilot/shared/requirements";
import type { DocumentRequestRepository } from "../document-requests/service.js";
import { SupabaseDocumentRequestRepository } from "../document-requests/supabase-repository.js";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import type { EmailWorkflowService } from "../notifications/email-workflows.js";
import { sendOrchestratorNotificationEmail } from "../notifications/transactional-email.js";
import type { JobSignalPublisher } from "../queue/job-signal.js";
import { OrchestratorStageError, type AutomationAdapters } from "./types.js";

export type LiveOrchestratorAdaptersOptions = {
  supabase: SupabaseServerConfig;
  documentRequestsRepository?: DocumentRequestRepository;
  signalPublisher?: JobSignalPublisher;
  emailWorkflows?: EmailWorkflowService;
  now?: () => Date;
  aiProvider?: OpenRouterProvider;
  siteDiscoveryFetchImpl?: typeof fetch;
  siteDiscoveryLookup?: DiscoveryDnsLookup;
};

type IntegrationRow = {
  id: string;
  canonical_domain: string;
  canonical_url: string;
  display_name: string;
  institution_name: string | null;
  program_name: string | null;
  status: string;
  tos_status: string;
  risk_tier: string;
  current_revision_id: string | null;
};

type IntegrationRevisionRow = {
  id: string;
  integration_id: string;
  version: number;
  status: string;
  spec_json: unknown;
  spec_hash: string;
};

type ApplicationRow = {
  id: string;
  customer_id: string;
  tenant_id: string | null;
  title: string;
  destination_name: string;
  status: string;
};

type ApplicationFieldRow = {
  field_key: string;
  field_value: string;
  source: string;
  verification_status: string;
};

type CustomerDocumentRow = {
  id: string;
  category: string;
  status: string;
  current_version_id: string | null;
};

type CustomerDocumentVersionRow = {
  id: string;
};

type SubmissionAttemptAuthorization = {
  allowed?: unknown;
  reason?: unknown;
  resume?: unknown;
  attempt_id?: unknown;
  status?: unknown;
};

type GateResult = {
  allowed?: unknown;
  reason?: unknown;
  revision_id?: unknown;
};

const REQUIREMENT_KEY_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const DEFAULT_DOCUMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", WORD_DOCX_MIME];
const DEFAULT_DOCUMENT_REQUEST_DAYS = 7;
const MAX_AI_DOCUMENTS = 10;

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function safeCode(value: unknown, fallback: string): string {
  if (typeof value === "string") {
    const normalized = value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 64);
    if (/^[a-z][a-z0-9_]{0,63}$/.test(normalized)) return normalized;
  }
  return fallback;
}

function stageError(code: string, message: string, retryable = false): OrchestratorStageError {
  return new OrchestratorStageError(safeCode(code, "stage_failed"), message, { retryable });
}

function slugKey(value: string, fallback: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return REQUIREMENT_KEY_PATTERN.test(normalized) ? normalized : fallback;
}

function inferFieldType(
  inputType: string | undefined,
  key: string,
  label: string,
): AiTargetFieldType {
  const combined = `${inputType ?? ""} ${key} ${label}`.toLowerCase();
  if (inputType !== undefined && (AI_TARGET_FIELD_TYPES as readonly string[]).includes(inputType)) {
    return inputType as AiTargetFieldType;
  }
  if (combined.includes("email")) return "email";
  if (combined.includes("phone") || combined.includes("mobile") || combined.includes("tel")) {
    return "phone";
  }
  if (
    combined.includes("date") ||
    combined.includes("birth") ||
    combined.includes("dob") ||
    combined.includes("deadline")
  ) {
    return "date";
  }
  if (combined.includes("address") || combined.includes("street") || combined.includes("city")) {
    return "address";
  }
  if (combined.includes("name")) return "name";
  if (
    combined.includes("gender") ||
    combined.includes("nationality") ||
    combined.includes("country")
  ) {
    return "select";
  }
  if (combined.includes("checkbox") || combined.includes("agree")) return "checkbox";
  if (combined.includes("number") || combined.includes("age") || combined.includes("amount")) {
    return "number";
  }
  return "text";
}

function normalizeHostname(value: string): string[] {
  const host = value.toLowerCase().replace(/\.$/, "");
  if (host.length === 0) return [];
  return host.startsWith("www.") ? [host, host.slice(4)] : [host, `www.${host}`];
}

export function createLiveOrchestratorAdapters(
  options: LiveOrchestratorAdaptersOptions,
): AutomationAdapters {
  const now = options.now ?? (() => new Date());
  const client = new SupabaseRestClient(options.supabase);
  const documentRequests =
    options.documentRequestsRepository ?? new SupabaseDocumentRequestRepository(options.supabase);

  const loadApplication = async (applicationId: string): Promise<ApplicationRow> => {
    const rows = await client.json<ApplicationRow[]>(
      `/rest/v1/applications?${query({
        id: `eq.${applicationId}`,
        select: "id,customer_id,tenant_id,title,destination_name,status",
        limit: "1",
      })}`,
    );
    const row = rows[0];
    if (row === undefined) {
      throw stageError("application_not_found", "Application was not found.");
    }
    return row;
  };

  const loadIntegration = async (integrationId: string): Promise<IntegrationRow> => {
    const rows = await client.json<IntegrationRow[]>(
      `/rest/v1/site_integrations?${query({
        id: `eq.${integrationId}`,
        select:
          "id,canonical_domain,canonical_url,display_name,institution_name,program_name,status,tos_status,risk_tier,current_revision_id",
        limit: "1",
      })}`,
    );
    const row = rows[0];
    if (row === undefined) {
      throw stageError("integration_not_found", "Approved site integration was not found.", false);
    }
    return row;
  };

  const loadRevision = async (
    integrationId: string,
    revisionId: string,
  ): Promise<IntegrationRevisionRow> => {
    const rows = await client.json<IntegrationRevisionRow[]>(
      `/rest/v1/site_integration_revisions?${query({
        id: `eq.${revisionId}`,
        integration_id: `eq.${integrationId}`,
        select: "id,integration_id,version,status,spec_json,spec_hash",
        limit: "1",
      })}`,
    );
    const row = rows[0];
    if (row === undefined || row.status !== "approved") {
      throw stageError(
        "integration_revision_not_approved",
        "Site integration revision is not approved.",
        false,
      );
    }
    if (!SHA256_HEX_PATTERN.test(row.spec_hash)) {
      throw stageError(
        "integration_spec_invalid",
        "Site integration revision hash is invalid.",
        false,
      );
    }
    return row;
  };

  const authorizeIntegration = async (
    integrationId: string,
    tenantId: string,
    revisionId: string | null,
  ): Promise<{ revisionId: string; runtimeRevisionId: string | null }> => {
    const gate = await client.json<GateResult>(
      "/rest/v1/rpc/site_integration_authorize_execution",
      {
        method: "POST",
        body: JSON.stringify({
          p_integration_id: integrationId,
          p_organization_id: tenantId,
          p_revision_id: revisionId,
        }),
      },
    );

    if (gate.allowed !== true) {
      const reason = safeCode(gate.reason, "not_authorized");
      throw stageError(
        `integration_${reason}`,
        `Site integration is not authorized (${reason}).`,
        false,
      );
    }

    const resolvedRevisionId =
      typeof gate.revision_id === "string" && isUuid(gate.revision_id)
        ? gate.revision_id
        : revisionId;

    if (resolvedRevisionId === null) {
      throw stageError(
        "integration_revision_missing",
        "Approved integration revision is missing.",
        false,
      );
    }

    return { revisionId: resolvedRevisionId, runtimeRevisionId: resolvedRevisionId };
  };

  const parseSpec = (revision: IntegrationRevisionRow): IntegrationSpec => {
    try {
      return validateIntegrationSpec(revision.spec_json);
    } catch {
      throw stageError(
        "integration_spec_invalid",
        "Approved site integration spec is invalid.",
        false,
      );
    }
  };

  const buildRequirementItems = (
    spec: IntegrationSpec,
    revision: IntegrationRevisionRow,
  ): unknown[] => {
    const discoveredAt = now().toISOString();
    const sourceUrl = spec.canonicalUrl;
    const sourceLocator = `integration:${revision.integration_id}:revision:${revision.id}`;
    const sourceHash = revision.spec_hash;
    const items: unknown[] = [];
    const keys = new Set<string>();

    const addItem = (item: Record<string, unknown>): void => {
      const key = String(item.key);
      if (keys.has(key)) {
        throw stageError(
          "integration_spec_duplicate_requirement",
          "Integration requirement keys must be unique.",
          false,
        );
      }
      keys.add(key);
      items.push({
        ...item,
        requirementId: randomUUID(),
        sourceUrl,
        sourceLocator,
        sourceHash,
        confidence: 1,
        origin: "explicit",
        discoveredAt,
      });
    };

    for (const entry of spec.fieldMap) {
      if (!REQUIREMENT_KEY_PATTERN.test(entry.semanticKey)) {
        throw stageError("integration_spec_invalid", "Integration field key is invalid.", false);
      }
      addItem({
        kind: "field",
        key: entry.semanticKey,
        label: entry.label,
        mandatory: entry.required,
        ...(entry.inputType === undefined ? {} : { metadata: { inputType: entry.inputType } }),
      });
    }

    const fieldKeys = new Set(spec.fieldMap.map((entry) => entry.semanticKey));

    for (const ref of spec.requirementRefs) {
      const parts = ref.split("|");
      const kind = parts[0]?.trim().toLowerCase();

      // Simple refs often mirror fieldMap semantic keys; avoid creating a
      // duplicate document requirement for an already-declared field.
      if (kind !== "field" && fieldKeys.has(ref.trim())) {
        continue;
      }

      if (kind === "document" && parts.length >= 4) {
        const category = parts[1]?.trim().toLowerCase() ?? "other";
        const key = slugKey(parts[2] ?? "", "document");
        const label = parts[3]?.trim() || ref;
        if (!isVaultDocumentCategory(category)) {
          throw stageError(
            "integration_spec_invalid",
            "Document requirement category is invalid.",
            false,
          );
        }
        addItem({
          kind: "document",
          key,
          label: label.slice(0, 300),
          mandatory: true,
          documentCategory: category,
          acceptedMimeTypes: DEFAULT_DOCUMENT_MIME_TYPES,
          maxSizeBytes: 52_428_800,
        });
        continue;
      }

      if (kind === "field" && parts.length >= 3) {
        addItem({
          kind: "field",
          key: slugKey(parts[1] ?? "", "field"),
          label: (parts[2] ?? ref).trim().slice(0, 300),
          mandatory: true,
        });
        continue;
      }

      if (kind === "constraint" && parts.length >= 3) {
        addItem({
          kind: "constraint",
          key: slugKey(parts[1] ?? "", "constraint"),
          label: (parts[2] ?? ref).trim().slice(0, 300),
          mandatory: true,
        });
        continue;
      }

      if (kind === "blocker" && parts.length >= 3) {
        addItem({
          kind: "blocker",
          key: slugKey(parts[1] ?? "", "blocker"),
          label: (parts[2] ?? ref).trim().slice(0, 300),
          mandatory: true,
        });
        continue;
      }

      // Backward-compatible fallback for simple refs: treat as a required
      // "other" document whose label is the reference text.
      addItem({
        kind: "document",
        key: slugKey(ref, `document_${items.length}`),
        label: ref.slice(0, 300),
        mandatory: true,
        documentCategory: "other",
        acceptedMimeTypes: DEFAULT_DOCUMENT_MIME_TYPES,
        maxSizeBytes: 52_428_800,
      });
    }

    if (items.length === 0) {
      throw stageError("integration_spec_invalid", "Integration spec has no requirements.", false);
    }

    return items;
  };

  const delayDays = (days: number): string =>
    new Date(now().getTime() + days * 86_400_000).toISOString();

  const adapters: AutomationAdapters = {
    customerResolver: {
      async resolveByName(input) {
        if (!isUuid(input.tenantId) || input.name.trim().length === 0) return [];
        const grants = await client.json<{ customer_id: string }[]>(
          `/rest/v1/shop_access_grants?${query({
            tenant_id: `eq.${input.tenantId}`,
            status: "eq.active",
            select: "customer_id",
            limit: "200",
          })}`,
        );
        const customerIds = [...new Set(grants.map((row) => row.customer_id).filter(isUuid))];
        if (customerIds.length === 0) return [];

        const fields = await client.json<
          { customer_id: string; field_name: string; field_value: string }[]
        >(
          `/rest/v1/customer_profile_fields?${query({
            customer_id: `in.(${customerIds.join(",")})`,
            field_name: "in.(full_name,legal_name,display_name,name)",
            status: "neq.rejected",
            select: "customer_id,field_name,field_value",
            limit: "1000",
          })}`,
        );
        const target = input.name.trim().toLowerCase();
        const matches = new Map<string, string>();
        for (const field of fields) {
          if (field.field_value.trim().toLowerCase() !== target) continue;
          if (!matches.has(field.customer_id)) {
            matches.set(field.customer_id, field.field_value.trim());
          }
        }
        return [...matches.entries()]
          .slice(0, 10)
          .map(([customerId, displayName]) => ({ customerId, displayName }));
      },
    },

    async authorizeCustomer(input) {
      if (
        !isUuid(input.tenantId) ||
        !isUuid(input.customerId) ||
        !isUuid(input.staffUserId) ||
        (input.role !== "owner" && input.role !== "admin" && input.role !== "operator")
      ) {
        return false;
      }
      try {
        const result = await client.json<unknown>(
          "/rest/v1/rpc/automation_staff_can_manage_customer",
          {
            method: "POST",
            body: JSON.stringify({
              p_organization_id: input.tenantId,
              p_auth_user_id: input.staffUserId,
              p_customer_id: input.customerId,
            }),
          },
        );
        return result === true;
      } catch {
        return false;
      }
    },

    discovery: {
      async discover(input) {
        const plan = input.plan;
        let integrationId: string | undefined;
        let revisionId: string | null = null;

        if (typeof plan.integrationId === "string" && isUuid(plan.integrationId)) {
          integrationId = plan.integrationId;
          revisionId =
            typeof plan.integrationRevisionId === "string" && isUuid(plan.integrationRevisionId)
              ? plan.integrationRevisionId
              : null;
        } else if (typeof plan.siteUrl === "string" && plan.siteUrl.trim().length > 0) {
          let parsed: URL;
          try {
            parsed = new URL(plan.siteUrl.trim());
          } catch {
            throw stageError("site_url_invalid", "Site URL is invalid.");
          }
          if (
            parsed.protocol !== "https:" ||
            parsed.username.length > 0 ||
            parsed.password.length > 0
          ) {
            throw stageError("site_url_invalid", "Site URL must be a public HTTPS URL.");
          }

          const hosts = normalizeHostname(parsed.hostname);
          const rows = await client.json<IntegrationRow[]>(
            `/rest/v1/site_integrations?${query({
              canonical_domain: `in.(${hosts.join(",")})`,
              status: "eq.approved",
              tos_status: "eq.approved",
              select:
                "id,canonical_domain,canonical_url,display_name,institution_name,program_name,status,tos_status,risk_tier,current_revision_id",
              limit: "20",
            })}`,
          );
          if (rows.length === 0) {
            if (options.aiProvider !== undefined) {
              try {
                const auto = await autoDiscoverAndRegisterIntegration({
                  supabase: options.supabase,
                  aiProvider: options.aiProvider,
                  tenantId: input.tenantId,
                  siteUrl: plan.siteUrl.trim(),
                  ...(plan.institutionName === undefined
                    ? {}
                    : { institutionHint: plan.institutionName }),
                  ...(plan.programName === undefined ? {} : { programHint: plan.programName }),
                  ...(options.siteDiscoveryFetchImpl === undefined
                    ? {}
                    : { fetchImpl: options.siteDiscoveryFetchImpl }),
                  ...(options.siteDiscoveryLookup === undefined
                    ? {}
                    : { lookup: options.siteDiscoveryLookup }),
                  ...(options.now === undefined ? {} : { now: options.now }),
                });
                return {
                  integrationId: auto.integrationId,
                  integrationRevisionId: auto.integrationRevisionId,
                };
              } catch (error) {
                if (error instanceof AutoDiscoveryError) {
                  throw stageError(error.code, error.message, error.retryable);
                }
                throw error;
              }
            }
            throw stageError(
              "integration_not_approved",
              "No approved site integration matches this URL; ToS/registry review is required.",
            );
          }

          let candidates = rows;
          if (rows.length > 1) {
            const hint = `${plan.institutionName ?? ""} ${plan.programName ?? ""}`
              .trim()
              .toLowerCase();
            if (hint.length > 0) {
              const filtered = rows.filter((row) =>
                `${row.display_name} ${row.institution_name ?? ""} ${row.program_name ?? ""}`
                  .toLowerCase()
                  .includes(hint),
              );
              if (filtered.length === 1) candidates = filtered;
            }
          }
          if (candidates.length !== 1) {
            throw stageError(
              "integration_ambiguous",
              "Multiple approved integrations match; select the exact integration.",
            );
          }
          integrationId = candidates[0]!.id;
          revisionId = candidates[0]!.current_revision_id;
        } else {
          throw stageError(
            "site_url_required",
            "A site URL or approved integration is required for discovery.",
          );
        }

        const integration = await loadIntegration(integrationId);
        if (integration.status !== "approved" || integration.tos_status !== "approved") {
          throw stageError("integration_not_approved", "Site integration is not approved.", false);
        }
        const targetRevisionId = revisionId ?? integration.current_revision_id;
        if (targetRevisionId === null) {
          throw stageError(
            "integration_revision_missing",
            "Site integration has no current revision.",
            false,
          );
        }
        await loadRevision(integration.id, targetRevisionId);
        const authorized = await authorizeIntegration(
          integration.id,
          input.tenantId,
          targetRevisionId,
        );
        let allowlisted: boolean;
        try {
          allowlisted = await client.json<boolean>("/rest/v1/rpc/website_registry_record_usage", {
            method: "POST",
            body: JSON.stringify({
              p_hostname: integration.canonical_domain,
              p_purpose: "site_discovery",
              p_tenant_id: input.tenantId,
              p_job_id: null,
            }),
          });
        } catch {
          throw stageError(
            "website_allowlist_unavailable",
            "Global website allowlist check is unavailable.",
            true,
          );
        }
        if (allowlisted !== true) {
          throw stageError(
            "website_not_allowlisted",
            "Website domain is not approved in the Global Website Registry.",
            false,
          );
        }
        return {
          integrationId: integration.id,
          integrationRevisionId: authorized.revisionId,
        };
      },
    },

    requirements: {
      async createRequirementSet(input) {
        const application = await loadApplication(input.applicationId);
        if (
          application.customer_id !== input.customerId ||
          application.tenant_id !== input.tenantId
        ) {
          throw stageError(
            "application_unauthorized",
            "Application does not match the job context.",
          );
        }
        const revision = await loadRevision(input.integrationId, input.integrationRevisionId);
        const spec = parseSpec(revision);
        const existing = await documentRequests.getLatestRequirementSet(input.applicationId);
        const version = (existing?.version ?? 0) + 1;
        const requirementSet = validateRequirementSet({
          requirementSetId: randomUUID(),
          applicationId: input.applicationId,
          customerId: input.customerId,
          version,
          status: "validated",
          integrationRevision: input.integrationRevisionId,
          items: buildRequirementItems(spec, revision),
          createdAt: now().toISOString(),
          createdBy: "system:orchestrator",
        });
        await documentRequests.saveRequirementSet(requirementSet);
        return { requirementSetId: requirementSet.requirementSetId };
      },
    },

    gap: {
      async analyze(input) {
        const requirementSet = await documentRequests.findRequirementSet(input.requirementSetId);
        if (
          requirementSet === undefined ||
          requirementSet.applicationId !== input.applicationId ||
          requirementSet.customerId !== input.customerId
        ) {
          throw stageError("requirement_set_missing", "Requirement set was not found.");
        }
        const [profileFields, documents] = await Promise.all([
          documentRequests.listProfileFields(input.customerId),
          documentRequests.listVaultCandidates(input.customerId),
        ]);
        const report = buildGapReport(
          {
            requirementSet,
            profileFields,
            documents,
            now: now(),
          },
          { now: now() },
        );
        await documentRequests.saveGapReport(report);
        const requestable = selectRequestableGaps(report);
        return {
          gapReportId: report.gapReportId,
          hasMissingItems: requestable.length > 0,
        };
      },
    },

    documentRequests: {
      async createRequest(input) {
        const report = await documentRequests.findGapReport(input.gapReportId);
        if (
          report === undefined ||
          report.applicationId !== input.applicationId ||
          report.customerId !== input.customerId ||
          report.requirementSetId !== input.requirementSetId
        ) {
          throw stageError("gap_report_missing", "Gap report was not found.");
        }
        const requirementSet = await documentRequests.findRequirementSet(input.requirementSetId);
        if (requirementSet === undefined) {
          throw stageError("requirement_set_missing", "Requirement set was not found.");
        }
        const requestable = selectRequestableGaps(report);
        if (requestable.length === 0) {
          throw stageError("no_requestable_gaps", "Gap report has no customer-actionable items.");
        }
        const requirementById = new Map(
          requirementSet.items.map((item) => [item.requirementId, item] as const),
        );
        const items: DocumentRequestItem[] = requestable.map((gap) => {
          const requirement = requirementById.get(gap.requirementItemId);
          if (requirement === undefined) {
            throw stageError("requirement_item_missing", "Gap item is missing its requirement.");
          }
          return {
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
          };
        });
        const request = await documentRequests.createDocumentRequest({
          tenantId: input.tenantId,
          customerId: input.customerId,
          applicationId: input.applicationId,
          requirementSetId: input.requirementSetId,
          gapReportId: input.gapReportId,
          expiresAt: delayDays(DEFAULT_DOCUMENT_REQUEST_DAYS),
          items,
        });
        return { requestId: request.requestId };
      },
    },

    aiFill: {
      async prepare(input) {
        const requirementSet = await documentRequests.findRequirementSet(input.requirementSetId);
        if (
          requirementSet === undefined ||
          requirementSet.applicationId !== input.applicationId ||
          requirementSet.customerId !== input.customerId
        ) {
          throw stageError("requirement_set_missing", "Requirement set was not found.");
        }

        let spec: IntegrationSpec | undefined;
        if (
          requirementSet.integrationRevision !== undefined &&
          isUuid(requirementSet.integrationRevision)
        ) {
          const applicationRows = await client.json<ApplicationRow[]>(
            `/rest/v1/applications?${query({
              id: `eq.${input.applicationId}`,
              select: "id,customer_id,tenant_id,title,destination_name,status",
              limit: "1",
            })}`,
          );
          const application = applicationRows[0];
          if (application === undefined) {
            throw stageError("application_not_found", "Application was not found.");
          }
          const jobRows = await client.json<{ integration_id: string | null }[]>(
            `/rest/v1/automation_jobs?${query({
              id: `eq.${input.jobId}`,
              select: "integration_id",
              limit: "1",
            })}`,
          );
          const integrationId = jobRows[0]?.integration_id;
          if (typeof integrationId === "string" && isUuid(integrationId)) {
            try {
              spec = parseSpec(
                await loadRevision(integrationId, requirementSet.integrationRevision),
              );
            } catch {
              spec = undefined;
            }
          }
        }

        const specFieldByKey = new Map(
          (spec?.fieldMap ?? []).map((entry) => [entry.semanticKey, entry]),
        );
        const fieldRequirements = requirementSet.items.filter((item) => item.kind === "field");
        const targetFields: AiTargetField[] = fieldRequirements.map((item) => {
          const mapEntry = specFieldByKey.get(item.key);
          const metadataInput =
            item.metadata !== undefined && typeof item.metadata.inputType === "string"
              ? item.metadata.inputType
              : mapEntry?.inputType;
          return {
            fieldKey: item.key,
            label: item.label,
            type: inferFieldType(metadataInput, item.key, item.label),
            required: item.mandatory,
          };
        });

        if (targetFields.length === 0) {
          return { fields: [], needsInput: [] };
        }

        const profileFields = await documentRequests.listProfileFields(input.customerId);
        const sourceValues: AiSourceValue[] = [];
        for (const field of profileFields) {
          if (field.status === "rejected" || field.status === "superseded") continue;
          const key = `profile_${slugKey(field.field, "field")}`;
          sourceValues.push({
            sourceKey: key,
            value: field.value,
            sourceKind: "profile_field",
            sourceField: field.field,
            confidence: field.status === "verified" ? 0.99 : 0.85,
          });
        }

        const documentCategories = [
          ...new Set([
            ...requirementSet.items
              .filter((item) => item.kind === "document" && item.documentCategory !== undefined)
              .map((item) => item.documentCategory!),
            // A clean vault CV is also an AI source for missing profile fields.
            "cv",
          ]),
        ];
        let documentVersionIds: string[] = [];
        if (documentCategories.length > 0) {
          const documentRows = await client.json<CustomerDocumentRow[]>(
            `/rest/v1/customer_documents?${query({
              customer_id: `eq.${input.customerId}`,
              status: "eq.active",
              category: `in.(${documentCategories.join(",")})`,
              select: "id,category,status,current_version_id",
              limit: "50",
            })}`,
          );
          const currentVersionIds = [
            ...new Set(
              documentRows
                .map((row) => row.current_version_id)
                .filter((value): value is string => typeof value === "string" && isUuid(value)),
            ),
          ].slice(0, MAX_AI_DOCUMENTS);
          if (currentVersionIds.length > 0) {
            const versionRows = await client.json<CustomerDocumentVersionRow[]>(
              `/rest/v1/customer_document_versions?${query({
                id: `in.(${currentVersionIds.join(",")})`,
                customer_id: `eq.${input.customerId}`,
                scan_status: "eq.clean",
                clean_storage_bucket: "not.is.null",
                clean_storage_path: "not.is.null",
                select: "id",
                limit: String(MAX_AI_DOCUMENTS),
              })}`,
            );
            documentVersionIds = versionRows.map((row) => row.id).filter(isUuid);
          }
        }

        // Long-running OCR/extraction/classification/mapping runs in the
        // dedicated background AI worker. The API only enqueues durable job
        // state in PostgreSQL and publishes an optional wake-up signal.
        const idempotencyKey = `ai-fill:${input.jobId}:${input.requirementSetId}:${input.attempt ?? 1}`;
        let enqueued: unknown;
        try {
          enqueued = await client.json<unknown>("/rest/v1/rpc/ai_worker_job_enqueue", {
            method: "POST",
            body: JSON.stringify({
              p_tenant_id: input.tenantId,
              p_customer_id: input.customerId,
              p_application_id: input.applicationId,
              p_automation_job_id: input.jobId,
              p_job_type: "ai_extract",
              p_idempotency_key: idempotencyKey,
              p_input_refs: {
                documentVersionIds,
                requirementSetId: input.requirementSetId,
                targetFields: targetFields.map((field) => ({
                  fieldKey: field.fieldKey,
                  label: field.label,
                  type: field.type,
                  required: field.required,
                })),
                profileSourceValues: sourceValues.map((source) => ({
                  sourceKey: source.sourceKey,
                  value: source.value,
                  sourceKind: source.sourceKind,
                  ...(source.sourceField === undefined ? {} : { sourceField: source.sourceField }),
                  ...(source.confidence === undefined ? {} : { confidence: source.confidence }),
                })),
              },
              p_max_attempts: 3,
            }),
          });
        } catch {
          throw stageError("ai_queue_unavailable", "Background AI queue is unavailable.", true);
        }

        const aiJobId =
          typeof enqueued === "object" &&
          enqueued !== null &&
          !Array.isArray(enqueued) &&
          typeof (enqueued as Record<string, unknown>).id === "string" &&
          isUuid((enqueued as Record<string, unknown>).id as string)
            ? ((enqueued as Record<string, unknown>).id as string)
            : undefined;
        if (aiJobId === undefined) {
          throw stageError(
            "ai_queue_invalid",
            "Background AI queue returned an invalid response.",
            true,
          );
        }

        if (options.signalPublisher !== undefined) {
          try {
            await options.signalPublisher.publish({
              kind: "ai_job_enqueued",
              jobId: aiJobId,
              tenantId: input.tenantId,
              jobType: "ai_extract",
              enqueuedAt: now().toISOString(),
            });
          } catch {
            // PostgreSQL polling remains authoritative if the wake-up signal fails.
          }
        }

        return { fields: [], needsInput: [], pending: { jobId: aiJobId } };
      },
    },

    snapshot: {
      async createSnapshot(input) {
        const application = await loadApplication(input.applicationId);
        if (
          application.customer_id !== input.customerId ||
          application.tenant_id !== input.tenantId
        ) {
          throw stageError(
            "application_unauthorized",
            "Application does not match the job context.",
          );
        }
        const requirementSet = await documentRequests.findRequirementSet(input.requirementSetId);
        if (
          requirementSet === undefined ||
          requirementSet.applicationId !== input.applicationId ||
          requirementSet.customerId !== input.customerId
        ) {
          throw stageError("requirement_set_missing", "Requirement set was not found.");
        }
        const revision = await loadRevision(input.integrationId, input.integrationRevisionId);
        try {
          validateIntegrationSpec(revision.spec_json);
        } catch {
          throw stageError(
            "integration_spec_invalid",
            "Approved integration spec is invalid.",
            false,
          );
        }

        const fieldRows = await client.json<ApplicationFieldRow[]>(
          `/rest/v1/application_fields?${query({
            application_id: `eq.${input.applicationId}`,
            customer_id: `eq.${input.customerId}`,
            select: "field_key,field_value,source,verification_status",
            order: "field_key.asc",
          })}`,
        );
        const fieldMap = new Map(fieldRows.map((row) => [row.field_key, row] as const));
        const missingRequired = requirementSet.items
          .filter((item) => item.kind === "field" && item.mandatory)
          .filter((item) => {
            const row = fieldMap.get(item.key.replace(/[.-]/g, "_"));
            return row === undefined || row.field_value.trim().length === 0;
          })
          .map((item) => item.key);
        if (missingRequired.length > 0) {
          throw stageError(
            "application_fields_incomplete",
            "Required application fields are missing from the prepared snapshot.",
          );
        }

        const existingSnapshots = await client.json<{ snapshot_number: number }[]>(
          `/rest/v1/application_snapshots?${query({
            application_id: `eq.${input.applicationId}`,
            select: "snapshot_number",
            order: "snapshot_number.desc",
            limit: "1",
          })}`,
        );
        const snapshotNumber = (existingSnapshots[0]?.snapshot_number ?? 0) + 1;
        const snapshotId = randomUUID();
        const createdAt = now().toISOString();
        const fieldEntries: unknown[] = fieldRows.map((row) => ({
          kind: "field",
          fieldKey: row.field_key,
          value: row.field_value,
          source: row.source,
          verificationStatus: row.verification_status,
        }));

        const documentRequirementKeys: Map<string, string> = new Map(
          requirementSet.items
            .filter((item) => item.kind === "document")
            .map((item) => [String(item.requirementId), item.key] as const),
        );
        const seenDocumentVersions = new Set<string>();
        const addDocumentEntry = (
          requirementItemId: string | undefined,
          documentVersionId: unknown,
        ): void => {
          if (typeof documentVersionId !== "string" || !isUuid(documentVersionId)) return;
          if (seenDocumentVersions.has(documentVersionId)) return;
          seenDocumentVersions.add(documentVersionId);
          fieldEntries.push({
            kind: "document",
            requirementKey:
              (requirementItemId === undefined
                ? undefined
                : documentRequirementKeys.get(requirementItemId)) ?? "document",
            documentVersionId,
          });
        };

        let gapReports: Array<{ id: string }>;
        try {
          gapReports = await client.json(
            `/rest/v1/gap_reports?${query({
              requirement_set_id: `eq.${input.requirementSetId}`,
              application_id: `eq.${input.applicationId}`,
              customer_id: `eq.${input.customerId}`,
              select: "id",
              order: "created_at.desc",
              limit: "1",
            })}`,
          );
        } catch {
          throw stageError("gap_report_unavailable", "Latest gap report is unavailable.", true);
        }

        if (gapReports[0] !== undefined) {
          let gapItems: Array<{
            requirement_item_id: string;
            resolved_document_version_id: string;
          }>;
          try {
            gapItems = await client.json(
              `/rest/v1/gap_report_items?${query({
                gap_report_id: `eq.${gapReports[0].id}`,
                resolved_document_version_id: "not.is.null",
                select: "requirement_item_id,resolved_document_version_id",
                limit: "100",
              })}`,
            );
          } catch {
            throw stageError("gap_report_unavailable", "Gap report items are unavailable.", true);
          }

          for (const item of gapItems) {
            addDocumentEntry(item.requirement_item_id, item.resolved_document_version_id);
          }
        }

        // Documents uploaded to satisfy a document request are not reflected in
        // the original gap report; include ready request items that resolved to
        // an accepted clean document version.
        const documentRequirementIds = [...documentRequirementKeys.keys()];
        if (documentRequirementIds.length > 0) {
          let resolvedRequestItems: Array<{
            requirement_item_id: string;
            resolved_document_version_id: string | null;
          }>;
          try {
            resolvedRequestItems = await client.json(
              `/rest/v1/document_request_items?${query({
                requirement_item_id: `in.(${documentRequirementIds.join(",")})`,
                status: "eq.ready",
                resolved_document_version_id: "not.is.null",
                select: "requirement_item_id,resolved_document_version_id",
                limit: "100",
              })}`,
            );
          } catch {
            throw stageError(
              "document_request_unavailable",
              "Resolved document request items are unavailable.",
              true,
            );
          }

          for (const item of resolvedRequestItems) {
            addDocumentEntry(item.requirement_item_id, item.resolved_document_version_id);
          }
        }

        const fields = fieldEntries;

        await client.request("/rest/v1/application_snapshots", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            id: snapshotId,
            application_id: input.applicationId,
            customer_id: input.customerId,
            tenant_id: input.tenantId,
            snapshot_number: snapshotNumber,
            title: application.title,
            destination_name: application.destination_name,
            fields,
            created_at: createdAt,
          }),
        });

        let snapshotHash: string;
        try {
          const hash = await client.json<unknown>(
            "/rest/v1/rpc/application_snapshot_canonical_hash",
            {
              method: "POST",
              body: JSON.stringify({ p_snapshot_id: snapshotId }),
            },
          );
          if (typeof hash !== "string" || !SHA256_HEX_PATTERN.test(hash)) {
            throw new Error("invalid hash");
          }
          snapshotHash = hash;
        } catch {
          throw stageError(
            "snapshot_hash_unavailable",
            "Snapshot canonical hash could not be computed.",
            true,
          );
        }

        if (
          application.status !== "awaiting_customer_approval" &&
          application.status !== "approved"
        ) {
          await client.request(`/rest/v1/applications?id=eq.${input.applicationId}`, {
            method: "PATCH",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              status: "awaiting_customer_approval",
              updated_at: createdAt,
            }),
          });
          await client.request("/rest/v1/application_status_history", {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              application_id: input.applicationId,
              customer_id: input.customerId,
              from_status: application.status,
              to_status: "awaiting_customer_approval",
              note: "Immutable snapshot created for exact-snapshot approval",
              actor_type: "system",
              created_at: createdAt,
            }),
          });
        }

        return {
          snapshotId,
          snapshotHash,
          // Live external submission defaults to exact-snapshot approval.
          requiresApproval: true,
        };
      },
    },

    submission: {
      async enqueueSubmission(input) {
        const jobRows = await client.json<
          {
            integration_revision_id: string | null;
            snapshot_id: string | null;
            snapshot_hash: string | null;
            approval_granted_by_member_id: string | null;
          }[]
        >(
          `/rest/v1/automation_jobs?${query({
            id: `eq.${input.jobId}`,
            tenant_id: `eq.${input.tenantId}`,
            customer_id: `eq.${input.customerId}`,
            application_id: `eq.${input.applicationId}`,
            select:
              "integration_revision_id,snapshot_id,snapshot_hash,approval_granted_by_member_id",
            limit: "1",
          })}`,
        );
        const job = jobRows[0];
        if (
          job === undefined ||
          job.integration_revision_id === null ||
          job.snapshot_id !== input.snapshotId ||
          job.snapshot_hash !== input.snapshotHash
        ) {
          throw stageError(
            "snapshot_mismatch",
            "Submission request does not match the approved job snapshot.",
          );
        }

        const approvalActorMemberId = job.approval_granted_by_member_id;
        if (typeof approvalActorMemberId !== "string" || !isUuid(approvalActorMemberId)) {
          throw stageError(
            "approval_actor_missing",
            "Operator approval actor is missing for this submission.",
            false,
          );
        }

        // The operator's Approve & Submit action is the human internal-review
        // approval for the current snapshot. Record it once (after the snapshot
        // was created) so the worker job token can carry both required v2
        // approvals: internal_review (this row) and customer (attested row).
        try {
          const [recentReviews, snapshotRows] = await Promise.all([
            client.json<{ id: string; created_at: string }[]>(
              `/rest/v1/application_reviews?${query({
                application_id: `eq.${input.applicationId}`,
                customer_id: `eq.${input.customerId}`,
                decision: "eq.approved",
                select: "id,created_at",
                order: "created_at.desc",
                limit: "1",
              })}`,
            ),
            client.json<{ created_at: string }[]>(
              `/rest/v1/application_snapshots?${query({
                id: `eq.${input.snapshotId}`,
                application_id: `eq.${input.applicationId}`,
                customer_id: `eq.${input.customerId}`,
                select: "created_at",
                limit: "1",
              })}`,
            ),
          ]);
          const snapshotCreatedAt = snapshotRows[0]?.created_at;
          const latestReviewAt = recentReviews[0]?.created_at;
          const hasReviewForSnapshot =
            typeof snapshotCreatedAt === "string" &&
            typeof latestReviewAt === "string" &&
            Date.parse(latestReviewAt) >= Date.parse(snapshotCreatedAt);

          if (!hasReviewForSnapshot) {
            await client.request("/rest/v1/application_reviews", {
              method: "POST",
              headers: { Prefer: "return:minimal" },
              body: JSON.stringify({
                application_id: input.applicationId,
                customer_id: input.customerId,
                reviewer_member_id: approvalActorMemberId,
                decision: "approved",
                note: "Operator approved submission (autopilot internal review)",
              }),
            });
          }
        } catch {
          throw stageError(
            "internal_review_unavailable",
            "Operator approval could not be recorded as internal review.",
            true,
          );
        }

        const approvalRows = await client.json<{ id: string }[]>(
          `/rest/v1/application_customer_approvals?${query({
            application_id: `eq.${input.applicationId}`,
            customer_id: `eq.${input.customerId}`,
            snapshot_id: `eq.${input.snapshotId}`,
            decision: "eq.approved",
            select: "id",
            order: "created_at.desc",
            limit: "1",
          })}`,
        );
        const approvalId = approvalRows[0]?.id;

        const standingRows = await client.json<{ id: string }[]>(
          `/rest/v1/application_submit_authorizations?${query({
            tenant_id: `eq.${input.tenantId}`,
            customer_id: `eq.${input.customerId}`,
            application_id: `eq.${input.applicationId}`,
            integration_id: `eq.${input.integrationId}`,
            policy_mode: "eq.standing_authorization",
            status: "eq.active",
            revoked_at: "is.null",
            expires_at: `gt.${now().toISOString()}`,
            select: "id",
            limit: "1",
          })}`,
        );
        const policyMode =
          standingRows.length > 0 ? "standing_authorization" : "exact_snapshot_approval";

        let authorization: SubmissionAttemptAuthorization;
        try {
          authorization = await client.json<SubmissionAttemptAuthorization>(
            "/rest/v1/rpc/submission_attempt_authorize_with_policy",
            {
              method: "POST",
              body: JSON.stringify({
                p_tenant_id: input.tenantId,
                p_customer_id: input.customerId,
                p_application_id: input.applicationId,
                p_job_id: input.jobId,
                p_snapshot_id: input.snapshotId,
                p_snapshot_hash: input.snapshotHash,
                p_integration_id: input.integrationId,
                p_integration_revision_id: job.integration_revision_id,
                p_idempotency_key: `${input.jobId}:${input.snapshotId}`,
                p_policy_mode: policyMode,
                p_approval_id: approvalId ?? null,
              }),
            },
          );
        } catch {
          throw stageError(
            "submission_authorization_unavailable",
            "Submission authorization is unavailable.",
            true,
          );
        }

        if (authorization.allowed !== true) {
          const reason = safeCode(authorization.reason, "not_authorized");
          const mapped =
            reason === "approval_required"
              ? "customer_approval_required"
              : reason === "external_submission_consent_required"
                ? "external_submission_consent_required"
                : `submission_${reason}`;
          throw stageError(mapped, `Submission is not authorized (${reason}).`, false);
        }

        const attemptId = authorization.attempt_id;
        if (typeof attemptId !== "string" || !isUuid(attemptId)) {
          throw stageError(
            "submission_attempt_invalid",
            "Submission authorization response was invalid.",
            true,
          );
        }

        return {
          status: "queued",
          attemptId,
        };
      },
    },

    notifications: {
      async notify(input) {
        const title = input.title.trim().slice(0, 200);
        const body = input.body.trim().slice(0, 2000);
        if (
          (input.audience === "customer" || input.audience === "both") &&
          isUuid(input.customerId)
        ) {
          await client.request("/rest/v1/customer_notifications", {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              customer_id: input.customerId,
              kind: "application_status",
              title: title.length > 0 ? title : "Application update",
              body,
              source_type: "automation_job",
              source_id: input.jobId,
              created_at: now().toISOString(),
            }),
          });
        }
        if (
          (input.audience === "operator" || input.audience === "both") &&
          isUuid(input.tenantId)
        ) {
          await client.request("/rest/v1/organization_audit_events", {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              organization_id: input.tenantId,
              actor_type: "system",
              action: `automation_notification:${safeCode(input.kind, "update")}`.slice(0, 200),
              target_type: "automation_job",
              target_id: input.jobId,
              metadata: {
                kind: safeCode(input.kind, "update"),
                audience: input.audience,
                title,
                body,
              },
              created_at: now().toISOString(),
            }),
          });
        }
        if (options.emailWorkflows !== undefined) {
          await sendOrchestratorNotificationEmail({
            client,
            emailWorkflows: options.emailWorkflows,
            tenantId: input.tenantId,
            customerId: input.customerId,
            operatorMemberId: input.operatorMemberId,
            audience: input.audience,
            kind: input.kind,
            title,
            body,
          });
        }
      },
    },
  };

  return adapters;
}
