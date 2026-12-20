import { describe, expect, it } from "vitest";
import {
  assertFamilyDocumentTestAllowed,
  evaluateFamilyDocumentTestReadiness,
  parseControlledFamilyDocumentTestEnv,
} from "./real-family-document-gate.js";

const approvedEnv = {
  DEPLOY_ENV: "development",
  FAMILY_DOC_TEST_ENABLED: "true",
  FAMILY_DOC_TEST_CONSENT_CONFIRMED: "true",
  AI_PROVIDER_ENABLED: "true",
  AI_PROVIDER_MODEL: "deepseek/deepseek-v4.1-flash-1214",
  AI_PROVIDER_API_KEY: "synthetic-openrouter-key",
  AI_PROVIDER_ZDR_VERIFIED: "true",
  DOCUMENT_STORAGE_PROVIDER_LOCAL_QUARANTINE_CONFIRMED: "true",
  OPENROUTER_ORG_DPA_CONFIRMED: "true",
  OPENROUTER_TEMPORARY_OUTPUT_STORAGE_DISABLED: "true",
  OPENROUTER_INPUT_OUTPUT_LOGGING_DISABLED: "true",
  OPENROUTER_SENSITIVE_DATA_CONSENT_LEGAL_OK: "true",
  OPENROUTER_BIOMETRIC_DATA_CONTROL: "true",
  OPENROUTER_ZDR_PROVIDER_POLICIES_REVIEWED: "true",
};

describe("controlled real family-document testing gate", () => {
  it("fails closed by default and blocks production customer activation", () => {
    const defaultReadiness = evaluateFamilyDocumentTestReadiness({});
    expect(defaultReadiness.ready).toBe(false);
    expect(defaultReadiness.scope).toBe("family_dev_test_only");
    expect(defaultReadiness.blockers).toEqual(
      expect.arrayContaining([
        "owner_family_doc_test_approval_flag_missing",
        "family_member_consent_confirmation_missing",
        "zdr_provider_endpoint_policy_not_verified",
      ]),
    );
    expect(() => assertFamilyDocumentTestAllowed({})).toThrow(/blocked/i);

    const production = evaluateFamilyDocumentTestReadiness({
      ...approvedEnv,
      DEPLOY_ENV: "production",
    });
    expect(production.ready).toBe(false);
    expect(production.blockers).toContain("family_document_testing_not_allowed_in_production");
  });

  it("requires every approval, consent, quarantine and ZDR verification flag", () => {
    const readiness = evaluateFamilyDocumentTestReadiness(approvedEnv);
    expect(readiness).toEqual({
      ready: true,
      scope: "family_dev_test_only",
      blockers: [],
    });

    for (const key of [
      "FAMILY_DOC_TEST_CONSENT_CONFIRMED",
      "AI_PROVIDER_ENABLED",
      "AI_PROVIDER_ZDR_VERIFIED",
      "DOCUMENT_STORAGE_PROVIDER_LOCAL_QUARANTINE_CONFIRMED",
    ] as const) {
      const blocked = evaluateFamilyDocumentTestReadiness({ ...approvedEnv, [key]: "false" });
      expect(blocked.ready).toBe(false);
    }

    const parsed = parseControlledFamilyDocumentTestEnv({
      ...approvedEnv,
      FAMILY_DOC_TEST_MAX_DOCUMENTS: "3",
    });
    expect(parsed).toMatchObject({
      enabled: true,
      scope: "family_dev_test_only",
      maxDocumentsPerRun: 3,
    });
    expect(parseControlledFamilyDocumentTestEnv({})).toBeUndefined();
  });
});
