# Development Runbook — Gate 1

**Scope:** Phase 1 Gate 1 only. API, worker, queue, database, Supabase cloud, auth, AI, automation, and product workflows are not implemented.

## 1. Toolchain

```bash
node --version    # v26.13.0
pnpm --version    # 12.27.0
cat .nvmrc        # 26.13.0
```

Use Node.js `26.13.0` (policy `26.x`) and pnpm `12.27.0`. Do not substitute Node 24, pnpm 10, npm, or Yarn.

## 2. Install

```bash
pnpm install --frozen-lockfile
```

The lockfile is committed-ready. If it is out of date, update it intentionally and review the diff.

## 3. Environment

```bash
cp .env.example .env.local
```

PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Only `VITE_*` values are exposed to browser code. Never put server credentials in `VITE_*` variables.

## 4. Development server

```bash
pnpm dev
```

Open the Vite URL. Gate 1 routes:

- `/` — foundation status
- `/app` — staff application placeholder
- `/portal` — customer portal placeholder
- `/health` — web shell health status

These are placeholders, not product screens.

## 5. Validation

```bash
pnpm verify:workspace
pnpm check:env-example
pnpm check:vite-env
pnpm check:links
pnpm lint
pnpm typecheck
pnpm test
pnpm test:scripts
pnpm build
pnpm check:bundle-secrets
pnpm format:check
pnpm audit --audit-level high
```

`pnpm audit --audit-level high` currently reports no known vulnerabilities. Do not add risky upgrades without a compatibility review.

## 6. Workspace packages

```text
@formpilot/web
@formpilot/shared
@formpilot/config
@formpilot/testing
```

`apps/api` and `apps/worker` must not exist during Gate 1.

## 7. Supabase local boundary

`supabase/config.toml` is local-only. Do not add migrations, SQL, tables, buckets, policies, cloud projects, or credentials during Gate 1. See `supabase-setup-notes.md`.

## 8. Stop condition

Gate 1 does not authorize API, worker, queue, database, Supabase cloud, auth, AI, browser automation, product features, or deployment. Stop and request the next gate approval.
