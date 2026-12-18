import { describe, expect, it, vi } from "vitest";
import { AI_OPERATION_CONSENT_PURPOSE } from "@formpilot/shared/ai";
import { AiWorkerError } from "./errors.js";
import { consentPurposeForOperation, createAiConsentGate } from "./consent-gate.js";
import type { AiConsentPort } from "./ports.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const consentId = "33333333-3333-4333-8333-333333333333";
const policyVersionId = "44444444-4444-4444-8444-444444444444";

function createPort(result: unknown): {
  port: AiConsentPort;
  checkConsent: ReturnType<typeof vi.fn<AiConsentPort["checkConsent"]>>;
} {
  const checkConsent = vi.fn<AiConsentPort["checkConsent"]>(async () => result as never);

  return { port: { checkConsent }, checkConsent };
}

describe("AI consent gate", () => {
  it("allows an active purpose-matched consent and returns its identity", async () => {
    const { port, checkConsent } = createPort({
      allowed: true,
      reason: "active",
      consentId,
      policyVersionId,
    });
    const gate = createAiConsentGate(port);

    await expect(
      gate.assertAllowed({ tenantId, customerId, purpose: "ai_extraction" }),
    ).resolves.toEqual({ consentId, policyVersionId });
    expect(checkConsent).toHaveBeenCalledWith({
      tenantId,
      customerId,
      purpose: "ai_extraction",
    });
  });

  it("blocks missing, revoked, expired, or mismatched consent without exposing raw details", async () => {
    for (const reason of ["missing", "revoked", "expired", "policy_mismatch"]) {
      const { port } = createPort({ allowed: false, reason });
      const gate = createAiConsentGate(port);

      try {
        await gate.assertAllowed({ tenantId, customerId, purpose: "ai_extraction" });
        throw new Error("Expected consent denial.");
      } catch (error) {
        expect(error).toBeInstanceOf(AiWorkerError);
        expect((error as AiWorkerError).code).toBe("consent_required");
        expect((error as AiWorkerError).retryable).toBe(false);
        expect((error as Error).message).not.toContain(customerId);
      }
    }
  });

  it("fails closed as retryable when the consent port response is malformed", async () => {
    const { port } = createPort({ allowed: true, reason: "active" });
    const gate = createAiConsentGate(port);

    await expect(
      gate.assertAllowed({ tenantId, customerId, purpose: "ai_extraction" }),
    ).rejects.toMatchObject({ code: "consent_unavailable", retryable: true });

    const { checkConsent } = createPort(null);
    checkConsent.mockRejectedValue(new Error("api down"));
    const failingGate = createAiConsentGate({ checkConsent });

    await expect(
      failingGate.assertAllowed({ tenantId, customerId, purpose: "ai_extraction" }),
    ).rejects.toMatchObject({ code: "consent_unavailable", retryable: true });
  });

  it("maps AI operations to separate consent purposes", () => {
    expect(consentPurposeForOperation("extract_documents")).toBe("ai_extraction");
    expect(consentPurposeForOperation("suggest_requirements")).toBe("ai_form_filling");
    expect(consentPurposeForOperation("map_fields")).toBe("ai_form_filling");
    expect(AI_OPERATION_CONSENT_PURPOSE.extract_documents).toBe("ai_extraction");
  });
});
