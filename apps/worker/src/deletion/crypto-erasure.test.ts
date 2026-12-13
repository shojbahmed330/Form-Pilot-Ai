import { describe, expect, it } from "vitest";
import { asCustomerId } from "@formpilot/shared/domain-ids";
import { CustomerKeyRing } from "./crypto-erasure.js";

const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");
const otherCustomerId = asCustomerId("22222222-2222-4222-8222-222222222222");

describe("customer key destruction", () => {
  it("encrypts and decrypts with a per-customer key", () => {
    const keys = new CustomerKeyRing();
    const payload = keys.encrypt(customerId, "synthetic profile value");

    expect(payload.ciphertext).not.toContain("synthetic profile value");
    expect(keys.decrypt(customerId, payload).toString("utf8")).toBe("synthetic profile value");
  });

  it("makes ciphertext unreadable after key destruction", async () => {
    const keys = new CustomerKeyRing();
    const payload = keys.encrypt(customerId, "synthetic document bytes");
    const ciphertextBefore = payload.ciphertext;

    expect(await keys.destroyCustomerKey(customerId)).toBe("destroyed");
    expect(await keys.hasCustomerKey(customerId)).toBe(false);
    expect(() => keys.decrypt(customerId, payload)).toThrow(/key is unavailable/);

    // Cryptographic erasure leaves the ciphertext in place; it is not a claim
    // that the bytes were physically erased from every storage copy.
    expect(payload.ciphertext).toBe(ciphertextBefore);
  });

  it("is idempotent when the key is already absent", async () => {
    const keys = new CustomerKeyRing();

    expect(await keys.destroyCustomerKey(customerId)).toBe("absent");
  });

  it("binds ciphertext to the customer identifier", () => {
    const keys = new CustomerKeyRing();
    const payload = keys.encrypt(customerId, "synthetic value");

    expect(() => keys.decrypt(otherCustomerId, payload)).toThrow();
  });
});
