# Phase 2 Implementation Plan — Data Foundation and Customer Identity Persistence

**Status:** Proposed. Phase 2 is not fully authorized. Task 2.1 and the customer deletion lifecycle are applied and tested on a disposable local Supabase/PostgreSQL stack; hosted Supabase is untouched. Physical deletion from managed backups is not guaranteed within seven days.

**Date:** 2026-12-13

**Prerequisite:** Phase 1 human acceptance plus the U-07, U-08, U-25, and U-33 decisions recorded by the owner.

This plan uses workstreams, not artificial extra gates. It covers the database, identity, profile, vault, isolation, RLS, audit, and consent foundation needed by later product modules.

## 1. Purpose

Turn the Gate 5A shared contracts into durable PostgreSQL/Supabase structures and trusted API boundaries without activating production execution or inventing unresolved legal decisions.

## 2. Principles

- PostgreSQL is the durable authority; API authorization and RLS are both required.
- `CustomerId` is permanent and shop-independent; shop access is a separate grant.
- Tenant/shop isolation is enforced with explicit keys, composite foreign keys, and RLS.
- Reusable vault documents are separate from application-temporary files.
- Audit and consent evidence are append-only and never rewritten.
- No production migrations, cloud resources, credentials, AI/browser execution, or deployment in this phase without separate approval.

## 3. Workstreams

### 2.1 Migration and schema foundation

**Deliverables:**

- Local migration scaffold and naming/rollback conventions.
- `customer_identities` (global, shop-independent).
- `shop_customer_links` (tenant/shop-scoped link to the global identity; no duplicate identity).
- `customer_profile_versions` and `customer_profile_fields` with append-only versioning.
- Migration tests against a disposable local database.

**Dependencies:** Phase 1 acceptance; U-08 for legal-role fields; U-07/U-25 before retention/residency columns are finalized.

**Acceptance:**

- Migrations apply cleanly to an empty disposable database.
- Composite keys prevent cross-tenant links.
- A customer identity is not duplicated per shop.
- No hosted Supabase resources are touched.

**Task 2.1 outcome (2026-12-13):** Local SQL migrations for `customer_identities`, `shop_customer_links`, supporting `shop_access_grants`, `customer_profile_versions`, and `customer_profile_fields` applied successfully to a disposable PostgreSQL 17.12/Supabase stack. The identity/profile RLS test plan passed. Hosted Supabase was not touched. See `customer-identity-profile-schema.md`.

### 2.2 Customer portal identity and authentication persistence

**Deliverables:**

- `customer_portal_users` linked to the permanent customer identity and tenant/shop context.
- Email/OTP or approved identity mechanism; no password storage in MVP unless separately approved.
- Session/principal boundary and customer/staff separation tests.

**Dependencies:** U-04 customer identity verification; U-08 legal roles; existing API principal/guards.

**Acceptance:**

- A portal user cannot access staff endpoints.
- A customer principal cannot read another customer or shop without a grant.
- No production auth provider or credentials are configured.

**Task 2.2 partial outcome (2026-12-14):** A local portal migration links Supabase Auth users to permanent customers, adds a signup trigger, a customer-owned profile-save RPC, a private avatar bucket, and a customer document visibility policy. Login/register/reset UI, auth state, profile API, and portal components exist as WIP. The portal is not yet wired into `App.tsx`, protected routes and dashboard/profile pages are incomplete, and no production auth provider is configured. RLS and a real local Auth signup/profile-save test passed.

### 2.3 Customer Master Profile persistence

**Deliverables:**

- Profile version and field tables using the Gate 5A contracts.
- Correction/supersession rules; verified/unverified/rejected states.
- Reuse query by customer and field; no cross-shop automatic access.

**Dependencies:** 2.1; U-07 retention; U-31 consent validity for consent-derived fields.

**Acceptance:**

- New corrections create a new version; old versions are preserved.
- Duplicate field names within a version are rejected.
- Cross-customer version chains are rejected.
- Profile reads require a matching shop grant.

### 2.4 Reusable Document Vault metadata and storage boundary

**Deliverables:**

- `vault_documents` and `vault_document_versions` metadata tables.
- Private bucket/storage-key conventions; temporary application files separated from reusable vault files.
- SHA-256, MIME/size, scan-status, expiry, and source metadata.
- Signed-URL/download authorization boundary; no public buckets.

**Dependencies:** 2.1; U-07 retention/deletion; U-19 file limits; U-26 scanner; U-25 storage residency.

**Acceptance:**

- Temporary files are never marked reusable.
- Cross-customer/cross-shop document reads are denied.
- Storage keys are opaque and do not contain PII.
- No real bucket or malware scanner is provisioned without approval.

### 2.5 Multi-tenant organization/shop isolation

**Deliverables:**

- Organization/tenant and shop relationships.
- `tenant_id`/`shop_id` keys and composite foreign keys.
- Assignment/authorization tables for staff and customer grants.
- Cross-shop denial tests.

**Dependencies:** 2.1; U-08 legal roles; existing tenant model.

**Acceptance:**

- Shop A cannot read Shop B's customer links, profiles, documents, applications, or audit.
- A customer ID alone never grants access.
- Staff access remains assignment/role scoped.

### 2.6 RLS and authorization test suite

**Deliverables:**

- RLS enable/force policies for every tenant-owned table.
- API-level negative tests plus database-level RLS tests.
- Staff/customer/worker principal matrix.
- Cross-tenant and cross-shop denial cases.

**Dependencies:** 2.1–2.5; U-08; Phase 1 API guards.

**Acceptance:**

- Deny-by-default behavior.
- Cross-tenant/cross-shop reads and writes fail.
- Worker access is job-scoped and cannot enumerate data.
- RLS tests run against a disposable local database only.

### 2.7 Audit, consent, and service-agreement persistence

**Deliverables:**

- Append-only `audit_events` and `approval_events` persistence.
- Consent policy/version and consent grant/revocation evidence.
- `service_agreements` with immutable version and acceptance evidence.
- Separate consent vs service-agreement records.

**Dependencies:** 2.1; U-07/U-08/U-33; U-31 consent validity; U-21 audit retention.

**Acceptance:**

- Audit/approval events are insert-only for application roles.
- Consent revocation blocks new jobs and preserves evidence.
- Service agreement acceptance does not authorize AI or submission.
- No retention period is hard-coded without an approved U-07 decision.

### 2.8 Customer account deletion lifecycle

**Deliverables:**

- Idempotent deletion request and one durable job per customer.
- Immediate shop-access revocation and access blocking.
- Storage API cleanup with pagination, nested folders, retry, and absent-object handling.
- Supabase Auth user deletion through the privileged admin API.
- Profile/document-index/identity purge with verification.
- Seven-day deadline tracking and operational alerts.
- External deletion ledger and restore replay before traffic.
- Per-customer key destruction as a cryptographic-erasure primitive.
- Honest backup-retention limitation reporting.

**Dependencies:** 2.1, 2.4 (document index), U-07/U-08/U-25/U-33.

**Task 2.8 outcome (2026-12-13):** Shared state machine, worker runner, PostgREST-backed durable deletion store, Storage/Auth/database adapters, restore protection, crypto-erasure primitive, SQL migrations, RLS block, dedicated deletion runtime/entrypoint, restore startup gate, and signed-URL authorization service were implemented. All seven local migrations applied; both RLS test plans, real Storage/Auth/database integration tests, restore replay integration, finalization-guard tests, and a full end-to-end deletion of synthetic database rows, a Storage object, and a mapped Auth user passed. The dedicated deletion runtime started against local Supabase and kept readiness blocked on a corrupted ledger. The seven-day physical deletion guarantee is **not guaranteed** for Team/Enterprise or PITR retention beyond seven days, and is provider-controlled even with a seven-day window. See `customer-account-deletion.md`, `backup-deletion-architecture.md`, and `encryption-integration-plan.md`.

**Acceptance:**

- A duplicate request creates no second job.
- Access is denied before any destructive step.
- Partial Auth/Storage failure never marks completion.
- Verification proves database, Auth, and Storage cleanup.
- A restored database cannot reactivate a deleted customer.
- The report distinguishes physical deletion from cryptographic erasure.
- No seven-day guarantee is claimed when managed backup retention or Storage versioning prevents it.

## 4. Phase 2 exit criteria

- Migrations apply cleanly to a disposable local database.
- RLS and cross-tenant/cross-shop tests pass.
- Customer identity is global; shop links are tenant-scoped.
- Profile versions and vault metadata persist without cross-shop leakage.
- Audit/consent/service-agreement evidence is append-only and separated.
- Customer deletion requests, revocation, Storage/Auth cleanup, verification, and restore replay are executed against a disposable stack.
- The seven-day requirement is either technically guaranteed or explicitly reported as not guaranteed with an approved alternative.
- No production Supabase resources, credentials, AI/browser execution, or deployment occurred.
- Open decisions U-07/U-08/U-25/U-33 and related decisions are recorded as approved or explicitly deferred.
- Phase 1 is accepted before Phase 2 starts.

## 5. First concrete Phase 2 implementation task

**Task 2.1 and the deletion lifecycle are locally verified.** Seven migrations and both RLS test plans passed on a disposable PostgreSQL 17.12/Supabase stack. Real Storage, Auth, durable deletion store, and end-to-end deletion tests passed. Hosted Supabase was not touched.

The next implementation task is **Task 2.2 — customer portal identity and authentication persistence**, subject to U-04/U-08 decisions. The next infrastructure task is to resolve the managed-backup architecture before claiming seven-day compliance: customer-level encryption with externally controlled keys, an independently controlled backup architecture, or a provider that supports per-customer deletion. After that, wire the deletion worker and restore replay into the deployment startup gate and add the signed-URL deletion check.
