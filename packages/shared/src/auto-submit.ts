import type {
  IntegrationExecutionGateReason,
  IntegrationExecutionGateResult,
} from "./integrations.js";

export const AUTO_SUBMIT_POLICY_MODES = [
  "exact_snapshot_approval",
  "standing_authorization",
  "full_autopilot",
] as const;
export type AutoSubmitPolicyMode = (typeof AUTO_SUBMIT_POLICY_MODES)[number];

export type AutoSubmitPolicyInput = {
  policyMode: AutoSubmitPolicyMode;
  integrationGate: IntegrationExecutionGateResult;
  snapshotHashMatches: boolean;
  integrationRevisionMatches: boolean;
  externalSubmissionConsentAllowed: boolean;
  consentRevokedAfterCheckpoint: boolean;
  approvalRequiredByPolicy: boolean;
  approvalGrantedForExactSnapshot: boolean;
  /**
   * True only when an active, unexpired, unrevoked customer authorization is
   * bound to the tenant/customer/application/site/policy version. Required for
   * standing_authorization and full_autopilot modes.
   */
  standingAuthorizationActive?: boolean;
  /**
   * Explicit owner/legal approval for unattended live external submission.
   * Defaults to false per OD-01; local mock/synthetic tests may set true.
   */
  unattendedLiveSubmissionApproved: boolean;
  highRisk: boolean;
  duplicateSubmission: boolean;
  killSwitchActive: boolean;
};

export type AutoSubmitPolicyReason =
  | "allowed"
  | "kill_switch_active"
  | "stale_snapshot"
  | "stale_integration"
  | "consent_revoked"
  | "external_submission_consent_required"
  | "duplicate_submission"
  | "approval_required"
  | Exclude<IntegrationExecutionGateReason, "allowed">;

export type AutoSubmitPolicyDecision = {
  allowed: boolean;
  reason: AutoSubmitPolicyReason;
  requiresApproval: boolean;
  requiresAssignedReviewer: boolean;
  highRisk: boolean;
  canDispatchNow: boolean;
};

export function evaluateAutoSubmitPolicy(input: AutoSubmitPolicyInput): AutoSubmitPolicyDecision {
  const highRisk = input.highRisk;

  if (input.killSwitchActive) {
    return deny("kill_switch_active", highRisk, true);
  }

  if (!input.integrationGate.allowed) {
    return deny(input.integrationGate.reason, highRisk, true);
  }

  if (!input.snapshotHashMatches) {
    return deny("stale_snapshot", highRisk, true);
  }

  if (!input.integrationRevisionMatches) {
    return deny("stale_integration", highRisk, true);
  }

  if (input.consentRevokedAfterCheckpoint) {
    return deny("consent_revoked", highRisk, true);
  }

  if (!input.externalSubmissionConsentAllowed) {
    return deny("external_submission_consent_required", highRisk, true);
  }

  if (input.duplicateSubmission) {
    return deny("duplicate_submission", highRisk, true);
  }

  const requiresAssignedReviewer = highRisk;
  const unattendedModeAllowed =
    !highRisk &&
    input.standingAuthorizationActive === true &&
    input.unattendedLiveSubmissionApproved &&
    (input.policyMode === "standing_authorization" || input.policyMode === "full_autopilot");
  const requiresApproval =
    highRisk ||
    input.approvalRequiredByPolicy ||
    input.policyMode === "exact_snapshot_approval" ||
    !unattendedModeAllowed;

  if (requiresApproval && !input.approvalGrantedForExactSnapshot) {
    return {
      allowed: false,
      reason: "approval_required",
      requiresApproval: true,
      requiresAssignedReviewer,
      highRisk,
      canDispatchNow: false,
    };
  }

  return {
    allowed: true,
    reason: "allowed",
    requiresApproval,
    requiresAssignedReviewer,
    highRisk,
    canDispatchNow: true,
  };
}

function deny(
  reason: Exclude<AutoSubmitPolicyReason, "allowed">,
  highRisk: boolean,
  requiresApproval: boolean,
): AutoSubmitPolicyDecision {
  return {
    allowed: false,
    reason,
    requiresApproval: highRisk || requiresApproval,
    requiresAssignedReviewer: highRisk,
    highRisk,
    canDispatchNow: false,
  };
}
