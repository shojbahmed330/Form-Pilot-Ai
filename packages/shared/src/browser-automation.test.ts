import { describe, expect, it } from "vitest";
import { evaluateIntegrationExecutionGate, validateIntegrationSpec } from "./integrations.js";
import {
  HUMAN_HANDOFF_MAX_TTL_SECONDS,
  evaluateSubmissionAuthorizationGate,
  isBrowserNavigationAllowed,
  validateHumanHandoffSession,
  validateSubmissionEvidence,
} from "./browser-automation.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";
const handoffId = "55555555-5555-4555-8555-555555555555";
const revisionId = "66666666-6666-4666-8666-666666666666";
const hash = "a".repeat(64);

const spec = validateIntegrationSpec({
  canonicalDomain: "example.edu",
  canonicalUrl: "https://example.edu/admissions/apply",
  displayName: "Example University Admissions",
  urlPatterns: ["https://example.edu/admissions/*", "/apply/*"],
  fieldMap: [
    {
      externalKey: "full_name",
      label: "Full name",
      semanticKey: "full_name",
      source: "profile",
      required: true,
      selector: "#full_name",
    },
  ],
  requirementRefs: ["full_name"],
  authMethod: "public",
  blockers: [{ type: "captcha", selector: "#captcha" }],
  successSignal: { selector: "#confirmation", receiptFormat: "reference" },
  selectors: [{ name: "submit", selector: "#submit", required: true, kind: "submit" }],
  testTargetUrl: "https://example.edu/admissions/apply",
  riskTier: "standard",
});

describe("browser navigation allowlist", () => {
  it("allows HTTPS URLs on the integration domain matching approved path patterns", () => {
    expect(isBrowserNavigationAllowed(spec, "https://example.edu/admissions/apply?step=1")).toEqual(
      { allowed: true, url: "https://example.edu/admissions/apply?step=1" },
    );
    expect(isBrowserNavigationAllowed(spec, "https://example.edu/apply/form")).toMatchObject({
      allowed: true,
    });
  });

  it("blocks non-HTTPS, credentialed, off-domain, unlisted-path, and local/private URLs", () => {
    expect(isBrowserNavigationAllowed(spec, "http://example.edu/admissions/apply")).toMatchObject({
      allowed: false,
      reason: "non_https",
    });
    expect(
      isBrowserNavigationAllowed(spec, "https://user:pass@example.edu/admissions/apply"),
    ).toMatchObject({ allowed: false, reason: "credentials" });
    expect(isBrowserNavigationAllowed(spec, "https://evil.example/admissions/apply")).toMatchObject(
      {
        allowed: false,
        reason: "domain_not_allowed",
      },
    );
    expect(isBrowserNavigationAllowed(spec, "https://example.edu/admin/settings")).toMatchObject({
      allowed: false,
      reason: "path_not_allowed",
    });
    expect(isBrowserNavigationAllowed(spec, "file:///etc/passwd")).toMatchObject({
      allowed: false,
      reason: "invalid_url",
    });
    expect(isBrowserNavigationAllowed(spec, "https://127.0.0.1/admissions/apply")).toMatchObject({
      allowed: false,
      reason: "blocked_host",
    });
    expect(isBrowserNavigationAllowed(spec, "https://localhost/apply")).toMatchObject({
      allowed: false,
      reason: "blocked_host",
    });
  });
});

describe("human handoff contracts", () => {
  it("validates safe handoff sessions and refuses secret-like fields", () => {
    const session = validateHumanHandoffSession({
      handoffId,
      tenantId,
      customerId,
      applicationId,
      jobId,
      handoffType: "captcha",
      mode: "assisted_kiosk",
      status: "pending",
      reason: "CAPTCHA requires a human",
      expiresAt: "2026-12-16T10:15:00.000Z",
      createdAt: "2026-12-16T10:00:00.000Z",
    });

    expect(session).toMatchObject({ handoffType: "captcha", status: "pending" });
    expect(HUMAN_HANDOFF_MAX_TTL_SECONDS).toBe(900);

    expect(() => validateHumanHandoffSession({ ...session, otp: "123456" })).toThrow(/unexpected/i);
    expect(() => validateHumanHandoffSession({ ...session, password: "never-store" })).toThrow(
      /unexpected/i,
    );
    expect(() =>
      validateHumanHandoffSession({
        ...session,
        status: "completed",
        completedAt: undefined,
      }),
    ).toThrow(/completedAt/i);
    expect(() =>
      validateHumanHandoffSession({
        ...session,
        handoffType: "credential_vault",
      }),
    ).toThrow(/handoff type/i);
  });
});

describe("submission evidence and authorization gate", () => {
  it("validates redacted evidence hashes only", () => {
    expect(
      validateSubmissionEvidence({
        receiptHash: hash,
        screenshotHashes: ["b".repeat(64)],
        pageUrlHash: "c".repeat(64),
        confirmationTextHash: "d".repeat(64),
      }),
    ).toMatchObject({ receiptHash: hash, screenshotHashes: ["b".repeat(64)] });

    expect(() => validateSubmissionEvidence({ receiptHash: "not-a-hash" })).toThrow(/hash/i);
    expect(() => validateSubmissionEvidence({ rawScreenshot: "base64..." })).toThrow(/unexpected/i);
    expect(() => validateSubmissionEvidence({ html: "<html>" })).toThrow(/unexpected/i);
  });

  it("blocks missing consent, snapshot mismatch, approval gaps, kill switch, and duplicates", () => {
    const allowedGate = evaluateIntegrationExecutionGate({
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
    });
    const base = {
      snapshotHashMatches: true,
      integrationGate: allowedGate,
      externalSubmissionConsent: true,
      approvalRequired: true,
      approvalGranted: true,
      duplicateSubmission: false,
      idempotencyKeyValid: true,
      attemptExistingStatus: null,
    };

    expect(evaluateSubmissionAuthorizationGate(base)).toEqual({
      allowed: true,
      reason: "allowed",
      resumeExisting: false,
    });

    expect(
      evaluateSubmissionAuthorizationGate({ ...base, idempotencyKeyValid: false }),
    ).toMatchObject({ allowed: false, reason: "invalid_idempotency_key" });
    expect(
      evaluateSubmissionAuthorizationGate({ ...base, snapshotHashMatches: false }),
    ).toMatchObject({ allowed: false, reason: "snapshot_hash_mismatch" });
    expect(
      evaluateSubmissionAuthorizationGate({ ...base, externalSubmissionConsent: false }),
    ).toMatchObject({ allowed: false, reason: "external_submission_consent_required" });
    expect(evaluateSubmissionAuthorizationGate({ ...base, approvalGranted: false })).toMatchObject({
      allowed: false,
      reason: "approval_required",
    });
    expect(
      evaluateSubmissionAuthorizationGate({ ...base, duplicateSubmission: true }),
    ).toMatchObject({ allowed: false, reason: "duplicate_submission" });
    expect(
      evaluateSubmissionAuthorizationGate({
        ...base,
        integrationGate: evaluateIntegrationExecutionGate({
          integrationStatus: "draft",
          tosStatus: "unreviewed",
          healthStatus: "unknown",
          currentRevisionId: null,
          requestedRevisionId: null,
          revisionStatus: null,
          tenantEnabled: false,
          enabledRevisionId: null,
          killSwitches: [],
          riskTier: "standard",
        }),
      }),
    ).toMatchObject({ allowed: false, reason: "integration_not_approved" });
    expect(
      evaluateSubmissionAuthorizationGate({
        ...base,
        attemptExistingStatus: "authorized",
      }),
    ).toEqual({ allowed: true, reason: "allowed", resumeExisting: true });
    expect(
      evaluateSubmissionAuthorizationGate({
        ...base,
        attemptExistingStatus: "external_started",
      }),
    ).toMatchObject({ allowed: false, reason: "duplicate_submission" });
  });
});
