import {
  AI_OPERATION_CONSENT_PURPOSE,
  type AiOperation,
  type ConsentPurpose,
} from "@formpilot/shared/ai";
import { AiWorkerError } from "./errors.js";
import type { AiConsentCheckInput, AiConsentDecision, AiConsentPort } from "./ports.js";

export type AiConsentGate = {
  assertAllowed(input: AiConsentCheckInput): Promise<{
    consentId: string;
    policyVersionId: string;
  }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function consentPurposeForOperation(operation: AiOperation): ConsentPurpose {
  return AI_OPERATION_CONSENT_PURPOSE[operation];
}

export function createAiConsentGate(port: AiConsentPort): AiConsentGate {
  return {
    async assertAllowed(input) {
      let decision: AiConsentDecision;

      try {
        decision = await port.checkConsent(input);
      } catch {
        throw new AiWorkerError("consent_unavailable", "Consent check is unavailable.", {
          retryable: true,
        });
      }

      if (
        !isRecord(decision) ||
        typeof decision.allowed !== "boolean" ||
        typeof decision.reason !== "string"
      ) {
        throw new AiWorkerError(
          "consent_unavailable",
          "Consent check returned an invalid result.",
          {
            retryable: true,
          },
        );
      }

      if (!decision.allowed) {
        throw new AiWorkerError(
          "consent_required",
          "Active purpose-specific customer consent is required.",
          { retryable: false },
        );
      }

      if (!isNonEmptyString(decision.consentId) || !isNonEmptyString(decision.policyVersionId)) {
        throw new AiWorkerError(
          "consent_unavailable",
          "Consent check returned an incomplete result.",
          {
            retryable: true,
          },
        );
      }

      return {
        consentId: decision.consentId,
        policyVersionId: decision.policyVersionId,
      };
    },
  };
}
