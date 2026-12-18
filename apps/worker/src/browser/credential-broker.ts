import { createHash, randomBytes } from "node:crypto";
import {
  HUMAN_HANDOFF_MAX_TTL_SECONDS,
  HUMAN_HANDOFF_MODES,
  isValidHumanHandoffToken,
  type HumanHandoffMode,
} from "@formpilot/shared/browser-automation";

export class CredentialBrokerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CredentialBrokerError";
    this.code = code;
  }
}

export type HandoffToken = {
  token: string;
  tokenHash: string;
  mode: HumanHandoffMode;
  expiresAt: string;
};

export type CredentialSessionBrokerOptions = {
  now?: () => Date;
  randomBytes?: (size: number) => Buffer;
};

const ALLOWED_INPUT_KEYS = new Set(["handoffId", "mode", "ttlSeconds"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Assisted kiosk / remote handoff token broker. The encrypted credential vault
 * is intentionally unsupported until separately approved (OD-03); the broker
 * never accepts, stores, or returns passwords or OTPs.
 */
export function createCredentialSessionBroker(options: CredentialSessionBrokerOptions = {}) {
  const now = options.now ?? (() => new Date());
  const random = options.randomBytes ?? randomBytes;

  function hashHandoffToken(token: unknown): string {
    if (!isValidHumanHandoffToken(token)) {
      throw new CredentialBrokerError("handoff_token_invalid", "Handoff token format is invalid.");
    }

    return createHash("sha256").update(token).digest("hex");
  }

  return {
    hashHandoffToken,

    createHandoffToken(input: unknown): HandoffToken {
      if (!isRecord(input)) {
        throw new CredentialBrokerError(
          "credential_handoff_invalid",
          "Credential handoff request must be an object.",
        );
      }

      for (const key of Object.keys(input)) {
        if (!ALLOWED_INPUT_KEYS.has(key)) {
          throw new CredentialBrokerError(
            "credential_handoff_invalid",
            "Credential handoff request must not contain credentials or unexpected fields.",
          );
        }
      }

      if (
        typeof input.handoffId !== "string" ||
        input.handoffId.trim().length === 0 ||
        input.handoffId.length > 200
      ) {
        throw new CredentialBrokerError("credential_handoff_invalid", "Handoff ID is required.");
      }

      if (
        typeof input.mode !== "string" ||
        !HUMAN_HANDOFF_MODES.includes(input.mode as HumanHandoffMode)
      ) {
        throw new CredentialBrokerError(
          "credential_vault_not_approved",
          "Only assisted kiosk or remote handoff modes are approved.",
        );
      }

      const ttlSeconds = input.ttlSeconds ?? HUMAN_HANDOFF_MAX_TTL_SECONDS;

      if (
        typeof ttlSeconds !== "number" ||
        !Number.isInteger(ttlSeconds) ||
        ttlSeconds < 1 ||
        ttlSeconds > HUMAN_HANDOFF_MAX_TTL_SECONDS
      ) {
        throw new CredentialBrokerError(
          "credential_handoff_ttl_invalid",
          "Handoff token TTL must be within the approved range.",
        );
      }

      const token = random(32).toString("base64url");

      if (!isValidHumanHandoffToken(token)) {
        throw new CredentialBrokerError(
          "handoff_token_invalid",
          "Generated handoff token is invalid.",
        );
      }

      return {
        token,
        tokenHash: hashHandoffToken(token),
        mode: input.mode as HumanHandoffMode,
        expiresAt: new Date(now().getTime() + ttlSeconds * 1000).toISOString(),
      };
    },
  };
}
