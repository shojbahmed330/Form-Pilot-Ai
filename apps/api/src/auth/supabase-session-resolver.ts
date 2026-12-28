import { isUuid } from "@formpilot/shared/ids";
import { STAFF_ROLES, type StaffRole } from "@formpilot/shared/permissions";
import { normalizeSupabaseUrl, requireServiceRoleKey } from "../documents/supabase-rest.js";
import type { Principal } from "./principal.js";
import type { SessionResolver, SessionResolverRequest } from "./session.js";

export type SupabaseSessionResolverConfig = {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

const BEARER_PATTERN = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i;
const MAX_TOKEN_LENGTH = 8192;
const DEFAULT_TIMEOUT_MS = 10_000;

type OrganizationMemberRow = {
  id?: unknown;
  organization_id?: unknown;
  role?: unknown;
  status?: unknown;
};

type OrganizationRow = {
  id?: unknown;
  status?: unknown;
};

type CustomerAuthRow = {
  customer_id?: unknown;
};

type CustomerIdentityRow = {
  id?: unknown;
  status?: unknown;
};

type ShopCustomerLinkRow = {
  tenant_id?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) {
      return true;
    }
  }
  return false;
}

function readBearerToken(header: string | undefined): string | undefined {
  if (typeof header !== "string") {
    return undefined;
  }

  const match = BEARER_PATTERN.exec(header.trim());

  if (match === null) {
    return undefined;
  }

  const token = match[1] ?? "";

  if (
    token.length === 0 ||
    token.length > MAX_TOKEN_LENGTH ||
    /\s/.test(token) ||
    hasControlCharacter(token)
  ) {
    return undefined;
  }

  return token;
}

function parseJsonRecord(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && STAFF_ROLES.includes(value as StaffRole);
}

/**
 * Resolves a Supabase Auth access token to a staff or customer principal using
 * server-side service-role lookups. The user's bearer token is sent only to
 * Supabase Auth `/auth/v1/user`; the service-role key stays in headers and is
 * never included in URLs, result objects, or error messages.
 *
 * Fail-closed: any invalid token, unavailable service, suspended membership or
 * unlinked customer resolves to `null` (unauthenticated / forbidden upstream).
 */
export function createSupabaseSessionResolver(
  config: SupabaseSessionResolverConfig,
): SessionResolver {
  const baseUrl = normalizeSupabaseUrl(config.url);
  const serviceRoleKey = requireServiceRoleKey(config.serviceRoleKey);
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new Error("Supabase session resolver timeout is invalid.");
  }

  async function fetchJson(
    path: string,
    init: RequestInit & { userToken?: string },
  ): Promise<unknown> {
    const headers = new Headers(init.headers);
    headers.set("apikey", serviceRoleKey);
    headers.set(
      "Authorization",
      init.userToken === undefined ? `Bearer ${serviceRoleKey}` : `Bearer ${init.userToken}`,
    );
    headers.set("Accept", "application/json");

    try {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        return undefined;
      }

      return parseJsonRecord(await response.text());
    } catch {
      return undefined;
    }
  }

  return async function resolve(request: SessionResolverRequest): Promise<Principal | null> {
    const accessToken = readBearerToken(request.headers.authorization);

    if (accessToken === undefined) {
      return null;
    }

    const user = await fetchJson("/auth/v1/user", {
      method: "GET",
      userToken: accessToken,
    });

    if (!isRecord(user) || !isUuid(user.id)) {
      return null;
    }

    const authUserId = user.id;
    const encodedAuthUserId = encodeURIComponent(authUserId);

    const members = await fetchJson(
      `/rest/v1/organization_members?select=id,organization_id,role,status&auth_user_id=eq.${encodedAuthUserId}&status=eq.active&limit=1`,
      { method: "GET" },
    );

    if (Array.isArray(members) && members.length > 0) {
      const member = members[0] as OrganizationMemberRow;

      if (
        isRecord(member) &&
        isUuid(member.id) &&
        isUuid(member.organization_id) &&
        member.status === "active" &&
        isStaffRole(member.role)
      ) {
        const organizations = await fetchJson(
          `/rest/v1/organizations?select=id,status&id=eq.${encodeURIComponent(member.organization_id)}&status=eq.active&limit=1`,
          { method: "GET" },
        );

        if (Array.isArray(organizations) && organizations.length > 0) {
          const organization = organizations[0] as OrganizationRow;

          if (
            isRecord(organization) &&
            organization.id === member.organization_id &&
            organization.status === "active"
          ) {
            return {
              type: "staff",
              userId: authUserId,
              memberId: member.id,
              tenantId: member.organization_id,
              role: member.role,
            };
          }
        }
      }

      // An inactive organization/member must not silently fall through to a
      // customer identity for the same Auth user.
      return null;
    }

    const customerLinks = await fetchJson(
      `/rest/v1/customer_auth_identities?select=customer_id&auth_user_id=eq.${encodedAuthUserId}&limit=1`,
      { method: "GET" },
    );

    if (!Array.isArray(customerLinks) || customerLinks.length === 0) {
      return null;
    }

    const customerLink = customerLinks[0] as CustomerAuthRow;

    if (!isRecord(customerLink) || !isUuid(customerLink.customer_id)) {
      return null;
    }

    const customerId = customerLink.customer_id;

    const identities = await fetchJson(
      `/rest/v1/customer_identities?select=id,status&id=eq.${encodeURIComponent(customerId)}&status=eq.active&limit=1`,
      { method: "GET" },
    );

    if (!Array.isArray(identities) || identities.length === 0) {
      return null;
    }

    const identity = identities[0] as CustomerIdentityRow;

    if (!isRecord(identity) || identity.id !== customerId || identity.status !== "active") {
      return null;
    }

    const shops = await fetchJson(
      `/rest/v1/shop_customer_links?select=tenant_id&customer_id=eq.${encodeURIComponent(customerId)}&status=eq.active&order=created_at.asc&limit=1`,
      { method: "GET" },
    );

    if (!Array.isArray(shops)) {
      return null;
    }

    if (shops.length > 0) {
      const shop = shops[0] as ShopCustomerLinkRow;

      if (!isRecord(shop) || !isUuid(shop.tenant_id)) {
        return null;
      }

      return {
        type: "customer",
        userId: authUserId,
        tenantId: shop.tenant_id,
        customerId,
      };
    }

    // Global customers without a shop relationship still own their personal
    // vault; use the platform personal-vault organization as tenant context.
    const vaultOrganizationId = await fetchJson("/rest/v1/rpc/customer_vault_organization_id", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    if (!isUuid(vaultOrganizationId)) {
      return null;
    }

    return {
      type: "customer",
      userId: authUserId,
      tenantId: vaultOrganizationId,
      customerId,
    };
  };
}

/**
 * Server runtime loader: all-or-nothing Supabase configuration. Missing
 * configuration leaves session resolution unconfigured (no unauthenticated
 * fallback path), partially configured environment fails startup.
 */
export function loadSupabaseSessionResolver(
  env: Record<string, string | undefined>,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): SessionResolver | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";

  if (url.length === 0 && serviceRoleKey.length === 0) {
    return undefined;
  }

  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }

  return createSupabaseSessionResolver({
    url,
    serviceRoleKey,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
}
