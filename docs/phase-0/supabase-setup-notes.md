# Supabase Local Setup Notes — Local Boundary

**Status:** Local disposable Supabase stack is operational. The hosted `FormPilot` project (`rpxyaemdmcxwszulzhuw`) is linked, and all 11 repository migrations are applied/verified there with rollout RLS suites passing; hosted application env validation is pending the rotated publishable key. No production customer data exists. Managed backup deletion and restore behavior are **not verified**.

**Verified local environment (2026-12-13):**

- Docker Desktop client/server `29.10.1`; Docker Compose `5.8.1`.
- Supabase CLI `3.6.0`.
- PostgreSQL `17.12` server and client (now portable at `H:\FormPilotTools\pgsql`).
- Node `26.13.0` at `H:\FormPilotTools\node-v26.13.0-win-x64`.
- pnpm `12.27.0` at `H:\FormPilotTools\bin\pnpm.exe`.
- WSL Ubuntu is broken (missing `F:\WSL\...\ext4.vhdx`), but Docker Linux containers work and are unaffected.

See `docs/architecture/local-windows-toolchain.md` for the H: toolchain layout and post-Windows-reinstall setup.

## Prerequisites

- Docker Desktop (or compatible Docker runtime) for local Supabase.
- Supabase CLI installed locally.
- Node.js `26.13.0` and pnpm `12.27.0` for the web workspace.

## Local commands

```powershell
. H:\FormPilotTools\dev-env.ps1
# or from the repo root: . .\scripts\use-local-toolchain.ps1
supabase start
supabase status
supabase migration up
```

The current stack excludes optional Studio/imgproxy/realtime/edge-runtime/logflare/vector/supavisor containers. Core Database, Auth, Storage, REST, Kong, and Mailpit are running. Local keys are generated on the developer machine; do not commit or print them.

## What is intentionally absent

- No production customer data or service-role credentials in the repository.
- No managed backup deletion or restore verification.
- No deployed worker runtime.
- No Document Vault bucket/schema (blocked by D-07/D-08/D-09/U-19R/legal decisions).

## Hosted project (2026-12-14)

- Project ref: `rpxyaemdmcxwszulzhuw` (`FormPilot`, Northeast Asia/Tokyo).
- Linked via Supabase CLI; `supabase/.temp/` is git-ignored.
- All 11 repository migrations applied to the hosted project; migration history verified.
- 20 public tables with RLS enabled, 13 public policies, 4 avatar-storage policies, private `customer-avatars` bucket, indexes/triggers/functions verified.
- Rollback-only RLS suites (customer portal, identity/profile, deletion, applications, organization/staff, access-grant revoke) passed on local and hosted projects; 0 persisted rows/auth users.
- Frontend config must use only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in a local, ignored `.env.local`. Never put a service-role/secret key in `VITE_` or in Git.
- Publishable/anon key configuration is pending owner rotation of the previously exposed legacy key.
- Full audit: `docs/audit/phase-3-task-17-supabase-database-audit.md`.

## Local migrations (applied locally, not hosted)

- `supabase/migrations/20261213120000_customer_identity_profile.sql`
- `supabase/migrations/20261213120100_customer_identity_profile_rls.sql`
- `supabase/migrations/20261213130000_customer_deletion_lifecycle.sql`
- `supabase/migrations/20261213130100_customer_deletion_rls.sql`
- `supabase/migrations/20261213130200_customer_deletion_claim_job_fix.sql`
- `supabase/migrations/20261213130300_customer_auth_identity_links.sql`
- `supabase/migrations/20261213130400_customer_deletion_finalize_guard.sql`
- `supabase/tests/customer_identity_profile_rls.sql`
- `supabase/tests/customer_deletion_lifecycle_rls.sql`

All applied local migrations are listed by `supabase migration list`. See `customer-identity-profile-schema.md` and `customer-account-deletion.md` for scope, constraints, RLS status, backup limitations, and unresolved dependencies.

## Future type generation

Phase 2 will define the full schema, migrations, RLS, and storage policies. After a disposable local database is validated, generated types may replace `packages/shared/src/db-types.placeholder.ts` using the Supabase CLI type-generation workflow. Do not generate or commit database types before the schema is applied and verified.

## Security boundary

- Never commit local or hosted Supabase keys, access tokens, or service-role credentials.
- Only the publishable/anon key may be exposed to the browser (via `VITE_`); service-role operations stay server-side.
- Do not create buckets or policies from the dashboard as a substitute for reviewed migrations unless explicitly approved as an incident fix.
- Treat local Supabase as disposable and synthetic-only; hosted project is the shared development target until production approval.
- Rotate any credential that has been displayed in logs, chat, or screenshots before using it.
