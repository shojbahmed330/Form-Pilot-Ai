# FormPilot AI

FormPilot AI is an AI-assisted form and application preparation platform for agencies and small businesses managing applications on behalf of multiple customers.

The approved direction is a **B2B2C agency/operator model**: an organization is the tenant, staff prepare customer applications, customers grant purpose-specific consent and approve the exact submission, and no external submission occurs without both internal review and customer approval.

## Current status

**Phase 0 documentation only.** This repository does **not** contain a working application. There is no `src/` directory, HTML entry point, API, database schema, migrations, RLS policies, worker, AI integration, or test suite. The root `package.json` is a starter manifest; the build is not runnable yet.

Do not treat any planning document as evidence of implementation or security testing.

## Start here

- [Phase 0 summary](docs/phase-0/phase-0-summary.md)
- [Product requirements](docs/phase-0/product-requirements.md)
- [MVP scope](docs/phase-0/mvp-scope.md)
- [Architecture decisions](docs/phase-0/architecture-decisions.md)
- [Tenant model](docs/phase-0/tenant-model.md)
- [Human approval workflow](docs/phase-0/human-approval-workflow.md)
- [Threat model](docs/phase-0/threat-model.md)
- [Unresolved decisions](docs/phase-0/unresolved-decisions.md)
- [Phase 0 technical audit](docs/phase-0/phase-0-technical-audit.md)
- [Agent instructions](AGENTS.md)

## Local development (provisional)

**Approved toolchain decisions (U-03A / A-21):**

- Node.js 26 LTS, baseline `26.13.0`, runtime policy `26.x`
- pnpm `12.27.0`
- pnpm workspace monorepo
- Exact version pinning in project and CI configuration

Other technology proposals remain unapproved:

- React 19 + Vite + TypeScript frontend
- Fastify trusted API
- Separate Node.js + Playwright worker
- PostgreSQL + pg-boss queue
- Supabase Auth/PostgreSQL/Storage

U-03B–E and U-34 remain unresolved. See [unresolved decisions](docs/phase-0/unresolved-decisions.md).

Gate 1 still requires separate explicit human authorization. Because Gate 1 has not started, there are no installable workspace packages and no `.env.example` yet. The eventual local flow is expected to be:

```bash
# Provisional — will not work until Phase 1 scaffolds the workspace.
pnpm install
cp .env.example .env.local
pnpm dev
```

Do not run these commands expecting a working app today. The Phase 1 plan defines the exact prerequisites and acceptance criteria.

Never put secrets in Vite client-side variables; variables prefixed with `VITE_` are exposed to browser code.

## Safety principles

- Never commit credentials, API keys, database passwords, private keys, or customer documents.
- Never bypass CAPTCHA, OTP, payment, identity verification, rate limits, or website access controls.
- Treat AI output and uploaded documents as untrusted input.
- Require purpose-specific customer consent and final customer approval of the exact application snapshot before any external submission.
- Keep privileged Supabase operations on a trusted server, never in the browser.
- Do not run migrations against hosted Supabase until they have passed disposable runtime validation and the exact target is approved.

## Validation status

Phase 0 is a documentation baseline. No application build, typecheck, test, migration, RLS test, Supabase connection, or deployment has been performed. The technical audit records documentation findings, not runtime security testing.
