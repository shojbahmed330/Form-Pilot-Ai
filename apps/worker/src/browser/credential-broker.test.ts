import { describe, expect, it } from "vitest";
import {
  HUMAN_HANDOFF_MAX_TTL_SECONDS,
  isValidHumanHandoffToken,
} from "@formpilot/shared/browser-automation";
import { CredentialBrokerError, createCredentialSessionBroker } from "./credential-broker.js";

const fixedNow = () => new Date("2026-12-16T10:00:00.000Z");

describe("assisted/remote credential session broker", () => {
  it("issues opaque hashed handoff tokens within the approved TTL window", () => {
    const broker = createCredentialSessionBroker({ now: fixedNow });
    const issued = broker.createHandoffToken({
      handoffId: "handoff-1",
      mode: "assisted_kiosk",
    });

    expect(isValidHumanHandoffToken(issued.token)).toBe(true);
    expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(broker.hashHandoffToken(issued.token)).toBe(issued.tokenHash);
    expect(issued.mode).toBe("assisted_kiosk");
    expect(issued.expiresAt).toBe(
      new Date(fixedNow().getTime() + HUMAN_HANDOFF_MAX_TTL_SECONDS * 1000).toISOString(),
    );

    const remote = broker.createHandoffToken({
      handoffId: "handoff-2",
      mode: "remote_handoff",
      ttlSeconds: 60,
    });
    expect(remote.mode).toBe("remote_handoff");
    expect(remote.expiresAt).toBe(new Date(fixedNow().getTime() + 60_000).toISOString());
    expect(remote.token).not.toBe(issued.token);
  });

  it("rejects credential vault mode, credential fields, out-of-range TTLs, and malformed tokens", () => {
    const broker = createCredentialSessionBroker({ now: fixedNow });

    expect(() =>
      broker.createHandoffToken({
        handoffId: "handoff-1",
        mode: "credential_vault",
      }),
    ).toThrow(/approved/i);

    expect(() =>
      broker.createHandoffToken({
        handoffId: "handoff-1",
        mode: "assisted_kiosk",
        password: "never-store",
      } as never),
    ).toThrow(/credential/i);

    expect(() =>
      broker.createHandoffToken({
        handoffId: "handoff-1",
        mode: "assisted_kiosk",
        otp: "123456",
      } as never),
    ).toThrow(/credential/i);

    expect(() =>
      broker.createHandoffToken({
        handoffId: "handoff-1",
        mode: "assisted_kiosk",
        ttlSeconds: 0,
      }),
    ).toThrow(CredentialBrokerError);

    expect(() =>
      broker.createHandoffToken({
        handoffId: "handoff-1",
        mode: "assisted_kiosk",
        ttlSeconds: HUMAN_HANDOFF_MAX_TTL_SECONDS + 1,
      }),
    ).toThrow(/TTL/i);

    expect(() => broker.hashHandoffToken("short")).toThrow(/token format/i);
  });
});
