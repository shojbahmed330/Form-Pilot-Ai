import { createHmac } from "node:crypto";
import type { CustomerId } from "@formpilot/shared/domain-ids";
import type { CustomerReferenceHasher } from "./types.js";

/**
 * Keyed customer reference hash for minimal completion tombstones. The HMAC key
 * must live outside the database being restored.
 */
export class HmacCustomerReferenceHasher implements CustomerReferenceHasher {
  private readonly key: Buffer;

  constructor(key: string) {
    if (key.length < 16 || /\s/.test(key)) {
      throw new Error("Tombstone HMAC key must be at least 16 non-whitespace characters.");
    }

    this.key = Buffer.from(key, "utf8");
  }

  hash(customerId: CustomerId): string {
    return createHmac("sha256", this.key).update(customerId, "utf8").digest("hex");
  }
}
