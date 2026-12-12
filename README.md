# FormPilot AI

FormPilot AI is an AI-assisted form and application preparation platform for agencies and small businesses managing applications on behalf of multiple customers.

The approved direction is a **B2B2C agency/operator model**: an organization is the tenant, staff prepare customer applications, customers grant purpose-specific consent and approve the exact submission, and no external submission occurs without both internal review and customer approval.

## Current status

**Phase 1 Gate 1 foundation complete and pushed (`8b48b81`). Gate 2 API foundation complete and pushed (`d89c64c`).** U-03B, U-03D, and U-34 are approved. Gate 3 is not started and requires separate authorization. The repository now has:

- A pnpm workspace monorepo.
- Node.js `26.13.0` / runtime policy `26.x`.
- pnpm `12.27.0` with a committed lockfile.
- A minimal React + Vite + TypeScript web shell.
- A Fastify API foundation with health/readiness, request IDs, error envelopes, auth boundaries, logging, and redaction.
- Shared TypeScript, ESLint, Prettier, environment-validation, test, and CI foundations.

**Not implemented:** Worker, queue, database schema, SQL migrations, RLS, Supabase integration, authentication login flows, AI provider integration, browser automation, product screens, or deployment. Gate 3 is not started. Gate 4 remains unauthorized. U-03C and U-03E remain unresolved; U-03B, U-03D, and U-34 are approved. Playwright is deferred.

Do not treat planning documents as evidence of runtime security testing.

## Start here

- [Phase 0 summary](docs/phase-0/phase-0-summary.md)
- [Phase 1 implementation plan](docs/phase-0/phase-1-implementation-plan.md)
- [Development runbook](docs/phase-0/development-runbook.md)
- [Environment variables](docs/phase-0/environment-variables.md)
- [Supabase local setup](docs/phase-0/supabase-setup-notes.md)
- [Security checklist](docs/phase-0/security-checklist.md)
- [Architecture decisions](docs/phase-0/architecture-decisions.md)
- [Threat model](docs/phase-0/threat-model.md)
- [Unresolved decisions](docs/phase-0/unresolved-decisions.md)
- [Phase 0 technical audit](docs/phase-0/phase-0-technical-audit.md)
- [Agent instructions](AGENTS.md)

## Workspace packages

```text
@formpilot/web       React/Vite foundation shell
@formpilot/api       Fastify API foundation
@formpilot/shared    Error codes, permissions, env schemas, UUID helpers
@formpilot/config    Shared TypeScript, ESLint, and Prettier configuration
@formpilot/testing   Synthetic fixtures and factory tests
```

`apps/api` is the Gate 2 API foundation. `apps/worker` belongs to Gate 3 and does not exist.

## Routes

- `/` — foundation status
- `/app` — staff application placeholder
- `/portal` — customer portal placeholder
- `/health` — web shell health status

API (when running):

- `GET /health` — API process health
- `GET /ready` — API readiness status

These are placeholders only; no authentication login flow, customer data, or product workflow exists.

## Local development

Approved toolchain (A-21):

- Node.js `26.13.0` (policy `26.x`)
- pnpm `12.27.0`
- pnpm workspace monorepo

Approved API framework (U-03B / A-22): Fastify `5.12.9`. The API package is committed at `d89c64c`; no product endpoints exist.

Approved Gate 3 architecture (U-03D / A-23, U-34 / A-24): separate AI and Browser Worker runtimes and an EdDSA job-token contract v1. Gate 3 is not implemented or authorized; Playwright is deferred.

```bash
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm dev
```

On PowerShell, use `Copy-Item .env.example .env.local`.

The web app is served by Vite. The API can be run with `pnpm dev:api` or `pnpm start:api`. Both are foundation shells; no authentication login flow, customer data, or product workflow exists.

## Validation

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
pnpm --filter @formpilot/api test
pnpm check:bundle-secrets
pnpm format:check
pnpm audit --audit-level high
```

CI uses Node `26.13.0`, pnpm `12.27.0`, and the frozen lockfile.

## Environment contract

- Only `VITE_*` variables are exposed to browser code.
- Never put server secrets in `VITE_*` variables.
- `.env.example` contains placeholders and identifies future server-only keys.
- The Gate 2 API uses only `NODE_ENV`, `HOST`, `PORT`, and `LOG_LEVEL`.
- No Supabase, AI, queue, or external-service connection exists.

## Safety principles

- Never commit credentials, API keys, database passwords, private keys, or customer documents.
- Never bypass CAPTCHA, OTP, payment, identity verification, rate limits, or website access controls.
- Treat AI output and uploaded documents as untrusted input.
- Require purpose-specific customer consent and final customer approval of the exact application snapshot before any external submission.
- Keep privileged Supabase operations on a trusted server, never in the browser.
- Do not run migrations against hosted Supabase until they have passed disposable runtime validation and the exact target is approved.

## Validation status

Gate 1 and Gate 2 API foundation validation commands were executed locally with Node `26.13.0` and pnpm `12.27.0`: frozen install, workspace verification, lint, typecheck, tests, production build, and format check. No worker/database/Supabase/cloud/deployment validation exists because those components are not implemented.
