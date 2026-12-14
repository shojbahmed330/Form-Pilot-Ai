# Customer Identity and Profile Schema — Phase 2 Task 2.1

**Status:** Local migration applied and verified against a disposable PostgreSQL 17.12/Supabase stack; hosted Supabase remains untouched.

**Date:** 2026-12-13

**Scope:** Permanent customer identity, tenant/shop customer links, reusable profile versions/fields, and supporting shop-access grants.

> This schema is local-only. It has not been applied to hosted Supabase. The 2026-12-14 owner record approves the seven-day account deletion requirement but does not approve U-08, U-25, U-33, or a legal-hold override; see `../architecture/customer-document-vault-owner-decisions.md`.

## 1. Migration files

- `supabase/migrations/20261213120000_customer_identity_profile.sql`
- `supabase/migrations/20261213120100_customer_identity_profile_rls.sql`
- `supabase/tests/customer_identity_profile_rls.sql` (executable disposable-database test plan; not executed)

## 2. Tables

### `customer_identities`

- Permanent, shop-independent `id` (the Customer ID).
- Status: `active`, `suspended`, `closed`.
- No `tenant_id` or `shop_id`.
- Created/updated timestamps with an update trigger.

### `shop_customer_links`

- Tenant/shop-scoped link to a permanent customer.
- `customer_id` FK to `customer_identities(id)`.
- `tenant_id`, `shop_id`.
- Unique `(tenant_id, shop_id, customer_id)` — one link per customer per shop.
- Unique `(customer_id, id)` for composite profile provenance.
- `tenant_id`/`shop_id` foreign keys to organizations/shops are deferred to the organization/shop slice.

### `shop_access_grants` (supporting table)

- Purpose-specific, revocable authorization for one customer/shop/tenant.
- Composite FK to `shop_customer_links(tenant_id, shop_id, customer_id)`.
- Allowlisted purposes: `profile.read`, `profile.write`, `documents.read`, `documents.write`, `applications.manage`.
- Rejects empty or duplicate purposes, expiry before grant, and revoked status without `revoked_at`.

### `customer_profile_versions`

- Customer-global, append-only version rows.
- Unique `(customer_id, version)`.
- Optional `created_by_shop_customer_link_id`; composite FK `(customer_id, link_id)` prevents a version from referencing another customer's shop link.
- Composite self-FK `(customer_id, supersedes_version_id)` keeps correction chains within one permanent customer.
- Status: `draft`, `verified`, `superseded`.
- Created/updated timestamps with an update trigger.

### `customer_profile_fields`

- Versioned fields linked by `(customer_id, profile_version_id)` to the profile version.
- Unique `(profile_version_id, field_name)` rejects duplicate fields within one version.
- Source/status allowlists match the Gate 5A contract.
- `source_document_id` has no FK yet because document-vault persistence is outside this task.

## 3. Tenant and cross-shop isolation

- A Customer ID alone is not authorization.
- `shop_customer_links` is tenant/shop scoped; a profile version is global to the customer but only accessible through RLS using an active shop grant.
- `shop_access_grants` must reference an existing shop/customer link; this prevents a grant for a nonexistent or cross-shop relationship.
- Profile versions can reference only a shop link belonging to the same permanent customer.
- Profile fields must reference a profile version belonging to the same customer.
- RLS policies are authored as select-only:
  - Customer may read own identity, links, grants, profile versions, and fields.
  - Staff may read only within their tenant/shop and only with an active `profile.read` grant.
  - Staff can read grants for their own tenant/shop.
- No authenticated insert/update/delete policies exist in this slice; writes remain service-role/trusted-API only.
- RLS is enabled on all five tables.

## 4. RLS verification status

**Authored but not verified.** The Docker daemon is not running, the Supabase CLI is not installed, and `psql` is unavailable. No disposable local database was available. The SQL test plan exists but was not executed.

Planned test coverage:

- Tenant A sees its authorized link.
- Tenant A cannot see Tenant B's link.
- A Customer ID alone does not grant shop access.
- An unauthorized shop cannot read another shop's profile.
- An authorized staff request sees the profile.
- Customer can see own identity/profile.
- Cross-customer profile-version link references fail.
- Invalid identity/link/grant relationships fail.
- Duplicate profile field names fail.

## 5. Unresolved dependencies

- **U-07:** the seven-day account deletion requirement is approved (2026-12-14); legal-hold override and backup-erasure guarantees remain unresolved.
- **U-08:** legal-role fields and DPA/jurisdiction constraints are not decided.
- **U-25:** residency/region fields are not decided.
- **U-33:** service agreement/document-storage basis is not decided.
- Organization/shop tables and their FKs are deferred to the organization/shop workstream.
- Document-vault and QR persistence are outside this task.
- Customer portal identity mapping, API routes, and production authentication are outside this task.

## 6. Inside/outside scope

Implemented locally:

- SQL table/constraint/index scaffold.
- Supporting grant table.
- RLS policy SQL.
- RLS disposable-database test plan.
- Documentation.

Not implemented:

- Applied migrations or verified RLS.
- Organization/shop tables and FKs.
- Customer portal auth or session mapping.
- API endpoints or service-layer writes.
- Document vault, QR token issuance, AI/browser execution, or production data.
- Hosted Supabase resources or credentials.
