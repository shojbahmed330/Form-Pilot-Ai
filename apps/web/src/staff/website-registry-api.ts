import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { StaffDataError } from "./api";

export type StaffWebsiteRegistryCategory = {
  key: string;
  name: string;
  description: string | null;
  sortOrder: number;
  active: boolean;
};

export type StaffWebsiteRegistryCountry = {
  code: string;
  name: string;
  region: string | null;
  active: boolean;
};

export type StaffWebsiteRegistryHostname = {
  id: string;
  entryId: string;
  hostname: string;
  isPrimary: boolean;
  httpsVerified: boolean;
  status: string;
  approvedAt: string | null;
  createdAt: string;
};

export type StaffWebsiteRegistryEntry = {
  id: string;
  canonicalDomain: string;
  categoryKey: string;
  countryCode: string;
  region: string | null;
  displayName: string;
  officialUrl: string;
  description: string | null;
  status: string;
  ownershipVerified: boolean;
  ownershipVerificationMethod: string | null;
  ownershipEvidenceUrl: string | null;
  httpsVerified: boolean;
  tosStatus: string;
  tosUrl: string | null;
  riskTier: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  hostnames: StaffWebsiteRegistryHostname[];
};

export type StaffWebsiteRegistryRequest = {
  id: string;
  requestedDomain: string;
  requestedUrl: string | null;
  categoryKey: string | null;
  countryCode: string | null;
  reason: string;
  status: string;
  reviewNote: string | null;
  createdAt: string;
};

export type StaffWebsiteRegistrySnapshot = {
  categories: StaffWebsiteRegistryCategory[];
  countries: StaffWebsiteRegistryCountry[];
  entries: StaffWebsiteRegistryEntry[];
  requests: StaffWebsiteRegistryRequest[];
};

export type PlatformSuperAdminContext = {
  isSuperAdmin: boolean;
  authUserId: string | null;
  displayName: string | null;
};

export type BusinessWebsiteApproval = {
  id: string;
  organizationId: string;
  websiteEntryId: string;
  status: string;
  approvedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  notes: string | null;
};

export type OrganizationMemberPermissionRecord = {
  id: string;
  memberId: string;
  permission: string;
  status: string;
  grantedAt: string;
  revokedAt: string | null;
};

export const WEBSITE_PERMISSION_KEYS = ["website.request", "website.business_approve"] as const;
export type WebsitePermissionKey = (typeof WEBSITE_PERMISSION_KEYS)[number];

export type UpsertWebsiteRegistryEntryInput = {
  entryId?: string;
  canonicalDomain: string;
  categoryKey: string;
  countryCode: string;
  region?: string;
  displayName: string;
  officialUrl: string;
  description?: string;
  ownershipVerified: boolean;
  ownershipVerificationMethod?: string;
  ownershipEvidenceUrl?: string;
  httpsVerified: boolean;
  tosStatus: "unreviewed" | "approved" | "prohibited";
  tosUrl?: string;
  riskTier: "standard" | "high";
  notes?: string;
  hostnames?: string[];
};

function requireClient(): SupabaseClient {
  if (supabase === null) {
    throw new StaffDataError("Supabase is not configured for this environment.");
  }
  return supabase;
}

function registryError(message: string, fallback: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("website_registry_super_admin_required")) {
    return "Only the platform Super Admin can manage the Global Website Registry.";
  }
  if (normalized.includes("website_registry_not_globally_eligible")) {
    return "This website is not globally approved yet. Platform Super Admin review is required first.";
  }
  if (normalized.includes("website_business_permission_required")) {
    return "Your Business role or delegated permission does not allow this website action.";
  }
  if (normalized.includes("website_business_owner_required")) {
    return "Only the Business Owner can grant or revoke staff permissions.";
  }
  if (normalized.includes("website_registry_admin_required")) {
    return "Only the platform Super Admin can manage the Global Website Registry.";
  }
  if (normalized.includes("website_registry_domain_invalid")) {
    return "Enter a valid lowercase domain, for example example.gov.bd.";
  }
  if (normalized.includes("website_registry_url_outside_domain")) {
    return "The official URL must use HTTPS and belong to the entry domain.";
  }
  if (normalized.includes("website_registry_hostname_outside_domain")) {
    return "Hostnames must equal the canonical domain or be an explicit subdomain of it.";
  }
  if (normalized.includes("website_registry_verification_incomplete")) {
    return "Ownership, HTTPS, ToS approval and an approved hostname are required before approval.";
  }
  if (normalized.includes("website_registry_approved_hostname_required")) {
    return "Approve at least one verified hostname before approving the website entry.";
  }
  if (normalized.includes("website_registry_https_required")) {
    return "HTTPS must be verified before a hostname can be approved.";
  }
  if (normalized.includes("website_registry_")) {
    return "The website registry request was rejected. Check the values and try again.";
  }
  return fallback;
}

export async function loadPlatformSuperAdminContext(): Promise<PlatformSuperAdminContext> {
  const client = requireClient();
  const { data, error } = await client.rpc("platform_current_super_admin");
  if (error !== null || data === null) {
    throw new StaffDataError("We could not verify platform governance access.");
  }
  const record = data as Record<string, unknown>;
  return {
    isSuperAdmin: record.is_super_admin === true,
    authUserId: typeof record.auth_user_id === "string" ? record.auth_user_id : null,
    displayName: typeof record.display_name === "string" ? record.display_name : null,
  };
}

export async function loadBusinessWebsiteAccess(organizationId: string): Promise<{
  approvals: BusinessWebsiteApproval[];
  permissions: OrganizationMemberPermissionRecord[];
}> {
  const client = requireClient();
  const [approvalsResult, permissionsResult] = await Promise.all([
    client
      .from("business_website_approvals")
      .select(
        "id,organization_id,website_entry_id,status,approved_at,expires_at,revoked_at,revoked_reason,notes",
      )
      .eq("organization_id", organizationId),
    client
      .from("organization_member_permissions")
      .select("id,member_id,permission,status,granted_at,revoked_at")
      .eq("organization_id", organizationId),
  ]);
  if (
    approvalsResult.error !== null ||
    approvalsResult.data === null ||
    permissionsResult.error !== null ||
    permissionsResult.data === null
  ) {
    throw new StaffDataError("We could not load Business website approvals.");
  }
  return {
    approvals: approvalsResult.data.map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      websiteEntryId: row.website_entry_id,
      status: row.status,
      approvedAt: row.approved_at ?? null,
      expiresAt: row.expires_at ?? null,
      revokedAt: row.revoked_at ?? null,
      revokedReason: row.revoked_reason ?? null,
      notes: row.notes ?? null,
    })),
    permissions: permissionsResult.data.map((row) => ({
      id: row.id,
      memberId: row.member_id,
      permission: row.permission,
      status: row.status,
      grantedAt: row.granted_at,
      revokedAt: row.revoked_at ?? null,
    })),
  };
}

export async function approveBusinessWebsite(
  websiteEntryId: string,
  notes?: string,
  expiresAt?: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_business_website_approve", {
    p_website_entry_id: websiteEntryId,
    p_notes: notes?.trim() || null,
    p_expires_at: expiresAt ?? null,
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(
        error.message,
        "We could not approve this website for your Business. Global Super Admin approval is still required.",
      ),
    );
  }
}

export async function revokeBusinessWebsite(websiteEntryId: string, reason: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_business_website_revoke", {
    p_website_entry_id: websiteEntryId,
    p_reason: reason.trim(),
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(error.message, "We could not revoke Business approval."),
    );
  }
}

export async function grantOrganizationWebsitePermission(
  memberId: string,
  permission: WebsitePermissionKey,
  reason?: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_organization_permission_grant", {
    p_member_id: memberId,
    p_permission: permission,
    p_reason: reason?.trim() || null,
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(
        error.message,
        "We could not delegate this permission. Only the Business Owner can delegate.",
      ),
    );
  }
}

export async function revokeOrganizationWebsitePermission(
  memberId: string,
  permission: WebsitePermissionKey,
  reason?: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_organization_permission_revoke", {
    p_member_id: memberId,
    p_permission: permission,
    p_reason: reason?.trim() || null,
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(error.message, "We could not revoke this delegated permission."),
    );
  }
}

export async function loadStaffWebsiteRegistry(): Promise<StaffWebsiteRegistrySnapshot> {
  const client = requireClient();
  const [categories, countries, entries, hostnames, requests] = await Promise.all([
    client
      .from("website_registry_categories")
      .select("key,name,description,sort_order,active")
      .order("sort_order", { ascending: true }),
    client
      .from("website_registry_countries")
      .select("code,name,region,active")
      .order("name", { ascending: true }),
    client
      .from("website_registry_entries")
      .select(
        "id,canonical_domain,category_key,country_code,region,display_name,official_url,description,status,ownership_verified,ownership_verification_method,ownership_evidence_url,https_verified,tos_status,tos_url,risk_tier,notes,created_at,updated_at",
      )
      .order("display_name", { ascending: true }),
    client
      .from("website_registry_hostnames")
      .select("id,entry_id,hostname,is_primary,https_verified,status,approved_at,created_at")
      .order("is_primary", { ascending: false })
      .order("hostname", { ascending: true }),
    client
      .from("website_registry_requests")
      .select(
        "id,requested_domain,requested_url,category_key,country_code,reason,status,review_note,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  if (
    categories.error !== null ||
    categories.data === null ||
    countries.error !== null ||
    countries.data === null ||
    entries.error !== null ||
    entries.data === null ||
    hostnames.error !== null ||
    hostnames.data === null ||
    requests.error !== null ||
    requests.data === null
  ) {
    throw new StaffDataError("We could not load the Global Website Registry. Please try again.");
  }

  const hostnamesByEntry = new Map<string, StaffWebsiteRegistryHostname[]>();
  for (const row of hostnames.data) {
    const mapped: StaffWebsiteRegistryHostname = {
      id: row.id,
      entryId: row.entry_id,
      hostname: row.hostname,
      isPrimary: row.is_primary,
      httpsVerified: row.https_verified,
      status: row.status,
      approvedAt: row.approved_at ?? null,
      createdAt: row.created_at,
    };
    const existing = hostnamesByEntry.get(row.entry_id) ?? [];
    existing.push(mapped);
    hostnamesByEntry.set(row.entry_id, existing);
  }

  return {
    categories: categories.data.map((row) => ({
      key: row.key,
      name: row.name,
      description: row.description ?? null,
      sortOrder: row.sort_order,
      active: row.active,
    })),
    countries: countries.data.map((row) => ({
      code: row.code,
      name: row.name,
      region: row.region ?? null,
      active: row.active,
    })),
    entries: entries.data.map((row) => ({
      id: row.id,
      canonicalDomain: row.canonical_domain,
      categoryKey: row.category_key,
      countryCode: row.country_code,
      region: row.region ?? null,
      displayName: row.display_name,
      officialUrl: row.official_url,
      description: row.description ?? null,
      status: row.status,
      ownershipVerified: row.ownership_verified,
      ownershipVerificationMethod: row.ownership_verification_method ?? null,
      ownershipEvidenceUrl: row.ownership_evidence_url ?? null,
      httpsVerified: row.https_verified,
      tosStatus: row.tos_status,
      tosUrl: row.tos_url ?? null,
      riskTier: row.risk_tier,
      notes: row.notes ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      hostnames: hostnamesByEntry.get(row.id) ?? [],
    })),
    requests: requests.data.map((row) => ({
      id: row.id,
      requestedDomain: row.requested_domain,
      requestedUrl: row.requested_url ?? null,
      categoryKey: row.category_key ?? null,
      countryCode: row.country_code ?? null,
      reason: row.reason,
      status: row.status,
      reviewNote: row.review_note ?? null,
      createdAt: row.created_at,
    })),
  };
}

export async function upsertStaffWebsiteRegistryEntry(
  input: UpsertWebsiteRegistryEntryInput,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_website_registry_upsert_entry", {
    p_entry_id: input.entryId ?? null,
    p_canonical_domain: input.canonicalDomain,
    p_category_key: input.categoryKey,
    p_country_code: input.countryCode,
    p_region: input.region ?? null,
    p_display_name: input.displayName,
    p_official_url: input.officialUrl,
    p_description: input.description ?? null,
    p_ownership_verified: input.ownershipVerified,
    p_ownership_verification_method: input.ownershipVerificationMethod ?? null,
    p_ownership_evidence_url: input.ownershipEvidenceUrl ?? null,
    p_https_verified: input.httpsVerified,
    p_tos_status: input.tosStatus,
    p_tos_url: input.tosUrl ?? null,
    p_risk_tier: input.riskTier,
    p_notes: input.notes ?? null,
    p_hostnames: input.hostnames ?? null,
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(error.message, "We could not save the website registry entry."),
    );
  }
}

export async function setStaffWebsiteRegistryEntryStatus(
  entryId: string,
  status: "draft" | "in_review" | "approved" | "suspended" | "removed",
  reason: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_website_registry_set_entry_status_reasoned", {
    p_entry_id: entryId,
    p_status: status,
    p_reason: reason.trim(),
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(error.message, "We could not update the website registry entry status."),
    );
  }
}

export async function upsertStaffWebsiteRegistryHostname(
  entryId: string,
  hostname: string,
  httpsVerified: boolean,
  isPrimary = false,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_website_registry_upsert_hostname", {
    p_entry_id: entryId,
    p_hostname: hostname,
    p_https_verified: httpsVerified,
    p_is_primary: isPrimary,
  });
  if (error !== null) {
    throw new StaffDataError(registryError(error.message, "We could not save the hostname rule."));
  }
}

export async function setStaffWebsiteRegistryHostnameStatus(
  hostnameId: string,
  status: "pending" | "approved" | "suspended" | "removed",
  reason: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_website_registry_set_hostname_status_reasoned", {
    p_hostname_id: hostnameId,
    p_status: status,
    p_reason: reason.trim(),
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(error.message, "We could not update the hostname status."),
    );
  }
}

export async function reviewStaffWebsiteRegistryRequest(
  requestId: string,
  status: "pending" | "approved" | "rejected" | "duplicate",
  note: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_website_registry_review_request", {
    p_request_id: requestId,
    p_status: status,
    p_note: note.trim(),
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(error.message, "We could not review the website support request."),
    );
  }
}

export async function requestStaffWebsiteSupport(input: {
  domain: string;
  url?: string;
  categoryKey?: string;
  countryCode?: string;
  reason: string;
}): Promise<void> {
  const client = requireClient();
  const { data, error } = await client.rpc("staff_website_registry_request", {
    p_domain: input.domain,
    p_url: input.url ?? null,
    p_category_key: input.categoryKey ?? null,
    p_country_code: input.countryCode ?? null,
    p_reason: input.reason,
  });
  if (error !== null) {
    throw new StaffDataError(
      registryError(error.message, "We could not submit the website support request."),
    );
  }
  const record = data as Record<string, unknown> | null;
  if (record === null || record.ok !== true) {
    throw new StaffDataError(
      registryError(
        typeof record?.reason === "string" ? record.reason : "",
        "We could not submit the website support request.",
      ),
    );
  }
}
