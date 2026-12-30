# Global Website Registry (Dynamic Allowlist)

**Status:** Local implementation added 2026-12-20 in migration `20261215510000_global_website_registry.sql` (local-only; not included in the approved hosted migrations `20261215490000`/`20261215500000`). No real external-site automation was enabled.

## Purpose

Provide a country-independent, category-based, admin-managed allowlist for legitimate form-filling websites worldwide. New countries, categories, domains and explicit subdomains can be added through admin workflows without changing application code. Bangladesh is an initial priority, not a system limit.

## Data model

| Table | Purpose |
|---|---|
| `website_registry_categories` | Dynamic categories seeded with government, government jobs, private jobs, universities, schools/colleges, education boards, scholarships, immigration/visa, healthcare/insurance, business/professional and other. Admins can add more. |
| `website_registry_countries` | Country code (ISO alpha-2), name and region metadata; admins can upsert countries. Entries support any valid alpha-2 country code and region metadata. |
| `website_registry_entries` | Canonical domain (unique), category, country/region, display name, official HTTPS URL, status (`draft`/`in_review`/`approved`/`suspended`/`removed`), ownership verification evidence, HTTPS verification, ToS status (`unreviewed`/`approved`/`prohibited`), risk tier (`standard`/`high`), explicit confirmation requirement (always true), notes and review metadata. |
| `website_registry_hostnames` | Explicit hostnames belonging to an entry, each individually verified/approved (`pending`/`approved`/`suspended`/`removed`) with its own HTTPS verification. **No wildcard subdomain trust.** |
| `website_registry_requests` | Customer/staff requests to support additional websites, with review status/note. |
| `website_registry_audit_events` | Append-only audit events for entry creation/changes, verification/ToS/status changes, hostname changes, request review, and automation usage attempts (allowed/denied). |

## Default-deny rules

A hostname is allowed only when all are true:

1. Exact hostname matches an approved `website_registry_hostnames` row.
2. Hostname `https_verified=true` and belongs to the entry's canonical domain (hostname equals domain or is an explicit subdomain).
3. Entry status is `approved`.
4. Entry `ownership_verified=true` and `https_verified=true`.
5. Entry `tos_status='approved'`.
6. Entry always requires explicit user confirmation before final submission, payment, OTP-related actions, or legally significant declarations.

No wildcard matching is performed; an unlisted subdomain remains denied even if the canonical domain is approved. `website_registry_is_host_allowed(hostname)` implements the rule in SQL, `evaluateWebsiteHostnameAllowlist(...)` mirrors it in shared TypeScript, and `website_registry_record_usage(...)` logs allowed/denied usage attempts. Live orchestrator discovery calls this usage RPC with `purpose='site_discovery'` and fails closed with `website_not_allowlisted` when denied.

## Admin workflow (Owner/Admin only via RPCs)

- `staff_website_registry_upsert_entry(...)` creates/updates an entry and optional explicit hostnames. New entries start `draft` or `in_review`; they cannot be approved from this RPC.
- `staff_website_registry_upsert_hostname(...)` adds/updates an explicit hostname and HTTPS verification; hostnames start `pending`.
- `staff_website_registry_set_hostname_status(...)` approves/suspends/removes a hostname; approval requires `https_verified=true`.
- `staff_website_registry_set_entry_status(...)` sets status; approving requires ownership+HTTPS verified, ToS approved, and at least one approved verified hostname.
- `staff_website_registry_upsert_country(...)` / `staff_website_registry_upsert_category(...)` manage metadata.
- `staff_website_registry_review_request(...)` reviews website support requests.
- Customers submit requests via `customer_website_registry_request(...)` (portal Support page); staff via `staff_website_registry_request(...)`.
- Direct table writes are revoked; staff have read RLS (Owner/Admin can read audit events); customers can read their own requests.

## Staff & customer UX

- Website approval is chat-driven: Platform Super Admin sends `site approve <url/domain>` (or natural language such as "Please approve this site for apply www.ru.ac.bd" / "ei site approve koro www.ru.ac.bd"). The API checks real public HTTPS reachability, then creates/updates the registry entry and approves both the bare domain and `www.` hostname through the existing reasoned RPCs (HTTPS/ownership/ToS attested by the Super Admin, audit logged), covering all paths under those hostnames. Staff can still use `site check <url>` and `site request <url> [reason]` in chat; the standalone `/app/website-registry` page and nav item were removed (old URL opens Chat).
- Customer portal `/portal/support` includes a "Request support for a website" form backed by the customer RPC.

## Initial Bangladesh seed entries

The migration seeds **23 Bangladesh entries / 39 explicit hostnames** verified on 2026-12-20 for HTTPS reachability and official-source ownership review (National Portal, BPSC, Teletalk Alljobs, Bdjobs, education boards/results, DSHE/SHED/BANBEIS, and verified public/private university portals from official sources such as UGC listings).

All seeded entries intentionally remain **`in_review` with `tos_status='unreviewed'` and `pending` hostnames**, so default-deny blocks automation until the Platform Super Admin approves the entry and hostnames (normally from chat with `site approve <url>`). Notes record observed anti-bot/challenge behavior on some education-board sites; challenges must never be bypassed (human handoff only).

Domains that failed TLS/hostname checks during this verification (for example some `www.` variants with incomplete certificate chains or timeouts) were not seeded as verified; administrators can add them after re-verification through the same dynamic registry. ToS/legal review for every website remains a human decision; seeding is preparation, not approval for unrestricted automation.
