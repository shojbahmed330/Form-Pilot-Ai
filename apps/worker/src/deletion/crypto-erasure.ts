import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type { CustomerId } from "@formpilot/shared/domain-ids";
import type { CustomerKeyDestructionPort } from "./types.js";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;

export type EncryptedPayload = {
  algorithm: typeof ALGORITHM;
  keyId: string;
  iv: string;
  authTag: string;
  ciphertext: string;
};

export type CustomerKeyMaterial = {
  keyId: string;
  key: Buffer;
};

/**
 * Local demonstration of per-customer envelope encryption. In production the
 * key material must live in a KMS/HSM or an independently controlled key store
 * that is not part of database or storage backups. Destroying this key makes
 * retained ciphertext unreadable; it does not physically erase the ciphertext.
 */
export class CustomerKeyRing implements CustomerKeyDestructionPort {
  private readonly keys = new Map<string, CustomerKeyMaterial>();

  hasCustomerKey(customerId: CustomerId): Promise<boolean> {
    return Promise.resolve(this.keys.has(customerId));
  }

  async destroyCustomerKey(customerId: CustomerId): Promise<"destroyed" | "absent"> {
    const material = this.keys.get(customerId);

    if (material === undefined) {
      return "absent";
    }

    material.key.fill(0);
    this.keys.delete(customerId);

    return "destroyed";
  }

  getOrCreateKey(customerId: CustomerId): CustomerKeyMaterial {
    const existing = this.keys.get(customerId);

    if (existing !== undefined) {
      return existing;
    }

    const material: CustomerKeyMaterial = {
      keyId: randomUUID(),
      key: randomBytes(KEY_BYTES),
    };
    this.keys.set(customerId, material);

    return material;
  }

  encrypt(customerId: CustomerId, plaintext: Buffer | string): EncryptedPayload {
    const material = this.getOrCreateKey(customerId);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, material.key, iv);
    cipher.setAAD(Buffer.from(associatedData(customerId), "utf8"));
    const ciphertext = Buffer.concat([
      cipher.update(typeof plaintext === "string" ? Buffer.from(plaintext, "utf8") : plaintext),
      cipher.final(),
    ]);

    return {
      algorithm: ALGORITHM,
      keyId: material.keyId,
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };
  }

  decrypt(customerId: CustomerId, payload: EncryptedPayload): Buffer {
    const material = this.keys.get(customerId);

    if (material === undefined || material.keyId !== payload.keyId) {
      throw new Error("Customer data key is unavailable.");
    }

    const decipher = createDecipheriv(ALGORITHM, material.key, Buffer.from(payload.iv, "base64"));
    decipher.setAAD(Buffer.from(associatedData(customerId), "utf8"));
    decipher.setAuthTag(Buffer.from(payload.authTag, "base64"));

    return Buffer.concat([
      decipher.update(Buffer.from(payload.ciphertext, "base64")),
      decipher.final(),
    ]);
  }
}

function associatedData(customerId: CustomerId): string {
  return `formpilot:customer:${customerId}`;
}
