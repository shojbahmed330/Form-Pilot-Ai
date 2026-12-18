import { describe, expect, it } from "vitest";
import {
  diffIntegrationSpecs,
  evaluateIntegrationExecutionGate,
  validateIntegrationRevision,
  validateIntegrationSpec,
  type IntegrationExecutionGateInput,
  type IntegrationSpec,
} from "./integrations.js";

const integrationId = "11111111-1111-4111-8111-111111111111";
const revisionId = "22222222-2222-4222-8222-222222222222";
const specHash = "a".repeat(64);

function validSpec(overrides: Record<string, unknown> = {}): IntegrationSpec {
  return validateIntegrationSpec({
    canonicalDomain: "example.edu",
    canonicalUrl: "https://example.edu/admissions/apply",
    displayName: "Example University Admissions",
    institutionName: "Example University",
    programName: "Computer Science",
    urlPatterns: ["https://example.edu/admissions/*", "/apply/*"],
    fieldMap: [
      {
        externalKey: "full_name",
        label: "Full name",
        semanticKey: "full_name",
        source: "profile",
        required: true,
        selector: "#full_name",
        inputType: "text",
      },
    ],
    requirementRefs: ["passport", "full_name"],
    authMethod: "account_creation_required",
    blockers: [{ type: "captcha", selector: "#captcha" }, { type: "otp_mfa" }],
    successSignal: {
      selector: ".confirmation",
      textPattern: "Application submitted",
      receiptFormat: "reference",
    },
    selectors: [
      { name: "full_name", selector: "#full_name", required: true, kind: "field" },
      { name: "submit", selector: "#submit", required: true, kind: "submit" },
    ],
    testTargetUrl: "https://example.edu/admissions/apply",
    riskTier: "high",
    tosNotes: "Synthetic test site only",
    ...overrides,
  });
}

function gateInput(
  overrides: Partial<IntegrationExecutionGateInput> = {},
): IntegrationExecutionGateInput {
  return {
    integrationStatus: "approved",
    tosStatus: "approved",
    healthStatus: "passing",
    currentRevisionId: revisionId,
    requestedRevisionId: revisionId,
    revisionStatus: "approved",
    tenantEnabled: true,
    enabledRevisionId: revisionId,
    killSwitches: [],
    riskTier: "standard",
    ...overrides,
  };
}

describe("integration spec contracts", () => {
  it("validates a complete draft/approved Integration Spec", () => {
    const spec = validSpec();

    expect(spec).toMatchObject({
      canonicalDomain: "example.edu",
      canonicalUrl: "https://example.edu/admissions/apply",
      authMethod: "account_creation_required",
      riskTier: "high",
    });
    expect(spec.urlPatterns).toEqual(["https://example.edu/admissions/*", "/apply/*"]);
    expect(spec.blockers).toEqual([{ type: "captcha", selector: "#captcha" }, { type: "otp_mfa" }]);
  });

  it("rejects non-https, cross-domain, unsupported, and duplicate integration data", () => {
    expect(() => validSpec({ canonicalUrl: "http://example.edu/admissions/apply" })).toThrow(
      /https/i,
    );
    expect(() => validSpec({ canonicalDomain: "Example.edu/path" })).toThrow(/domain/i);
    expect(() => validSpec({ canonicalDomain: "other.edu" })).toThrow(/domain/i);
    expect(() => validSpec({ testTargetUrl: "https://other.edu/apply" })).toThrow(/domain/i);
    expect(() => validSpec({ authMethod: "magic" })).toThrow(/auth/i);
    expect(() => validSpec({ blockers: [{ type: "bypass_captcha" }] })).toThrow(/blocker/i);
    expect(() => validSpec({ urlPatterns: ["https://other.edu/apply/*"] })).toThrow(/url pattern/i);
    expect(() => validSpec({ urlPatterns: ["javascript:alert(1)"] })).toThrow(/url pattern/i);
    expect(() =>
      validSpec({
        fieldMap: [
          ...validSpec().fieldMap,
          {
            externalKey: "full_name",
            label: "Duplicate",
            semanticKey: "full_name",
            source: "profile",
            required: false,
          },
        ],
      }),
    ).toThrow(/duplicate/i);
    expect(() =>
      validSpec({
        selectors: [
          ...validSpec().selectors,
          { name: "submit", selector: "#submit_2", required: true, kind: "submit" },
        ],
      }),
    ).toThrow(/duplicate/i);
    expect(() => validSpec({ credentials: { password: "never-store" } })).toThrow(/unexpected/i);
  });

  it("validates revision metadata and disallows unsupported statuses", () => {
    const revision = validateIntegrationRevision({
      revisionId,
      integrationId,
      version: 1,
      status: "draft",
      spec: validSpec(),
      specHash,
      createdAt: "2026-12-16T10:00:00.000Z",
    });

    expect(revision).toMatchObject({ integrationId, version: 1, status: "draft" });
    expect(() =>
      validateIntegrationRevision({
        ...revision,
        status: "live",
      }),
    ).toThrow(/status/i);
    expect(() =>
      validateIntegrationRevision({
        ...revision,
        specHash: "not-a-hash",
      }),
    ).toThrow(/hash/i);
  });

  it("diffs integration specs for review and revision history", () => {
    const previous = validSpec();
    const next = validSpec({
      displayName: "Example University Graduate Admissions",
      authMethod: "public",
      blockers: [{ type: "captcha", selector: "#captcha" }],
      fieldMap: [
        ...previous.fieldMap,
        {
          externalKey: "date_of_birth",
          label: "Date of birth",
          semanticKey: "date_of_birth",
          source: "ai_extracted",
          required: true,
          selector: "#dob",
          inputType: "date",
        },
      ],
    });

    const diff = diffIntegrationSpecs(previous, next);

    expect(diff).toEqual(
      expect.arrayContaining([
        {
          path: "displayName",
          before: "Example University Admissions",
          after: "Example University Graduate Admissions",
        },
        { path: "authMethod", before: "account_creation_required", after: "public" },
        { path: "fieldMap", before: expect.any(String), after: expect.any(String) },
        { path: "blockers", before: expect.any(String), after: expect.any(String) },
      ]),
    );
    expect(diff.some((entry) => entry.path === "canonicalDomain")).toBe(false);
    expect(diffIntegrationSpecs(previous, previous)).toEqual([]);
  });
});

describe("integration execution gate", () => {
  it("allows an approved, ToS-approved, enabled, passing revision with exact-snapshot approval", () => {
    expect(evaluateIntegrationExecutionGate(gateInput())).toEqual({
      allowed: true,
      reason: "allowed",
      revisionId,
      requiresApproval: true,
      highRisk: false,
      requiresAssignedReviewer: false,
    });
  });

  it("marks high-risk sites as requiring assigned reviewer approval", () => {
    expect(evaluateIntegrationExecutionGate(gateInput({ riskTier: "high" }))).toMatchObject({
      allowed: true,
      requiresApproval: true,
      highRisk: true,
      requiresAssignedReviewer: true,
    });
  });

  it("blocks drafts, prohibited sites, and unapproved ToS", () => {
    expect(
      evaluateIntegrationExecutionGate(gateInput({ integrationStatus: "draft" })),
    ).toMatchObject({ allowed: false, reason: "integration_not_approved" });
    expect(
      evaluateIntegrationExecutionGate(gateInput({ integrationStatus: "prohibited" })),
    ).toMatchObject({ allowed: false, reason: "integration_not_approved" });
    expect(evaluateIntegrationExecutionGate(gateInput({ tosStatus: "unreviewed" }))).toMatchObject({
      allowed: false,
      reason: "tos_not_approved",
    });
    expect(evaluateIntegrationExecutionGate(gateInput({ tosStatus: "prohibited" }))).toMatchObject({
      allowed: false,
      reason: "tos_not_approved",
    });
  });

  it("blocks unverified or drifted canaries", () => {
    expect(evaluateIntegrationExecutionGate(gateInput({ healthStatus: "unknown" }))).toMatchObject({
      allowed: false,
      reason: "canary_not_verified",
    });
    expect(evaluateIntegrationExecutionGate(gateInput({ healthStatus: "failing" }))).toMatchObject({
      allowed: false,
      reason: "canary_drift",
    });
  });

  it("blocks missing tenant enablement, revision drift, and active kill switches", () => {
    expect(evaluateIntegrationExecutionGate(gateInput({ tenantEnabled: false }))).toMatchObject({
      allowed: false,
      reason: "tenant_not_enabled",
    });
    expect(
      evaluateIntegrationExecutionGate(gateInput({ enabledRevisionId: "older-revision" })),
    ).toMatchObject({ allowed: false, reason: "revision_mismatch" });
    expect(
      evaluateIntegrationExecutionGate(gateInput({ requestedRevisionId: "other-revision" })),
    ).toMatchObject({ allowed: false, reason: "revision_mismatch" });
    expect(evaluateIntegrationExecutionGate(gateInput({ revisionStatus: "draft" }))).toMatchObject({
      allowed: false,
      reason: "revision_mismatch",
    });
    expect(
      evaluateIntegrationExecutionGate(
        gateInput({ killSwitches: [{ scope: "global", active: true }] }),
      ),
    ).toMatchObject({ allowed: false, reason: "kill_switch_active" });
    expect(
      evaluateIntegrationExecutionGate(
        gateInput({ killSwitches: [{ scope: "tenant", active: true }] }),
      ),
    ).toMatchObject({ allowed: false, reason: "kill_switch_active" });
    expect(
      evaluateIntegrationExecutionGate(
        gateInput({ killSwitches: [{ scope: "global", active: false }] }),
      ),
    ).toMatchObject({ allowed: true });
  });
});
