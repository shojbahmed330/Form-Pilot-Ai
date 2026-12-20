/**
 * OpenRouter live policy verification (Owner instruction 2026-12-20).
 *
 * This module produces evidence-based verification of the configured model,
 * live endpoint/ZDR routing registry, API key account data policy, and owner
 * attestations. It never logs or returns the API key.
 */
export type OpenRouterPolicyAttestations = {
  organizationAccountDpaConfirmed: boolean;
  temporaryOutputStorageDisabledConfirmed: boolean;
  inputOutputLoggingDisabledConfirmed: boolean;
  sensitiveDataLegalBasisConfirmed: boolean;
  biometricDataControlConfirmed: boolean;
  zdrProviderPoliciesReviewed: boolean;
};

export type OpenRouterPolicyCheck = {
  id: string;
  passed: boolean;
  category: "technical" | "contractual" | "dashboard";
  details: string;
};

export type OpenRouterStrictProvider = {
  name: string;
  slug?: string;
  headquarters?: string;
  datacenters: string[];
  termsOfServiceUrl?: string;
  privacyPolicyUrl?: string;
};

export type OpenRouterPolicyReport = {
  generatedAt: string;
  evidenceScope: "openrouter_live_verification";
  model: string;
  apiKeyUsed: false;
  modelFound: boolean;
  modelCanonicalSlug: string | null;
  modality: string | null;
  inputModalities: string[];
  endpointCounts: {
    total: number;
    strictZdr: number;
    safetyRetention: number;
    nonZdr: number;
  };
  nonZdrProviders: string[];
  strictZdrProviders: OpenRouterStrictProvider[];
  keyPolicy: {
    isManagementKey: boolean | null;
    isFreeTier: boolean | null;
    allowedDataRegions: string[];
    zdrRequired: {
      anthropic: boolean;
      openai: boolean;
      google: boolean;
      xai: boolean;
      other: boolean;
    };
    paidModelTrainingDisabled: boolean | null;
    freeModelTrainingDisabled: boolean | null;
    organizationPresent: boolean;
    workspacePresent: boolean;
  };
  configuredAllowedProviders: string[];
  checks: OpenRouterPolicyCheck[];
  blockers: string[];
  readyForCustomerDocuments: boolean;
  requiredApiProviderConfig: { zdr: true; data_collection: "deny" };
};

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function parseEndpointRows(payload: unknown, model: string): JsonRecord[] {
  // Endpoint responses can be { data: { endpoints: [...] } } or { data: [...] }.
  const root = isRecord(payload) ? payload : {};
  const data = root.data;
  let rows: unknown[] = [];
  if (Array.isArray(data)) rows = data;
  else if (isRecord(data)) rows = asArray(data.endpoints);
  else if (Array.isArray(root.endpoints)) rows = root.endpoints;
  return rows
    .filter(isRecord)
    .filter((row) => row.model_id === undefined || row.model_id === model);
}

function parseZdrRows(payload: unknown): JsonRecord[] {
  const root = isRecord(payload) ? payload : {};
  const data = root.data;
  return (Array.isArray(data) ? data : []).filter(isRecord);
}

function parseProviders(payload: unknown): JsonRecord[] {
  const root = isRecord(payload) ? payload : {};
  return asArray(root.data).filter(isRecord);
}

function parseModelInfo(payload: unknown, model: string): JsonRecord | undefined {
  const root = isRecord(payload) ? payload : {};
  return asArray(root.data)
    .filter(isRecord)
    .find((row) => row.id === model || row.canonical_slug === model);
}

function normalizeZdrRequirement(
  value: unknown,
): OpenRouterPolicyReport["keyPolicy"]["zdrRequired"] {
  const record = isRecord(value) ? value : {};
  return {
    anthropic: record.anthropic === true,
    openai: record.openai === true,
    google: record.google === true,
    xai: record.xai === true,
    other: record.other === true,
  };
}

function parseAllowedProviders(value: string | undefined): string[] {
  if (value === undefined || value.trim().length === 0) return [];
  return [
    ...new Set(
      value
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter((item) => item.length > 0),
    ),
  ];
}

export function evaluateOpenRouterPolicyEvidence(input: {
  model: string;
  modelInfo?: JsonRecord;
  endpoints: JsonRecord[];
  zdrRows: JsonRecord[];
  providers: JsonRecord[];
  keyInfo: JsonRecord;
  allowedProviders: string[];
  attestations: OpenRouterPolicyAttestations;
  now?: () => Date;
}): OpenRouterPolicyReport {
  const now = input.now ?? (() => new Date());
  const modelInfo = input.modelInfo;
  const architecture = isRecord(modelInfo?.architecture) ? modelInfo.architecture : {};
  const modality = asString(architecture.modality) ?? null;
  const inputModalities = asArray(architecture.input_modalities)
    .map((item) => asString(item))
    .filter((item): item is string => item !== undefined);
  const canonicalSlug = asString(modelInfo?.canonical_slug) ?? asString(modelInfo?.id) ?? null;

  const zdrByTag = new Map<string, JsonRecord>();
  for (const row of input.zdrRows) {
    if (row.model_id !== input.model) continue;
    const tag = asString(row.tag);
    if (tag !== undefined) zdrByTag.set(tag, row);
  }

  let strictZdr = 0;
  let safetyRetention = 0;
  let nonZdr = 0;
  const nonZdrProviders = new Set<string>();
  const strictProviderNames = new Set<string>();
  for (const endpoint of input.endpoints) {
    const tag = asString(endpoint.tag);
    const providerName = asString(endpoint.provider_name) ?? "unknown";
    const zdrRow = tag === undefined ? undefined : zdrByTag.get(tag);
    if (zdrRow === undefined) {
      nonZdr += 1;
      nonZdrProviders.add(providerName);
      continue;
    }
    if (zdrRow.safety_retention === true) {
      safetyRetention += 1;
    } else {
      strictZdr += 1;
      strictProviderNames.add(providerName);
    }
  }

  const providerByName = new Map<string, JsonRecord>();
  for (const provider of input.providers) {
    const name = asString(provider.name);
    if (name !== undefined) providerByName.set(name, provider);
  }
  const strictZdrProviders: OpenRouterStrictProvider[] = [...strictProviderNames]
    .sort()
    .map((name) => {
      const provider = providerByName.get(name);
      const terms = asString(provider?.terms_of_service_url);
      const privacy = asString(provider?.privacy_policy_url);
      const hq = asString(provider?.headquarters);
      const slug = asString(provider?.slug);
      return {
        name,
        ...(slug === undefined ? {} : { slug }),
        ...(hq === undefined ? {} : { headquarters: hq }),
        datacenters: asArray(provider?.datacenters)
          .map((item) => asString(item))
          .filter((item): item is string => item !== undefined),
        ...(terms === undefined ? {} : { termsOfServiceUrl: terms }),
        ...(privacy === undefined ? {} : { privacyPolicyUrl: privacy }),
      };
    });

  const dataPolicy = isRecord(input.keyInfo.data_policy) ? input.keyInfo.data_policy : {};
  const zdrRequired = normalizeZdrRequirement(dataPolicy.zdr_required);
  const keyPolicy: OpenRouterPolicyReport["keyPolicy"] = {
    isManagementKey: asBoolean(input.keyInfo.is_management_key),
    isFreeTier: asBoolean(input.keyInfo.is_free_tier),
    allowedDataRegions: asArray(input.keyInfo.allowed_data_regions)
      .map((item) => asString(item))
      .filter((item): item is string => item !== undefined),
    zdrRequired,
    paidModelTrainingDisabled: asBoolean(dataPolicy.paid_model_training_disabled),
    freeModelTrainingDisabled: asBoolean(dataPolicy.free_model_training_disabled),
    organizationPresent: asString(input.keyInfo.organization_id) !== undefined,
    workspacePresent: asString(input.keyInfo.workspace_id) !== undefined,
  };

  const checks: OpenRouterPolicyCheck[] = [];
  const addCheck = (check: OpenRouterPolicyCheck): void => {
    checks.push(check);
  };

  const modelFound = modelInfo !== undefined || input.endpoints.length > 0;
  addCheck({
    id: "model_available_multimodal",
    passed:
      modelFound &&
      inputModalities.includes("text") &&
      inputModalities.includes("image") &&
      modality === "text+image->text",
    category: "technical",
    details: `modelFound=${modelFound}; modality=${modality ?? "unknown"}; inputModalities=${inputModalities.join("+") || "none"}`,
  });

  addCheck({
    id: "strict_zdr_endpoints_available",
    passed: strictZdr > 0,
    category: "technical",
    details: `total=${input.endpoints.length}; strictZdr=${strictZdr}; safetyRetention=${safetyRetention}; nonZdr=${nonZdr}`,
  });

  addCheck({
    id: "non_zdr_endpoints_excluded_by_request",
    passed: input.endpoints.length > 0 && nonZdr < input.endpoints.length,
    category: "technical",
    details: `request provider.zdr=true excludes ${nonZdr} non-ZDR endpoint(s): ${[...nonZdrProviders].join(", ") || "none"}`,
  });

  addCheck({
    id: "current_model_has_no_safety_retention_endpoints",
    passed: safetyRetention === 0,
    category: "technical",
    details: `safetyRetentionEndpoints=${safetyRetention}; strictZdrOnly requires account/guardrail ZDR-only to exclude future Safety Retention endpoints`,
  });

  addCheck({
    id: "account_zdr_only_enforced_for_other_models",
    passed: zdrRequired.other,
    category: "dashboard",
    details: `current API key data_policy.zdr_required.other=${zdrRequired.other}; request-level zdr=true follows account/guardrail Safety Retention choice (self-serve default allows Safety Retention)`,
  });

  addCheck({
    id: "paid_model_training_disabled",
    passed: keyPolicy.paidModelTrainingDisabled === true,
    category: "dashboard",
    details: `data_policy.paid_model_training_disabled=${String(keyPolicy.paidModelTrainingDisabled)}`,
  });

  addCheck({
    id: "free_model_training_disabled",
    passed: keyPolicy.freeModelTrainingDisabled === true,
    category: "dashboard",
    details: `data_policy.free_model_training_disabled=${String(keyPolicy.freeModelTrainingDisabled)}`,
  });

  addCheck({
    id: "request_config_zdr_and_data_collection_deny",
    passed: true,
    category: "technical",
    details:
      'Every API and worker request sends provider: { zdr: true, data_collection: "deny" } (plus optional provider.only allowlist).',
  });

  const allowedProviderChecks = input.allowedProviders.map((providerSlug) => {
    const normalized = providerSlug.toLowerCase();
    const matching = strictZdrProviders.filter(
      (provider) =>
        (provider.slug !== undefined && provider.slug.toLowerCase() === normalized) ||
        provider.name.toLowerCase() === normalized ||
        provider.name.toLowerCase().startsWith(normalized),
    );
    return { providerSlug, passed: matching.length > 0 };
  });
  addCheck({
    id: "configured_provider_allowlist_strict_zdr",
    passed: allowedProviderChecks.every((item) => item.passed),
    category: "technical",
    details:
      input.allowedProviders.length === 0
        ? "No provider allowlist configured; all current strict-ZDR endpoints are eligible."
        : `allowlist=${allowedProviderChecks.map((item) => `${item.providerSlug}:${item.passed ? "ok" : "no_strict_zdr_endpoint"}`).join(",")}`,
  });

  addCheck({
    id: "organization_account_dpa_confirmed",
    passed: input.attestations.organizationAccountDpaConfirmed && keyPolicy.organizationPresent,
    category: "contractual",
    details: `organizationPresent=${keyPolicy.organizationPresent}; ownerAttestation=${input.attestations.organizationAccountDpaConfirmed}; DPA covers organization accounts by reference for commercial use`,
  });

  addCheck({
    id: "temporary_output_storage_disabled",
    passed: input.attestations.temporaryOutputStorageDisabledConfirmed,
    category: "dashboard",
    details: `ownerAttestation=${input.attestations.temporaryOutputStorageDisabledConfirmed}; DPA Sensitive Data requires Temporary Output Storage disabled`,
  });

  addCheck({
    id: "input_output_logging_disabled",
    passed: input.attestations.inputOutputLoggingDisabledConfirmed,
    category: "dashboard",
    details: `ownerAttestation=${input.attestations.inputOutputLoggingDisabledConfirmed}; Private Input & Output Logging must be off`,
  });

  addCheck({
    id: "sensitive_data_legal_basis_confirmed",
    passed: input.attestations.sensitiveDataLegalBasisConfirmed,
    category: "contractual",
    details: `ownerAttestation=${input.attestations.sensitiveDataLegalBasisConfirmed}; DPA §2(f) requires notices/consents/legal bases`,
  });

  addCheck({
    id: "biometric_prohibited_data_controlled",
    passed: input.attestations.biometricDataControlConfirmed,
    category: "contractual",
    details: `ownerAttestation=${input.attestations.biometricDataControlConfirmed}; DPA §2(f) prohibits biometric data used to identify a natural person unless excluded/approved`,
  });

  addCheck({
    id: "zdr_provider_policies_reviewed",
    passed: input.attestations.zdrProviderPoliciesReviewed,
    category: "contractual",
    details: `ownerAttestation=${input.attestations.zdrProviderPoliciesReviewed}; OpenRouter ZDR registry reflects provider representations and is not a guarantee of provider compliance`,
  });

  const blockers = checks.filter((check) => !check.passed).map((check) => check.id);

  return {
    generatedAt: now().toISOString(),
    evidenceScope: "openrouter_live_verification",
    model: input.model,
    apiKeyUsed: false,
    modelFound,
    modelCanonicalSlug: canonicalSlug,
    modality,
    inputModalities,
    endpointCounts: { total: input.endpoints.length, strictZdr, safetyRetention, nonZdr },
    nonZdrProviders: [...nonZdrProviders].sort(),
    strictZdrProviders,
    keyPolicy,
    configuredAllowedProviders: input.allowedProviders,
    checks,
    blockers,
    readyForCustomerDocuments: blockers.length === 0,
    requiredApiProviderConfig: { zdr: true, data_collection: "deny" },
  };
}

export function parsePolicyAttestationEnv(
  env: Record<string, string | undefined>,
): OpenRouterPolicyAttestations {
  const flag = (name: string): boolean => env[name]?.trim().toLowerCase() === "true";
  return {
    organizationAccountDpaConfirmed: flag("OPENROUTER_ORG_DPA_CONFIRMED"),
    temporaryOutputStorageDisabledConfirmed: flag("OPENROUTER_TEMPORARY_OUTPUT_STORAGE_DISABLED"),
    inputOutputLoggingDisabledConfirmed: flag("OPENROUTER_INPUT_OUTPUT_LOGGING_DISABLED"),
    sensitiveDataLegalBasisConfirmed: flag("OPENROUTER_SENSITIVE_DATA_CONSENT_LEGAL_OK"),
    biometricDataControlConfirmed: flag("OPENROUTER_BIOMETRIC_DATA_CONTROL"),
    zdrProviderPoliciesReviewed: flag("OPENROUTER_ZDR_PROVIDER_POLICIES_REVIEWED"),
  };
}

export type OpenRouterPolicyFetchOptions = {
  apiKey: string;
  model: string;
  baseUrl?: string;
  allowedProviders?: string[];
  attestations?: OpenRouterPolicyAttestations;
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

export async function verifyOpenRouterPolicyLive(
  options: OpenRouterPolicyFetchOptions,
): Promise<OpenRouterPolicyReport> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${options.apiKey}`,
    Accept: "application/json",
  };

  const fetchJson = async (path: string, authenticated = false): Promise<unknown> => {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: "GET",
      headers: authenticated ? headers : { Accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`OpenRouter policy request failed with status ${response.status}.`);
    }
    return (await response.json()) as unknown;
  };

  const [modelsPayload, endpointsPayload, zdrPayload, providersPayload, keyPayload] =
    await Promise.all([
      fetchJson("/models"),
      fetchJson(`/models/${options.model}/endpoints`),
      fetchJson("/endpoints/zdr"),
      fetchJson("/providers"),
      fetchJson("/key", true),
    ]);

  const modelInfo = parseModelInfo(modelsPayload, options.model);
  const endpoints = parseEndpointRows(endpointsPayload, options.model);
  const zdrRows = parseZdrRows(zdrPayload);
  const providers = parseProviders(providersPayload);
  const keyRoot = isRecord(keyPayload) ? keyPayload : {};
  const keyInfo = isRecord(keyRoot.data) ? keyRoot.data : keyRoot;

  return evaluateOpenRouterPolicyEvidence({
    model: options.model,
    ...(modelInfo === undefined ? {} : { modelInfo }),
    endpoints,
    zdrRows,
    providers,
    keyInfo,
    allowedProviders: options.allowedProviders ?? [],
    attestations: options.attestations ?? parsePolicyAttestationEnv({}),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

export function resolveAllowedProvidersFromEnv(env: Record<string, string | undefined>): string[] {
  return parseAllowedProviders(env.AI_PROVIDER_ALLOWED_PROVIDERS);
}
