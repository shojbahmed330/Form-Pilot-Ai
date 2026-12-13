import {
  asCustomerId,
  asCustomerLinkId,
  asShopId,
  asTenantId,
  type CustomerId,
  type CustomerLinkId,
  type ShopId,
  type TenantId,
} from "./domain-ids.js";
import { requireEnum, requireIsoDate, requireRecord, requireString } from "./domain-validation.js";

export const CUSTOMER_IDENTITY_STATUSES = ["active", "suspended", "closed"] as const;
export type CustomerIdentityStatus = (typeof CUSTOMER_IDENTITY_STATUSES)[number];

export const SHOP_CUSTOMER_LINK_STATUSES = ["active", "suspended", "closed"] as const;
export type ShopCustomerLinkStatus = (typeof SHOP_CUSTOMER_LINK_STATUSES)[number];

/**
 * Permanent, shop-independent customer identity.
 *
 * A CustomerId identifies a person/customer across participating shops. It is
 * never an authorization credential; shop access requires an explicit grant.
 */
export type CustomerIdentity = {
  customerId: CustomerId;
  status: CustomerIdentityStatus;
  createdAt: string;
  updatedAt: string;
};

/**
 * Tenant-scoped link between a permanent customer and one shop.
 */
export type ShopCustomerLink = {
  linkId: CustomerLinkId;
  customerId: CustomerId;
  shopId: ShopId;
  tenantId: TenantId;
  localCustomerNumber?: string;
  status: ShopCustomerLinkStatus;
  createdAt: string;
  updatedAt: string;
};

export function validateCustomerIdentity(input: unknown): CustomerIdentity {
  const record = requireRecord(input, "Customer identity");
  const customerId = asCustomerId(requireString(record.customerId, "Customer ID"));

  return {
    customerId,
    status: requireEnum(record.status, CUSTOMER_IDENTITY_STATUSES, "Customer identity status"),
    createdAt: requireIsoDate(record.createdAt, "Customer identity createdAt"),
    updatedAt: requireIsoDate(record.updatedAt, "Customer identity updatedAt"),
  };
}

export function validateShopCustomerLink(input: unknown): ShopCustomerLink {
  const record = requireRecord(input, "Shop customer link");
  const link: ShopCustomerLink = {
    linkId: asCustomerLinkId(requireString(record.linkId, "Customer link ID")),
    customerId: asCustomerId(requireString(record.customerId, "Customer ID")),
    shopId: asShopId(requireString(record.shopId, "Shop ID")),
    tenantId: asTenantId(requireString(record.tenantId, "Tenant ID")),
    status: requireEnum(record.status, SHOP_CUSTOMER_LINK_STATUSES, "Shop customer link status"),
    createdAt: requireIsoDate(record.createdAt, "Shop customer link createdAt"),
    updatedAt: requireIsoDate(record.updatedAt, "Shop customer link updatedAt"),
  };

  if (record.localCustomerNumber !== undefined) {
    link.localCustomerNumber = requireString(record.localCustomerNumber, "Local customer number");
  }

  return link;
}
