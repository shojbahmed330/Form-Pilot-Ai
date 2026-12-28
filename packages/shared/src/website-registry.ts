export const WEBSITE_REGISTRY_STATUSES = [
  "draft",
  "in_review",
  "approved",
  "suspended",
  "removed",
] as const;
export type WebsiteRegistryStatus = (typeof WEBSITE_REGISTRY_STATUSES)[number];

export const WEBSITE_REGISTRY_HOSTNAME_STATUSES = [
  "pending",
  "approved",
  "suspended",
  "removed",
] as const;
export type WebsiteRegistryHostnameStatus = (typeof WEBSITE_REGISTRY_HOSTNAME_STATUSES)[number];

export const WEBSITE_REGISTRY_TOS_STATUSES = ["unreviewed", "approved", "prohibited"] as const;
export type WebsiteRegistryTosStatus = (typeof WEBSITE_REGISTRY_TOS_STATUSES)[number];

export const WEBSITE_REGISTRY_RISK_TIERS = ["standard", "high"] as const;
export type WebsiteRegistryRiskTier = (typeof WEBSITE_REGISTRY_RISK_TIERS)[number];

export const WEBSITE_REGISTRY_REQUEST_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "duplicate",
] as const;
export type WebsiteRegistryRequestStatus = (typeof WEBSITE_REGISTRY_REQUEST_STATUSES)[number];

export const WEBSITE_REGISTRY_DEFAULT_CATEGORIES = [
  { key: "government", name: "Government Websites" },
  { key: "passport_services", name: "Passport and E-Passport Services" },
  { key: "government_jobs", name: "Government Job Portals" },
  { key: "bank_jobs", name: "Bank Job Circulars" },
  { key: "private_jobs", name: "Private Job Portals" },
  { key: "universities", name: "Public and Private Universities" },
  { key: "schools_colleges", name: "Schools and Colleges" },
  { key: "education_boards", name: "Education Boards" },
  { key: "scholarships", name: "Scholarship and Fellowship Websites" },
  { key: "immigration_visa", name: "Immigration and Visa Application Portals" },
  { key: "healthcare_insurance", name: "Healthcare and Insurance Registration" },
  { key: "business_professional", name: "Business and Professional Registration" },
  { key: "other", name: "Other Verified Websites" },
] as const;

export type WebsiteRegistryEntryLike = {
  canonicalDomain: string;
  status: WebsiteRegistryStatus;
  ownershipVerified: boolean;
  httpsVerified: boolean;
  tosStatus: WebsiteRegistryTosStatus;
  hostnames: ReadonlyArray<{
    hostname: string;
    status: WebsiteRegistryHostnameStatus;
    httpsVerified: boolean;
  }>;
};

const DOMAIN_PATTERN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const CATEGORY_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;

export function normalizeWebsiteHostname(value: string): string {
  return value.trim().toLowerCase().replace(/\.+$/, "");
}

export function isValidWebsiteDomain(value: string): boolean {
  return DOMAIN_PATTERN.test(normalizeWebsiteHostname(value));
}

export function isValidWebsiteHostname(value: string): boolean {
  return DOMAIN_PATTERN.test(normalizeWebsiteHostname(value));
}

export function isValidCountryCode(value: string): boolean {
  return COUNTRY_CODE_PATTERN.test(value.trim().toUpperCase());
}

export function isValidCategoryKey(value: string): boolean {
  return CATEGORY_KEY_PATTERN.test(value.trim());
}

export function hostnameBelongsToDomain(hostname: string, canonicalDomain: string): boolean {
  const host = normalizeWebsiteHostname(hostname);
  const domain = normalizeWebsiteHostname(canonicalDomain);
  return host === domain || host.endsWith(`.${domain}`);
}

export function validateOfficialHttpsUrl(
  url: string,
  canonicalDomain: string,
): {
  ok: boolean;
  hostname?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return { ok: false };
  }
  if (parsed.protocol !== "https:" || parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false };
  }
  const hostname = normalizeWebsiteHostname(parsed.hostname);
  if (!isValidWebsiteHostname(hostname) || !hostnameBelongsToDomain(hostname, canonicalDomain)) {
    return { ok: false };
  }
  return { ok: true, hostname };
}

/**
 * Default-deny allowlist evaluation. Hostnames are matched exactly; no
 * wildcard or automatic subdomain trust is applied.
 */
export function evaluateWebsiteHostnameAllowlist(
  hostname: string,
  entries: readonly WebsiteRegistryEntryLike[],
): { allowed: boolean; reason: string; entry?: WebsiteRegistryEntryLike } {
  const normalized = normalizeWebsiteHostname(hostname);
  if (!isValidWebsiteHostname(normalized)) {
    return { allowed: false, reason: "invalid_hostname" };
  }

  for (const entry of entries) {
    const domain = normalizeWebsiteHostname(entry.canonicalDomain);
    if (!hostnameBelongsToDomain(normalized, domain)) continue;
    if (entry.status !== "approved") continue;
    if (!entry.ownershipVerified) continue;
    if (!entry.httpsVerified) continue;
    if (entry.tosStatus !== "approved") continue;
    const host = entry.hostnames.find(
      (candidate) => normalizeWebsiteHostname(candidate.hostname) === normalized,
    );
    if (host === undefined) continue;
    if (host.status !== "approved" || !host.httpsVerified) continue;
    return { allowed: true, reason: "allowed", entry };
  }

  return { allowed: false, reason: "not_allowlisted" };
}
