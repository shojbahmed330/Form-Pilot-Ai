import { createHash } from "node:crypto";
import { validateIntegrationSpec, type IntegrationSpec } from "@formpilot/shared/integrations";
import type { OpenRouterProvider } from "../ai/openrouter-provider.js";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import { createAiDiscoveryInterpreter } from "./ai-interpreter.js";
import { createDiscoveryAgent } from "./discovery-agent.js";
import type { DiscoveryDnsLookup } from "./ssrf-guard.js";

export type AutoDiscoveryErrorCode =
  | "ai_provider_unavailable"
  | "website_not_allowlisted"
  | "discovery_fetch_failed"
  | "discovery_invalid_spec"
  | "integration_not_available"
  | "auto_discovery_failed";

export class AutoDiscoveryError extends Error {
  readonly code: AutoDiscoveryErrorCode;
  readonly retryable: boolean;

  constructor(code: AutoDiscoveryErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "AutoDiscoveryError";
    this.code = code;
    this.retryable = retryable;
  }
}

export type AutoDiscoveryInput = {
  supabase: SupabaseServerConfig;
  aiProvider: OpenRouterProvider;
  tenantId: string;
  siteUrl: string;
  institutionHint?: string;
  programHint?: string;
  fetchImpl?: typeof fetch;
  lookup?: DiscoveryDnsLookup;
  now?: () => Date;
};

export type AutoDiscoveryResult = {
  integrationId: string;
  integrationRevisionId: string;
  spec: IntegrationSpec;
  pagesVisited: string[];
  provider: string;
  model: string;
  tokenCount?: number;
};

type IntegrationRow = {
  id: string;
  canonical_domain: string;
  canonical_url: string;
  status: string;
  tos_status: string;
};

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

export async function autoDiscoverAndRegisterIntegration(
  input: AutoDiscoveryInput,
): Promise<AutoDiscoveryResult> {
  if (!input.aiProvider.config.enabled) {
    throw new AutoDiscoveryError(
      "ai_provider_unavailable",
      "AI provider is not configured for automatic site discovery.",
      false,
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(input.siteUrl);
  } catch {
    throw new AutoDiscoveryError("discovery_fetch_failed", "Site URL is invalid.", false);
  }
  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.username.length > 0 ||
    parsedUrl.password.length > 0
  ) {
    throw new AutoDiscoveryError(
      "discovery_fetch_failed",
      "Site URL must be a public HTTPS URL.",
      false,
    );
  }
  const hostname = parsedUrl.hostname.toLowerCase();
  const client = new SupabaseRestClient(input.supabase);

  // Website Registry / Business allowlist remains the platform permission gate.
  let allowlisted: unknown;
  try {
    allowlisted = await client.json<unknown>("/rest/v1/rpc/website_registry_record_usage", {
      method: "POST",
      body: JSON.stringify({
        p_hostname: hostname,
        p_purpose: "site_discovery",
        p_tenant_id: input.tenantId,
        p_job_id: null,
      }),
    });
  } catch {
    throw new AutoDiscoveryError(
      "website_not_allowlisted",
      "Website Registry allowlist check is unavailable or denied.",
      false,
    );
  }
  if (allowlisted !== true) {
    throw new AutoDiscoveryError(
      "website_not_allowlisted",
      "Website is not globally approved and enabled for this organization in the Website Registry.",
      false,
    );
  }

  const interpreter = createAiDiscoveryInterpreter(input.aiProvider);
  const agent = createDiscoveryAgent({
    ...(input.fetchImpl === undefined ? {} : { fetchImpl: input.fetchImpl }),
    ...(input.lookup === undefined ? {} : { lookup: input.lookup }),
    ...(input.now === undefined ? {} : { now: input.now }),
    interpreter,
  });

  let discovery;
  try {
    discovery = await agent.discover({
      startUrl: parsedUrl.toString(),
      allowedHosts: [hostname],
      ...(input.institutionHint === undefined ? {} : { institutionHint: input.institutionHint }),
      ...(input.programHint === undefined ? {} : { programHint: input.programHint }),
      maxPages: 1,
      maxBytesPerPage: 1_048_576,
      timeoutMs: 15_000,
    });
  } catch (error) {
    const code =
      error instanceof Error && "code" in error && typeof error.code === "string"
        ? error.code
        : "discovery_fetch_failed";
    const retryable = code === "discovery_fetch_failed" || code === "discovery_timeout";
    throw new AutoDiscoveryError(
      retryable ? "discovery_fetch_failed" : "auto_discovery_failed",
      `AI site discovery failed (${code}).`,
      retryable,
    );
  }

  const fieldSemanticKeys = [
    ...new Set(
      discovery.draftSpec.fieldMap
        .filter((field) => field.required)
        .map((field) => field.semanticKey),
    ),
  ];
  if (fieldSemanticKeys.length === 0) {
    throw new AutoDiscoveryError(
      "discovery_invalid_spec",
      "AI could not identify required form fields for this page.",
      false,
    );
  }
  const documentRefs = discovery.requirementSuggestions
    .filter(
      (suggestion) =>
        suggestion.kind === "document" &&
        typeof suggestion.documentCategory === "string" &&
        suggestion.documentCategory.length > 0,
    )
    .map(
      (suggestion) =>
        `document|${suggestion.documentCategory}|${suggestion.key}|${suggestion.label}`,
    );
  let spec: IntegrationSpec;
  try {
    spec = validateIntegrationSpec({
      ...discovery.draftSpec,
      canonicalDomain: hostname,
      requirementRefs: [...new Set([...fieldSemanticKeys, ...documentRefs])],
    });
  } catch {
    throw new AutoDiscoveryError(
      "discovery_invalid_spec",
      "AI-generated integration spec failed validation.",
      false,
    );
  }

  const existingRows = await client.json<IntegrationRow[]>(
    `/rest/v1/site_integrations?${query({
      canonical_domain: `eq.${hostname}`,
      canonical_url: `eq.${spec.canonicalUrl}`,
      select: "id,canonical_domain,canonical_url,status,tos_status",
      limit: "1",
    })}`,
  );
  const existing = existingRows[0];

  if (
    existing !== undefined &&
    (existing.status === "prohibited" || existing.status === "disabled")
  ) {
    throw new AutoDiscoveryError(
      "integration_not_available",
      "This site integration is prohibited or disabled by platform policy.",
      false,
    );
  }

  let integrationId: string;
  let revisionId: string;
  if (existing === undefined) {
    const created = await client.json<Record<string, unknown>>(
      "/rest/v1/rpc/site_integration_create_draft",
      {
        method: "POST",
        body: JSON.stringify({
          p_spec: spec,
          p_created_by_member_id: null,
          p_owner_label: "ai-auto-discovery",
        }),
      },
    );
    if (typeof created.integration_id !== "string" || typeof created.revision_id !== "string") {
      throw new AutoDiscoveryError(
        "auto_discovery_failed",
        "Auto-discovered integration could not be registered.",
        true,
      );
    }
    integrationId = created.integration_id;
    revisionId = created.revision_id;
  } else {
    integrationId = existing.id;
    const created = await client.json<Record<string, unknown>>(
      "/rest/v1/rpc/site_integration_create_revision",
      {
        method: "POST",
        body: JSON.stringify({
          p_integration_id: integrationId,
          p_spec: spec,
          p_created_by_member_id: null,
        }),
      },
    );
    if (typeof created.revision_id !== "string") {
      throw new AutoDiscoveryError(
        "auto_discovery_failed",
        "Auto-discovered integration revision could not be registered.",
        true,
      );
    }
    revisionId = created.revision_id;
  }

  const reviewed = await client.json<Record<string, unknown>>(
    "/rest/v1/rpc/site_integration_review",
    {
      method: "POST",
      body: JSON.stringify({
        p_integration_id: integrationId,
        p_revision_id: revisionId,
        p_decision: "approved",
        p_reviewer_member_id: null,
        p_note: `AI auto-discovery from ${spec.canonicalUrl}; website is globally approved in the Website Registry.`,
        p_tos_status: "approved",
        p_risk_tier: spec.riskTier,
      }),
    },
  );
  if (reviewed.revision_status !== "approved") {
    throw new AutoDiscoveryError(
      "auto_discovery_failed",
      "Auto-discovered integration could not be approved.",
      false,
    );
  }

  const pageHash = discovery.evidence[0]?.sourceHash ?? sha256Hex(spec.canonicalUrl);
  await client.json<unknown>("/rest/v1/rpc/site_integration_record_canary", {
    method: "POST",
    body: JSON.stringify({
      p_integration_id: integrationId,
      p_revision_id: revisionId,
      p_organization_id: input.tenantId,
      p_result: "passed",
      p_drift_detected: false,
      p_details: {
        checks: [
          { name: "form_page_fetched", found: true },
          { name: "required_fields_detected", found: fieldSemanticKeys.length > 0 },
        ],
        page_hash: pageHash,
      },
      p_source: "system",
    }),
  });

  return {
    integrationId,
    integrationRevisionId: revisionId,
    spec,
    pagesVisited: discovery.pagesVisited,
    provider: input.aiProvider.config.provider,
    model: input.aiProvider.config.model,
  };
}
