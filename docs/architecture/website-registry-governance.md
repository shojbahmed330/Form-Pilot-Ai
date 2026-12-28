# Website Registry governance hierarchy (Owner Decision #3)

**Status:** Implemented locally; migration `20261215520000_website_registry_governance.sql` (plus `20261215530000` and `20261215550000`) is **not hosted-approved**. Local rollback SQL suite `supabase/tests/global_website_registry.sql` passes.

## Roles

- **Platform Super Admin** (`public.platform_super_admins`, bootstrapped/revoked only via service-role RPCs `platform_super_admin_grant`/`platform_super_admin_revoke`) has global platform authority over the Global Website Registry. It is separate from any Business membership; being an organization `owner` never grants Super Admin authority.
- **Business Owner** (`organization_members.role = 'owner'`) controls only their own business. Business Owners may approve/revoke use of globally eligible websites for their own business and may grant/revoke delegated staff permissions (`website.request`, `website.business_approve`).
- **Business Admin/Operator** are staff delegated by the Business Owner and can perform website actions only when an active `organization_member_permissions` grant exists. Reviewer roles have no website mutation authority.

## Two-layer approval

1. **Global layer (Layer A)** — `website_registry_entries` / `website_registry_hostnames`; only `app.is_platform_super_admin()` can create/update entries, verify ownership/HTTPS/ToS, approve/suspend/remove entries or hostnames, manage categories/countries, and review support requests. All seeded entries remain `in_review`, ToS `unreviewed`, hostnames `pending`; exact hostname matching only (no wildcard subdomains).
2. **Business layer (Layer B)** — `public.business_website_approvals` stores a separate active/revoked/suspended approval per `(organization_id, website_entry_id)`. Business approval requires the website to be globally eligible (`status = approved`, ownership/HTTPS verified, ToS approved, at least one approved HTTPS-verified hostname). `staff_business_website_approve`/`revoke` enforce owner or owner-delegated permission and business scoping.

`public.business_website_is_host_allowed(organization_id, hostname)` requires **both** global approval for the exact hostname and an active, non-revoked, unexpired business approval for that business. Revocation or suspension at either layer immediately blocks automation. `website_registry_record_usage` writes allow/deny usage audit rows with business ID, hostname, purpose, job/tenant metadata.

## Audit

`website_registry_audit_events` records actor auth user ID, actor role (`super_admin`, owner, delegated staff roles), actor member ID, business ID, website entry/hostname, action, timestamp and reason. Reasoned RPCs (`staff_website_registry_set_entry_status_reasoned`, `staff_website_registry_set_hostname_status_reasoned`) require a 1–500 character reason and fail closed when missing; business approvals/revocations and permission grant/revoke record reason and business ID. Requests/rejections record reviewer notes as the audit reason.

## UI

- `apps/web/src/staff/WebsiteRegistryPanel.tsx` renders the global registry management view only when `platform_current_super_admin().is_super_admin === true`; it requires a decision reason for every global status/hostname action.
- Non-Super-Admin staff are routed to `BusinessWebsiteAccessPanel`: business approvals only for globally eligible sites, pending-global list, website support requests (requires delegated `website.request` for admin/operator), and Owner-only permission delegation.
- Portal `/portal/support` allows customers to request website review without granting automation.

## Initial launch categories and builder-only additions
- Initial category scope (Owner decision 2026-12-27): universities, bank job circulars (`bank_jobs`), BDJobs (`private_jobs`), and passport/e-passport services (`passport_services`).
- Only the builder's platform Super Admin account adds/approves global website entries, hostnames, and categories; business Owners/Admins cannot add global sites.

## Remaining owner actions
- Bootstrap the real platform Super Admin auth user via service-role `platform_super_admin_grant` when deploying; never grant it via UI.
- Complete human/legal ownership, HTTPS, ToS and hostname review for each site before any live automation.
- Hosted migration apply requires separate explicit approval of the exact migration filenames and project.
