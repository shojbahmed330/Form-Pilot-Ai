# Supabase Local Setup Notes — Local Boundary

**Status:** Local disposable Supabase stack is operational. Five migrations applied successfully, both RLS test plans passed, and real Storage/Auth/deletion integration tests passed. No hosted Supabase project, cloud connection, production credential, or production data exists. Managed backup deletion and restore behavior are **not verified**.

**Verified local environment (2026-12-13):**

- Docker Desktop client/server `29.10.1`; Docker Compose `5.8.1`.
- Supabase CLI `3.6.0`.
- PostgreSQL `17.12` server and client.
- Node `26.13.0` at `C:\Users\rajsh\AppData\Local\FormPilotTools\node-v26.13.0-win-x64`.
- pnpm `12.27.0`.
- WSL Ubuntu is broken (missing `F:\WSL\...\ext4.vhdx`), but Docker Linux containers work and are unaffected.

## Prerequisites

- Docker Desktop (or compatible Docker runtime) for local Supabase.
- Supabase CLI installed locally.
- Node.js `26.13.0` and pnpm `12.27.0` for the web workspace.

## Local commands

```powershell
. C:\Users\rajsh\AppData\Local\FormPilotTools\dev-env.ps1
supabase start
supabase status
supabase migration up
```

The current stack excludes optional Studio/imgproxy/realtime/edge-runtime/logflare/vector/supavisor containers. Core Database, Auth, Storage, REST, Kong, and Mailpit are running. Local keys are generated on the developer machine; do not commit or print them.

## What is intentionally absent

- No hosted project reference or cloud credentials.
- No production customer data or credentials.
- No managed backup deletion or restore verification.
- No deployed worker runtime.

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

- Never connect this repository to a hosted Supabase project during Gate 1.
- Never commit local Supabase keys or service-role credentials.
- Do not create buckets or policies from the dashboard as a substitute for reviewed migrations.
- Treat local Supabase as disposable and synthetic-only.
