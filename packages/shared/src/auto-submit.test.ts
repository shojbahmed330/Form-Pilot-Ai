import { describe, expect, it } from "vitest";
import { evaluateAutoSubmitPolicy } from "./auto-submit.js";
import { evaluateIntegrationExecutionGate } from "./integrations.js";

const revisionId = "11111111-1111-4111-8111-111111111111";

function allowedGate(riskTier: "standard" | "high" = "standard") {
  return evaluateIntegrationExecutionGate({
    integrationStatus: "approved",
    tosStatus: "approved",
    healthStatus: "passing",
    currentRevisionId: revisionId,
    requestedRevisionId: revisionId,
    revisionStatus: "approved",
    tenantEnabled: true,
    enabledRevisionId: revisionId,
    killSwitches: [],
    riskTier,
  });
}

const base = {
  integrationGate: allowedGate(),
  snapshotHashMatches: true,
  integrationRevisionMatches: true,
  externalSubmissionConsentAllowed: true,
  consentRevokedAfterCheckpoint: false,
  approvalRequiredByPolicy: false,
  approvalGrantedForExactSnapshot: false,
  unattendedLiveSubmissionApproved: false,
  highRisk: false,
  duplicateSubmission: false,
  killSwitchActive: false,
} as const;

describe("auto-submit policy evaluator", () => {
  it("defaults live external submission to exact-snapshot approval-gated", () => {
    expect(evaluateAutoSubmitPolicy({ ...base, policyMode: "full_autopilot" })).toMatchObject({
      allowed: false,
      reason: "approval_required",
      requiresApproval: true,
      canDispatchNow: false,
    });
  });

  it("allows dispatch only after exact snapshot approval, or explicit unattended approval for standard-risk sites", () => {
    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "exact_snapshot_approval",
        approvalRequiredByPolicy: true,
        approvalGrantedForExactSnapshot: true,
      }),
    ).toMatchObject({
      allowed: true,
      reason: "allowed",
      requiresApproval: true,
      canDispatchNow: true,
    });

    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "full_autopilot",
        unattendedLiveSubmissionApproved: true,
      }),
    ).toMatchObject({
      allowed: true,
      reason: "allowed",
      requiresApproval: false,
      canDispatchNow: true,
    });
  });

  it("keeps high-risk sites approval-gated with an assigned reviewer even with unattended approval", () => {
    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "full_autopilot",
        integrationGate: allowedGate("high"),
        highRisk: true,
        unattendedLiveSubmissionApproved: true,
      }),
    ).toMatchObject({
      allowed: false,
      reason: "approval_required",
      requiresApproval: true,
      requiresAssignedReviewer: true,
      highRisk: true,
      canDispatchNow: false,
    });
  });

  it("blocks stale snapshots, stale integration revisions, revoked consent, duplicates, and kill switches", () => {
    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "full_autopilot",
        unattendedLiveSubmissionApproved: true,
        snapshotHashMatches: false,
      }),
    ).toMatchObject({ allowed: false, reason: "stale_snapshot" });

    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "full_autopilot",
        unattendedLiveSubmissionApproved: true,
        integrationRevisionMatches: false,
      }),
    ).toMatchObject({ allowed: false, reason: "stale_integration" });

    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "full_autopilot",
        unattendedLiveSubmissionApproved: true,
        consentRevokedAfterCheckpoint: true,
      }),
    ).toMatchObject({ allowed: false, reason: "consent_revoked" });

    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "full_autopilot",
        unattendedLiveSubmissionApproved: true,
        duplicateSubmission: true,
      }),
    ).toMatchObject({ allowed: false, reason: "duplicate_submission" });

    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "full_autopilot",
        unattendedLiveSubmissionApproved: true,
        killSwitchActive: true,
      }),
    ).toMatchObject({ allowed: false, reason: "kill_switch_active" });

    expect(
      evaluateAutoSubmitPolicy({
        ...base,
        policyMode: "full_autopilot",
        unattendedLiveSubmissionApproved: true,
        externalSubmissionConsentAllowed: false,
      }),
    ).toMatchObject({ allowed: false, reason: "external_submission_consent_required" });
  });
});
