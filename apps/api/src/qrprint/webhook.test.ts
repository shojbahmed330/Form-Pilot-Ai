import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyQrPrintSignature } from "./webhook.js";

const secret = "whsec_synthetic_webhook_secret_value";
const body = Buffer.from(
  JSON.stringify({ event: "print.done", shop_id: "qrp_1", order: { order_id: "ord_1" } }),
);

function signature(key: string | Buffer, raw: Buffer = body): string {
  return `sha256=${createHmac("sha256", key).update(raw).digest("hex")}`;
}

describe("QR Print webhook signature verification", () => {
  it("accepts HMAC signed with key = SHA256(webhook_secret) as raw digest", () => {
    const derived = createHash("sha256").update(secret, "utf8").digest();
    expect(verifyQrPrintSignature(secret, body, signature(derived))).toBe(true);
  });

  it("accepts HMAC signed with key = SHA256(webhook_secret) as lowercase hex", () => {
    const derivedHex = createHash("sha256").update(secret, "utf8").digest("hex");
    expect(verifyQrPrintSignature(secret, body, signature(derivedHex))).toBe(true);
  });

  it("still accepts the legacy raw-secret key from older QR Print builds", () => {
    expect(verifyQrPrintSignature(secret, body, signature(secret))).toBe(true);
  });

  it("rejects wrong keys, tampered bodies and malformed signature headers", () => {
    const derived = createHash("sha256").update(secret, "utf8").digest();
    expect(verifyQrPrintSignature(secret, body, signature(derived, Buffer.from("tampered")))).toBe(
      false,
    );
    expect(verifyQrPrintSignature("whsec_other_secret", body, signature(derived))).toBe(false);
    expect(verifyQrPrintSignature(secret, body, undefined)).toBe(false);
    expect(verifyQrPrintSignature(secret, body, "sha256=not-hex")).toBe(false);
    expect(verifyQrPrintSignature(secret, body, `sha1=${"a".repeat(40)}`)).toBe(false);
    expect(verifyQrPrintSignature("", body, signature(""))).toBe(false);
  });
});
