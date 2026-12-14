# Phase 3 — Task 17: Supabase Connection, Database Audit & Migration Readiness

**Status:** Hosted project linked and migrations applied/verified. Application env validation remains blocked pending rotated publishable key configuration.
**Date:** 2026-12-14
**Task:** Phase 3 — Task 17
**Project ref:** `rpxyaemdmcxwszulzhuw` (`FormPilot`, Northeast Asia/Tokyo)
**Baseline commit:** `36d5c7bc656b109c61150ca42cf0a5286f070c8b`

> No passwords, access tokens, service-role keys, or secret values are recorded in this document. No Document Vault, staff-authorization, or other unapproved feature was implemented.

---

## 1. Connection status

| Check | Result |
|---|---|
| Supabase CLI | Installed, v3.6.0 |
| Target project visible | Yes — `FormPilot` / `rpxyaemdmcxwszulzhuw` |
| Linked (`supabase/.temp/project-ref`) | Yes — `rpxyaemdmcxwszulzhuw` |
| Read-only migration history query | Passed |
| Read-only SQL catalog query | Passed |
| Frontend env (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) | **Not configured / not validated** — `.env.local` absent |
| Auth connectivity test | **Not performed** — no anon/publishable key configured |

### Credential handling notes

- The initial CLI login belonged to a different account and could not see the target; it was logged out and relinked under the owner account.
- A legacy `service_role` key was inadvertently displayed by a CLI key-listing command during inspection. It was treated as compromised, never used, and the owner was instructed to rotate the JWT secret/legacy keys. **No key value is stored in Git or this report.**
- A scoped token was used for link/migration history; a full-access token was needed for read-only SQL queries.
- No secrets were committed. `.env`, `.env.*` remain ignored; `.env.example` is tracked and contains no real values.

---

## 2. Read-only remote audit (before migrations)

| Area | Finding |
|---|---|
| Public application tables | **None** |
| Auth users | 0 |
| Storage buckets | None |
| RLS policies | None for application objects |
| Extensions | `pg_stat_statements`, `pgcrypto`, `plpgsql`, `supabase_vault`, `uuid-ossp` |
| Schemas | standard Supabase schemas (`auth`, `extensions`, `graphql`, `graphql_public`, `public`, `realtime`, `storage`, `vault`) |
| Public functions | only Supabase default `rls_auto_enable` |
| Migration history | **Empty** — 0 of 8 repository migrations applied |
| Existing data | none; project was greenfield |

Because the remote public schema/application data was empty, no destructive reconciliation or baseline adoption was required. No repository migration was missing from local; all 8 local migrations were ahead of remote.

---

## 3. Migration plan

Classification for the 8 repository migrations:

| Migration | Purpose | Class | Impact / rollback |
|---|---|---|---|
| `20261213120000_customer_identity_profile.sql` | Global identity, shop links, grants, profile versions/fields | A (additive), D (indexes) | Creates tables/indexes/triggers; rollback by dropping on greenfield only, not proposed |
| `20261213120100_customer_identity_profile_rls.sql` | App helpers and select-only RLS | C | RLS policies/function grants; no data |
| `20261213130000_customer_deletion_lifecycle.sql` | Deletion requests/jobs/steps/targets/tombstones/audit + functions | A, D | Additive tables/functions; `delete` statements are inside deletion functions, not executed during migration |
| `20261213130100_customer_deletion_rls.sql` | Deletion RLS | C | Service/customer access restrictions |
| `20261213130200_customer_deletion_claim_job_fix.sql` | Correct deletion job claim function | B (function replacement), additive | `create or replace function`; no table/data change |
| `20261213130300_customer_auth_identity_links.sql` | Auth subject to customer mapping | A | Additive link table |
| `20261213130400_customer_deletion_finalize_guard.sql` | Finalize guard correction | B (function replacement), additive | `create or replace function`; no table/data change |
| `20261214090000_customer_portal.sql` | Customer auth mapping, profile save RPC, document-index RLS, private avatar bucket/policies | A, C, E | Additive trigger/function/policies and `customer-avatars` bucket (private, 5 MiB) |

Deferred (not implemented by Task 17):

- **F:** Document Vault, staff authorization (D-07), storage architecture (D-08), category/type/status vocabulary (D-09), U-19R limits, legal basis, legal-hold conflict, audit anchor/WORM schema.
- **G:** Any destructive change — none proposed or applied.

---

## 4. Migrations created and applied

- **New repository migrations created:** none — the 8 existing migrations were complete and ordered correctly.
- **Migrations actually applied to remote:** 8/8, via `supabase db push --remote --yes` after dry run.
- **No `--include-all`, reset, `db reset`, truncate, or destructive command used.**

Dry run first reported exactly the 8 pending migrations; then push applied them in order.

---

## 5. Remote verification after migration

| Verification | Result |
|---|---|
| Migration history | All 8 local timestamps match remote applied timestamps |
| Public tables | 13: `customer_auth_identities`, `customer_deletion_audit`, `customer_deletion_jobs`, `customer_deletion_requests`, `customer_deletion_steps`, `customer_deletion_storage_targets`, `customer_deletion_tombstones`, `customer_document_objects`, `customer_identities`, `customer_profile_fields`, `customer_profile_versions`, `shop_access_grants`, `shop_customer_links` |
| RLS enabled | `true` on all 13 public tables |
| Public policies | 6 (`customer_document_objects_select`, `customer_identities_select`, `customer_profile_fields_select`, `customer_profile_versions_select`, `shop_access_grants_select`, `shop_customer_links_select`) |
| Storage policies | 4 on `storage.objects` for `customer-avatars` (select/insert/update/delete), customer-folder scoped |
| Buckets | 1 — `customer-avatars` (private, 5 MiB limit) |
| Functions | 6 in `app`, 22 in `public` (including deletion lifecycle and portal RPCs) |
| Triggers | 8 — auth new-user trigger + 7 public `updated_at` triggers |
| Indexes | 41 in `public` |
| Existing data | 0 rows in checked tables; 0 auth users; no synthetic test data persisted after rollback tests |

`customer_document_objects` remains a deletion index only (`id`, `customer_id`, `bucket`, `object_path`, `created_at`); no vault metadata/version/scan/context tables were created.

---

## 6. RLS and security validation

Executed the repository's rollback-only SQL test suites against the linked remote project:

| Suite | Result | Notes |
|---|---|---|
| `supabase/tests/customer_portal_rls.sql` | **Pass** (exit 0) | Ownership, profile save, pending deletion; rolled back |
| `supabase/tests/customer_identity_profile_rls.sql` | **Pass** (exit 0) | Cross-customer/tenant isolation and grants; rolled back |
| `supabase/tests/customer_deletion_lifecycle_rls.sql` | **Pass** (exit 0) | Deletion request/job/storage/RLS behavior; rolled back |

Post-test row counts confirmed 0 rows in `customer_identities`, `customer_auth_identities`, `customer_profile_versions`, `customer_document_objects`, and `customer_deletion_requests`. No persistent data was added.

These tests validate the existing identity/profile/deletion slice. They do **not** validate unapproved vault, staff-per-application authorization, or future storage flows.

---

## 7. Application connection validation

- Frontend client (`apps/web/src/lib/supabase.ts`) uses only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; no service-role key is referenced in browser code.
- No `.env.local` exists in the workspace, so Vite/Supabase initialization and real auth connectivity were **not** locally validated in Task 17.
- Blocked until the owner rotates the exposed legacy key, creates a fresh publishable/anon key, and configures `.env.local` locally (never committed).

---

## 8. Blockers and deferred decisions (unchanged)

- D-07 staff authorization / organization-member-assignment schema.
- D-08 storage architecture, vault bucket/paths/signing/quarantine.
- D-09 category/type/status vocabulary.
- U-19R formats/quotas/PDF page/image pixel limits.
- U-33/U-08 legal basis and DPA.
- Legal-hold versus seven-day deletion conflict.
- Audit schema revision and separate-boundary anchoring.
- Production application env configuration after key rotation.
- Platform Admin scope remains not approved for MVP.

---

## 9. Verification checks and final state

Repository checks and commit/push status are recorded in `answer.md` Task 17 report and the final session report. No application UI, migration SQL, or backend code was changed by the audit itself; the 8 migrations were already present in the repository and are now applied remotely.
