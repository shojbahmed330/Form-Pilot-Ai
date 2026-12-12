# Security Checklist — Gate 1 and Gate 3 Planning

**Scope:** Gate 1 is complete; Gate 3 is approved architecture only and not started. This is a foundation/planning checklist, not a penetration test or legal review.

## Secrets and environment

- [ ] No `.env`, `.env.local`, credentials, tokens, private keys, or customer data committed.
- [ ] `.env.example` contains placeholders only.
- [ ] No server-only key uses a `VITE_` prefix.
- [ ] `pnpm check:env-example` passes.
- [ ] `pnpm check:vite-env` passes before build.
- [ ] `pnpm check:bundle-secrets` passes after build.
- [ ] No Supabase URL/key, AI key, queue credential, or service-role key is present.

## Workspace and dependency boundaries

- [ ] Workspace packages are `@formpilot/web`, `@formpilot/api`, `@formpilot/shared`, `@formpilot/config`, and `@formpilot/testing`.
- [ ] `apps/api` exists as the Gate 2 foundation; `apps/worker` does not exist.
- [ ] No Playwright, pg-boss, Supabase SDK, Express, or NestJS dependency is installed; Fastify is installed for Gate 2.
- [ ] No SQL, migrations, tables, buckets, RLS, or database schema files exist.
- [ ] No Supabase cloud project or external service is connected.
- [ ] No authentication login flow, authorization service, AI integration, or browser automation exists.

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

- [ ] Gate 1 and Gate 2 complete; Gate 3/4 not started.
- [ ] U-03B, U-03D, and U-34 are approved; U-03C and U-03E remain unresolved; Playwright is deferred.
- [ ] `answer.md` and historical audit decisions unchanged.

## Gate 3 Worker Foundation (approved scope; not started)

- [ ] Gate 3 implementation is separately authorized.
- [ ] U-03D and U-34 approval records are present.
- [ ] No `playwright` or `@playwright/test` dependency is installed.
- [ ] No direct `pino` dependency; the minimal safe logger is used.
- [ ] No `close-with-grace` dependency; native process signals are used.
- [ ] No `pg-boss` dependency is installed; queue is mock/in-memory only.
- [ ] Worker identity resolver is mocked; production identity is deferred.
- [ ] No application database or Supabase service-role credentials are present in the worker.
- [ ] Job-token verification uses `jose@6.3.1`, EdDSA/Ed25519, and JWKS; unknown `kid`, wrong issuer/audience, expiry, replay, and lease mismatch fail closed.
- [ ] No signed token appears in queue payloads, URLs, logs, or browser storage.
- [ ] Worker logging uses recursive redaction and job correlation IDs.
- [ ] Worker health, graceful shutdown, lease release, and job-scoped temporary file cleanup exist.
- [ ] Browser Worker contains isolation configuration only; no browser launch or external-site automation.
- [ ] No AI provider calls or external submissions exist.
