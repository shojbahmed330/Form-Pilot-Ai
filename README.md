# FormPilot AI

FormPilot AI is an AI-assisted form and application preparation platform for agencies and small businesses managing applications on behalf of multiple customers.

The approved direction is a **B2B2C agency/operator model**: an organization is the tenant, staff prepare customer applications, customers grant purpose-specific consent and approve the exact submission, and no external submission occurs without both internal review and customer approval.

## Current status

**Phase 1 Gate 1 foundation complete and pushed (`8b48b81`).** U-03B is approved (Fastify 5.12.9); Gate 2 has not started and still requires separate explicit authorization. The repository now has:

- A pnpm workspace monorepo.
- Node.js `26.13.0` / runtime policy `26.x`.
- pnpm `12.27.0` with a committed lockfile.
- A minimal React + Vite + TypeScript web shell.
- Shared TypeScript, ESLint, Prettier, environment-validation, test, and CI foundations.

**Not implemented:** API, worker, queue, database schema, SQL migrations, RLS, Supabase integration, authentication, AI provider integration, browser automation, product screens, or deployment. Gates 2–4 remain unauthorized. U-03C–E and U-34 remain unresolved; U-03B is approved.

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
@formpilot/shared    Error codes, permissions, env schemas, UUID helpers
@formpilot/config    Shared TypeScript, ESLint, and Prettier configuration
@formpilot/testing   Synthetic fixtures and factory tests
```

`apps/api` and `apps/worker` belong to later gates and do not exist.

## Routes

- `/` — foundation status
- `/app` — staff application placeholder
- `/portal` — customer portal placeholder
- `/health` — web shell health status

These are placeholders only; no authentication, customer data, or product workflow exists.

## Local development

Approved toolchain (A-21):

- Node.js `26.13.0` (policy `26.x`)
- pnpm `12.27.0`
- pnpm workspace monorepo

Approved API framework (U-03B / A-22): Fastify `5.12.9`. No API package, dependency, or implementation exists yet.

```bash
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm dev
```

On PowerShell, use `Copy-Item .env.example .env.local`.

The web app is served by Vite. It is a deliberately minimal foundation shell; it contains no authentication, customer data, product workflow, or API calls.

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
pnpm check:bundle-secrets
pnpm format:check
pnpm audit --audit-level high
```

CI uses Node `26.13.0`, pnpm `12.27.0`, and the frozen lockfile.

## Environment contract

- Only `VITE_*` variables are exposed to browser code.
- Never put server secrets in `VITE_*` variables.
- `.env.example` contains placeholders and identifies future server-only keys.
- No Supabase, AI, queue, or external-service connection exists.

## Safety principles

- Never commit credentials, API keys, database passwords, private keys, or customer documents.
- Never bypass CAPTCHA, OTP, payment, identity verification, rate limits, or website access controls.
- Treat AI output and uploaded documents as untrusted input.
- Require purpose-specific customer consent and final customer approval of the exact application snapshot before any external submission.
- Keep privileged Supabase operations on a trusted server, never in the browser.
- Do not run migrations against hosted Supabase until they have passed disposable runtime validation and the exact target is approved.

## Validation status

Gate 1 local validation commands were executed with Node `26.13.0` and pnpm `12.27.0`: frozen install, workspace verification, lint, typecheck, tests, production build, and format check. No API/worker/database/Supabase/cloud/deployment validation exists because those components are not implemented.
