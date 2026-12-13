import {
  asAccessGrantId,
  asCustomerId,
  asShopId,
  asTenantId,
  type AccessGrantId,
  type CustomerId,
  type ShopId,
  type TenantId,
} from "./domain-ids.js";
import { requireEnum, requireIsoDate, requireRecord, requireString } from "./domain-validation.js";

export const SHOP_ACCESS_PURPOSES = [
  "profile.read",
  "profile.write",
  "documents.read",
  "documents.write",
  "applications.manage",
] as const;
export type ShopAccessPurpose = (typeof SHOP_ACCESS_PURPOSES)[number];

export const SHOP_ACCESS_GRANT_STATUSES = ["active", "revoked", "expired"] as const;
export type ShopAccessGrantStatus = (typeof SHOP_ACCESS_GRANT_STATUSES)[number];

export type ShopAccessGrant = {
  grantId: AccessGrantId;
  customerId: CustomerId;
  shopId: ShopId;
  tenantId: TenantId;
  purposes: ShopAccessPurpose[];
  status: ShopAccessGrantStatus;
  grantedAt: string;
  expiresAt?: string;
  revokedAt?: string;
};

export type ShopAccessRequest = {
  customerId: CustomerId;
  shopId: ShopId;
  tenantId: TenantId;
  purpose: ShopAccessPurpose;
};

export type ShopAccessDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason: "no_matching_grant" | "revoked" | "expired" | "purpose_not_granted";
    };

export function validateShopAccessGrant(input: unknown): ShopAccessGrant {
  const record = requireRecord(input, "Shop access grant");
  const grantedAt = requireIsoDate(record.grantedAt, "Shop access grant grantedAt");

  if (!Array.isArray(record.purposes) || record.purposes.length === 0) {
    throw new Error("Shop access grant purposes are required.");
  }

  const purposes = record.purposes.map((purpose) =>
    requireEnum(purpose, SHOP_ACCESS_PURPOSES, "Shop access purpose"),
  );

  if (new Set(purposes).size !== purposes.length) {
    throw new Error("Shop access grant purposes must be distinct.");
  }

  const status = requireEnum(record.status, SHOP_ACCESS_GRANT_STATUSES, "Shop access grant status");
  const grant: ShopAccessGrant = {
    grantId: asAccessGrantId(requireString(record.grantId, "Access grant ID")),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    shopId: asShopId(requireString(record.shopId, "Shop ID")),
    tenantId: asTenantId(requireString(record.tenantId, "Tenant ID")),
    purposes,
    status,
    grantedAt,
  };

  if (record.expiresAt !== undefined) {
    grant.expiresAt = requireIsoDate(record.expiresAt, "Shop access grant expiresAt");

    if (Date.parse(grant.expiresAt) <= Date.parse(grantedAt)) {
      throw new Error("Shop access grant expiresAt must be after grantedAt.");
    }
  }

  if (record.revokedAt !== undefined) {
    grant.revokedAt = requireIsoDate(record.revokedAt, "Shop access grant revokedAt");

    if (Date.parse(grant.revokedAt) < Date.parse(grantedAt)) {
      throw new Error("Shop access grant revokedAt must not be before grantedAt.");
    }
  }

  if (status === "revoked" && grant.revokedAt === undefined) {
    throw new Error("Revoked shop access grants require revokedAt.");
  }

  return grant;
}

/**
 * Evaluates a request against all grants available for the customer.
 *
 * A CustomerId alone never authorizes access. The grant must match customer,
 * shop, tenant, purpose, status, and expiry.
 */
export function evaluateShopAccess(
  grants: readonly ShopAccessGrant[],
  request: ShopAccessRequest,
  now: Date = new Date(),
): ShopAccessDecision {
  const matching = grants.filter(
    (grant) =>
      grant.customerId === request.customerId &&
      grant.shopId === request.shopId &&
      grant.tenantId === request.tenantId,
  );

  if (matching.length === 0) {
    return { allowed: false, reason: "no_matching_grant" };
  }

  let sawRevoked = false;
  let sawExpired = false;

  for (const grant of matching) {
    if (grant.status === "revoked") {
      sawRevoked = true;
      continue;
    }

    if (
      grant.status === "expired" ||
      (grant.expiresAt !== undefined && Date.parse(grant.expiresAt) <= now.getTime())
    ) {
      sawExpired = true;
      continue;
    }

    if (!grant.purposes.includes(request.purpose)) {
      continue;
    }

    return { allowed: true };
  }

  if (sawRevoked) {
    return { allowed: false, reason: "revoked" };
  }

  if (sawExpired) {
    return { allowed: false, reason: "expired" };
  }

  return { allowed: false, reason: "purpose_not_granted" };
}
