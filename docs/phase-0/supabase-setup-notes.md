# Supabase Local Setup Notes — Gate 1 Boundary

**Status:** Local integration boundary only. No Supabase project, cloud connection, SQL, migration, table, bucket, policy, or credential exists.

## Prerequisites

- Docker Desktop (or compatible Docker runtime) for local Supabase.
- Supabase CLI installed locally.
- Node.js `26.13.0` and pnpm `12.27.0` for the web workspace.

## Local commands

```bash
supabase start
supabase status
```

The repository contains only `supabase/config.toml`. Starting local Supabase creates local containers and credentials on the developer machine; do not commit generated local credentials.

## What is intentionally absent

- No `supabase/migrations/` directory.
- No SQL files.
- No tables, views, functions, triggers, RLS policies, buckets, or storage policies.
- No hosted project reference or cloud credentials.

## Future type generation

Phase 2 will define the schema, migrations, RLS, and storage policies. After a disposable local database is validated, generated types may replace `packages/shared/src/db-types.placeholder.ts` using the Supabase CLI type-generation workflow. Do not generate or commit database types before the schema exists.

## Security boundary

- Never connect this repository to a hosted Supabase project during Gate 1.
- Never commit local Supabase keys or service-role credentials.
- Do not create buckets or policies from the dashboard as a substitute for reviewed migrations.
- Treat local Supabase as disposable and synthetic-only.
