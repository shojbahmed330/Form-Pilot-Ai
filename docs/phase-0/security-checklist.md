# Security Checklist — Gate 1

**Scope:** Phase 1 Gate 1 only. This is a foundation checklist, not a penetration test or legal review.

## Secrets and environment

- [ ] No `.env`, `.env.local`, credentials, tokens, private keys, or customer data committed.
- [ ] `.env.example` contains placeholders only.
- [ ] No server-only key uses a `VITE_` prefix.
- [ ] `pnpm check:env-example` passes.
- [ ] `pnpm check:vite-env` passes before build.
- [ ] `pnpm check:bundle-secrets` passes after build.
- [ ] No Supabase URL/key, AI key, queue credential, or service-role key is present.

## Workspace and dependency boundaries

- [ ] Workspace packages are only `@formpilot/web`, `@formpilot/shared`, `@formpilot/config`, `@formpilot/testing`.
- [ ] `apps/api` and `apps/worker` do not exist.
- [ ] No Fastify, Playwright, pg-boss, Supabase SDK, Express, or NestJS dependency is installed (U-03B approved; Gate 2 not started).
- [ ] No SQL, migrations, tables, buckets, RLS, or database schema files exist.
- [ ] No Supabase cloud project or external service is connected.
- [ ] No authentication, authorization service, AI integration, or browser automation exists.

## Build and CI

- [ ] `pnpm install --frozen-lockfile` passes.
- [ ] `pnpm verify:workspace` passes.
- [ ] `pnpm lint` passes.
- [ ] `pnpm typecheck` passes.
- [ ] `pnpm test` passes.
- [ ] `pnpm build` passes.
- [ ] `pnpm format:check` passes.
- [ ] CI uses Node `26.13.0` and pnpm `12.27.0`.
- [ ] CI does not deploy, publish, or require secrets.

## Dependency audit

- [ ] `pnpm audit --audit-level high` passes.
- [ ] No high/critical advisories remain.
- [ ] Any remaining moderate advisories are documented with dependency paths.
- [ ] No risky major-version upgrade was made solely to silence audit output.

## Scope

- [ ] Gate 1 only; Gate 2/3/4 not started.
- [ ] U-03B is approved (Fastify 5.12.9); U-03C, U-03D, U-03E, and U-34 remain unresolved.
- [ ] `answer.md` and historical audit decisions unchanged.
