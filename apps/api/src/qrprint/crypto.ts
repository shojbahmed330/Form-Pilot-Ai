import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSION_PREFIX = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MIN_SECRET_LENGTH = 16;

function deriveKey(secret: string): Buffer {
  if (secret.trim().length < MIN_SECRET_LENGTH) {
    throw new Error("QR Print storage secret must be at least 16 characters.");
  }
  return createHash("sha256").update(`formpilot:qrprint:v1:${secret}`, "utf8").digest();
}

/**
 * Encrypts a QR Print secret (shop API key or webhook secret) with AES-256-GCM.
 * Output format: `v1:<iv>:<tag>:<ciphertext>` using base64url segments.
 */
export function encryptQrPrintSecret(plaintext: string, secret: string): string {
  if (plaintext.length === 0) {
    throw new Error("QR Print secret must not be empty.");
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION_PREFIX,
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptQrPrintSecret(payload: string, secret: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error("Stored QR Print secret is invalid.");
  }
  const iv = Buffer.from(parts[1] ?? "", "base64url");
  const tag = Buffer.from(parts[2] ?? "", "base64url");
  const encrypted = Buffer.from(parts[3] ?? "", "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || encrypted.length === 0) {
    throw new Error("Stored QR Print secret is invalid.");
  }
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
