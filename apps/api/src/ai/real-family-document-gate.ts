/**
 * Owner Decision #4: controlled real family-document testing gate.
 *
 * Actual family documents may only be processed in local/staging development
 * under explicit owner approval, per-family-member consent, existing security /
 * ClamAV scan / audit controls, and verified OpenRouter ZDR-only routing.
 * This gate never activates general production customer processing.
 */
export type FamilyDocumentTestReadiness = {
  ready: boolean;
  scope: "family_dev_test_only";
  blockers: string[];
};

const ZDR_MODEL_PATTERN = /^[A-Za-z0-9._:/-]{1,200}$/;

function isTrue(value: string | undefined): boolean {
  return (value ?? "").trim().toLowerCase() === "true";
}

export function evaluateFamilyDocumentTestReadiness(
  env: Record<string, string | undefined>,
): FamilyDocumentTestReadiness {
  const blockers: string[] = [];
  const deployEnv = (env.DEPLOY_ENV ?? env.NODE_ENV ?? "development").trim().toLowerCase();

  if (deployEnv === "production" || deployEnv === "prod") {
    blockers.push("family_document_testing_not_allowed_in_production");
  }
  if (!isTrue(env.FAMILY_DOC_TEST_ENABLED)) {
    blockers.push("owner_family_doc_test_approval_flag_missing");
  }
  if (!isTrue(env.FAMILY_DOC_TEST_CONSENT_CONFIRMED)) {
    blockers.push("family_member_consent_confirmation_missing");
  }
  if (!isTrue(env.AI_PROVIDER_ENABLED)) {
    blockers.push("ai_provider_disabled");
  }
  const model = env.AI_PROVIDER_MODEL?.trim() ?? "";
  if (model.length === 0 || !ZDR_MODEL_PATTERN.test(model)) {
    blockers.push("ai_provider_model_missing");
  }
  const apiKey = (env.AI_PROVIDER_API_KEY ?? env.OPENROUTER_API_KEY ?? "").trim();
  if (apiKey.length === 0) {
    blockers.push("ai_provider_credential_missing");
  }
  const baseUrl = env.AI_PROVIDER_BASE_URL?.trim() || "https://openrouter.ai/api/v1";
  let baseUrlValid = false;
  try {
    const parsed = new URL(baseUrl);
    const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    baseUrlValid = parsed.protocol === "https:" || (parsed.protocol === "http:" && localHost);
  } catch {
    baseUrlValid = false;
  }
  if (!baseUrlValid) {
    blockers.push("ai_provider_base_url_invalid");
  }
  if (!isTrue(env.AI_PROVIDER_ZDR_VERIFIED)) {
    blockers.push("zdr_provider_endpoint_policy_not_verified");
  }
  if (!isTrue(env.DOCUMENT_STORAGE_PROVIDER_LOCAL_QUARANTINE_CONFIRMED)) {
    blockers.push("private_quarantine_storage_confirmation_missing");
  }
  for (const [flagName, blocker] of [
    ["OPENROUTER_ORG_DPA_CONFIRMED", "openrouter_organization_dpa_confirmation_missing"],
    [
      "OPENROUTER_TEMPORARY_OUTPUT_STORAGE_DISABLED",
      "openrouter_temporary_output_storage_disable_unconfirmed",
    ],
    ["OPENROUTER_INPUT_OUTPUT_LOGGING_DISABLED", "openrouter_input_output_logging_off_unconfirmed"],
    ["OPENROUTER_SENSITIVE_DATA_CONSENT_LEGAL_OK", "openrouter_sensitive_data_legal_basis_missing"],
    ["OPENROUTER_BIOMETRIC_DATA_CONTROL", "openrouter_biometric_prohibited_data_control_missing"],
    [
      "OPENROUTER_ZDR_PROVIDER_POLICIES_REVIEWED",
      "openrouter_zdr_provider_policies_review_missing",
    ],
  ] as const) {
    if (!isTrue(env[flagName])) blockers.push(blocker);
  }
  return {
    ready: blockers.length === 0,
    scope: "family_dev_test_only",
    blockers,
  };
}

export function assertFamilyDocumentTestAllowed(env: Record<string, string | undefined>): void {
  const readiness = evaluateFamilyDocumentTestReadiness(env);
  if (!readiness.ready) {
    throw new Error(
      `Family document testing is blocked: ${readiness.blockers.join(", ")}. Production customer activation remains separate.`,
    );
  }
}

export function parseControlledFamilyDocumentTestEnv(env: Record<string, string | undefined>):
  | {
      enabled: true;
      scope: "family_dev_test_only";
      model: string;
      maxDocumentsPerRun: number;
    }
  | undefined {
  if (!isTrue(env.FAMILY_DOC_TEST_ENABLED)) return undefined;
  assertFamilyDocumentTestAllowed(env);
  const maxRaw = env.FAMILY_DOC_TEST_MAX_DOCUMENTS?.trim();
  let maxDocumentsPerRun = 5;
  if (maxRaw !== undefined && maxRaw.length > 0) {
    const parsed = Number(maxRaw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
      throw new Error("FAMILY_DOC_TEST_MAX_DOCUMENTS must be between 1 and 10.");
    }
    maxDocumentsPerRun = parsed;
  }
  return {
    enabled: true,
    scope: "family_dev_test_only",
    model: (env.AI_PROVIDER_MODEL ?? "deepseek/deepseek-v4.1-flash-1214").trim(),
    maxDocumentsPerRun,
  };
}
