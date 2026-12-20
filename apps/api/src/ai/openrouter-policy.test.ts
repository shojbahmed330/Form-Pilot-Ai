import { describe, expect, it, vi } from "vitest";
import {
  evaluateOpenRouterPolicyEvidence,
  parsePolicyAttestationEnv,
  verifyOpenRouterPolicyLive,
  type OpenRouterPolicyAttestations,
} from "./openrouter-policy.js";

const model = "deepseek/deepseek-v4.1-flash-1214";
const modelInfo = {
  id: model,
  canonical_slug: "deepseek/deepseek-v4.1-flash-20261214",
  architecture: { modality: "text+image->text", input_modalities: ["text", "image"] },
};
const endpoints = [
  { model_id: model, tag: "cloudflare", provider_name: "Cloudflare" },
  { model_id: model, tag: "deepinfra/fp8", provider_name: "DeepInfra" },
  { model_id: model, tag: "deepseek", provider_name: "DeepSeek" },
];
const zdrRows = [
  { model_id: model, tag: "cloudflare", provider_name: "Cloudflare", safety_retention: false },
  { model_id: model, tag: "deepinfra/fp8", provider_name: "DeepInfra", safety_retention: false },
];
const providers = [
  {
    name: "Cloudflare",
    slug: "cloudflare",
    headquarters: "US",
    datacenters: [],
    terms_of_service_url: "https://www.cloudflare.com/terms",
    privacy_policy_url: "https://developers.cloudflare.com/workers-ai/privacy",
  },
  {
    name: "DeepInfra",
    slug: "deepinfra",
    headquarters: "US",
    datacenters: [],
    terms_of_service_url: "https://deepinfra.com/terms",
    privacy_policy_url: "https://deepinfra.com/privacy",
  },
];
const compliantKeyInfo = {
  is_management_key: false,
  is_free_tier: false,
  allowed_data_regions: ["global"],
  organization_id: "org-1",
  workspace_id: "ws-1",
  data_policy: {
    zdr_required: { anthropic: true, openai: true, google: true, xai: true, other: true },
    paid_model_training_disabled: true,
    free_model_training_disabled: true,
  },
};
const allAttestations: OpenRouterPolicyAttestations = {
  organizationAccountDpaConfirmed: true,
  temporaryOutputStorageDisabledConfirmed: true,
  inputOutputLoggingDisabledConfirmed: true,
  sensitiveDataLegalBasisConfirmed: true,
  biometricDataControlConfirmed: true,
  zdrProviderPoliciesReviewed: true,
};
const currentKeyInfo = {
  ...compliantKeyInfo,
  organization_id: undefined,
  data_policy: {
    zdr_required: { anthropic: false, openai: false, google: false, xai: false, other: false },
    paid_model_training_disabled: true,
    free_model_training_disabled: false,
  },
};
const noAttestations: OpenRouterPolicyAttestations = {
  organizationAccountDpaConfirmed: false,
  temporaryOutputStorageDisabledConfirmed: false,
  inputOutputLoggingDisabledConfirmed: false,
  sensitiveDataLegalBasisConfirmed: false,
  biometricDataControlConfirmed: false,
  zdrProviderPoliciesReviewed: false,
};

describe("OpenRouter live policy verification", () => {
  it("reports exact blockers for the current account configuration", () => {
    const report = evaluateOpenRouterPolicyEvidence({
      model,
      modelInfo,
      endpoints,
      zdrRows,
      providers,
      keyInfo: currentKeyInfo,
      allowedProviders: [],
      attestations: noAttestations,
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });

    expect(report.endpointCounts).toEqual({
      total: 3,
      strictZdr: 2,
      safetyRetention: 0,
      nonZdr: 1,
    });
    expect(report.nonZdrProviders).toEqual(["DeepSeek"]);
    expect(report.keyPolicy).toMatchObject({
      isManagementKey: false,
      paidModelTrainingDisabled: true,
      freeModelTrainingDisabled: false,
      organizationPresent: false,
      zdrRequired: { anthropic: false, openai: false, google: false, xai: false, other: false },
    });
    expect(report.readyForCustomerDocuments).toBe(false);
    expect(report.blockers).toEqual(
      expect.arrayContaining([
        "account_zdr_only_enforced_for_other_models",
        "free_model_training_disabled",
        "organization_account_dpa_confirmed",
        "temporary_output_storage_disabled",
        "input_output_logging_disabled",
        "biometric_prohibited_data_controlled",
      ]),
    );
    expect(report.requiredApiProviderConfig).toEqual({ zdr: true, data_collection: "deny" });
  });

  it("passes only when technical, dashboard and contractual checks are all verified", () => {
    const report = evaluateOpenRouterPolicyEvidence({
      model,
      modelInfo,
      endpoints,
      zdrRows,
      providers,
      keyInfo: compliantKeyInfo,
      allowedProviders: ["cloudflare", "deepinfra"],
      attestations: allAttestations,
    });

    expect(report.readyForCustomerDocuments).toBe(true);
    expect(report.blockers).toEqual([]);
    expect(report.strictZdrProviders.map((provider) => provider.name)).toEqual([
      "Cloudflare",
      "DeepInfra",
    ]);
    expect(report.checks.every((check) => check.passed)).toBe(true);
  });

  it("counts Safety Retention endpoints and rejects unknown/unsafe provider allowlists", () => {
    const report = evaluateOpenRouterPolicyEvidence({
      model,
      modelInfo,
      endpoints: [
        ...endpoints,
        { model_id: model, tag: "safety", provider_name: "SafetyProvider" },
      ],
      zdrRows: [
        ...zdrRows,
        { model_id: model, tag: "safety", provider_name: "SafetyProvider", safety_retention: true },
      ],
      providers,
      keyInfo: compliantKeyInfo,
      allowedProviders: ["cloudflare", "unknown-provider"],
      attestations: allAttestations,
    });

    expect(report.endpointCounts).toMatchObject({ total: 4, strictZdr: 2, safetyRetention: 1 });
    expect(report.blockers).toEqual(
      expect.arrayContaining([
        "current_model_has_no_safety_retention_endpoints",
        "configured_provider_allowlist_strict_zdr",
      ]),
    );
  });

  it("queries live endpoints without leaking the API key in the report", async () => {
    const key = "synthetic-openrouter-secret-key-not-real";
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      const body = url.endsWith("/models")
        ? { data: [modelInfo] }
        : url.includes("/endpoints/zdr")
          ? { data: zdrRows }
          : url.endsWith("/endpoints")
            ? { data: { endpoints } }
            : url.endsWith("/providers")
              ? { data: providers }
              : url.endsWith("/key")
                ? { data: currentKeyInfo }
                : null;
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const report = await verifyOpenRouterPolicyLive({
      apiKey: key,
      model,
      fetchImpl: fetchMock as unknown as typeof fetch,
      allowedProviders: [],
      attestations: noAttestations,
      now: () => new Date("2026-12-20T12:00:00.000Z"),
    });

    expect(fetchMock).toHaveBeenCalledTimes(5);
    const keyCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/key"));
    expect(keyCall).toBeDefined();
    expect(JSON.stringify(report)).not.toContain(key);
    expect(report.readyForCustomerDocuments).toBe(false);
  });

  it("parses owner attestation env flags fail-closed", () => {
    expect(parsePolicyAttestationEnv({})).toEqual(noAttestations);
    expect(
      parsePolicyAttestationEnv({
        OPENROUTER_ORG_DPA_CONFIRMED: "true",
        OPENROUTER_TEMPORARY_OUTPUT_STORAGE_DISABLED: "true",
        OPENROUTER_INPUT_OUTPUT_LOGGING_DISABLED: "true",
        OPENROUTER_SENSITIVE_DATA_CONSENT_LEGAL_OK: "true",
        OPENROUTER_BIOMETRIC_DATA_CONTROL: "true",
        OPENROUTER_ZDR_PROVIDER_POLICIES_REVIEWED: "true",
      }),
    ).toEqual(allAttestations);
  });
});
