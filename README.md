# FormPilot AI

FormPilot AI is an **AI Application Autopilot** for B2B2C agencies and small businesses managing applications on behalf of multiple customers.

The approved owner direction (2026-12-15) is full application automation: an Operator gives one natural-language instruction (for example, “Apply for Karim to CSE at XYZ University”), and the AI discovers the existing third-party website and its requirements, compares them against the customer-owned profile/document vault, generates a secure QR/upload request for missing documents, uses AI extraction/mapping to fill every field, and submits automatically under the configured consent/authorization policy. CAPTCHA, OTP/MFA, payment, identity-verification, rate-limit, and access-control bypasses are never permitted; jobs pause for human handoff or manual-assisted fallback.

FormPilot AI is **not an AI form builder**. It does not create target forms or form-template experiences; it processes applications on forms that already exist on external sites. The Customer Document Vault is a supporting capability, not the main product. See [product scope correction](docs/phase-0/product-scope-correction.md) and the authoritative [AI Application Autopilot architecture](docs/architecture/ai-application-autopilot.md).

## Current status

**Phase 1 Gate 1 foundation complete and pushed (`8b48b81`). Gate 2 API foundation complete and pushed (`d89c64c`). Gate 3 Worker Foundation accepted and committed (`c40fd57`). Gate 4 Task 15 queue integration foundation committed (`c573abf`); Gate 4 is complete. Task 14 Phase 1 exit review awaits human acceptance; Phase 1 is not yet accepted.** U-03B, U-03D, U-34, U-35, and U-03C (queue contract) are approved. Production queue backend selection remains deferred. The repository now has:

- A pnpm workspace monorepo.
- Node.js `26.13.0` / runtime policy `26.x`.
- pnpm `12.27.0` with a committed lockfile.
- A minimal React + Vite + TypeScript web shell.
- A Fastify API foundation with health/readiness, request IDs, error envelopes, auth boundaries, logging, and redaction.
- A worker foundation with separate AI/Browser entrypoints, explicit health-only runtime mode, mock identity/queue/claim boundaries, EdDSA job-token verification, authorization-version and authenticated-context binding, paired approval checks, revocation/replay interfaces, health, logging, and lifecycle handling.
- A queue contract foundation with typed API producer and worker consumer boundaries, tenant-scoped idempotency, lease/ack/nack/cancel lifecycle, and a clearly identified test-only in-memory adapter.
- Gate 5A customer-domain contracts for permanent Customer ID, versioned Master Profile, reusable Document Vault metadata, multi-shop access grants, application-scoped QR upload sessions, and document reuse/missing-requirement matching.
- SQL migrations for the customer identity/profile slice, customer account deletion lifecycle, and customer portal, verified locally and applied to the linked Supabase development project `rpxyaemdmcxwszulzhuw` on 2026-12-14 with RLS test plans and synthetic rollback tests. See `docs/audit/phase-3-task-17-supabase-database-audit.md`.
- A local deletion runner with idempotent requests, lease-based durable jobs, a PostgREST-backed deletion store, Storage/Auth/database adapters, seven-day deadline tracking, restore replay, and per-customer key destruction. Managed backup deletion remains **not guaranteed**.
- Shared TypeScript, ESLint, Prettier, environment-validation, test, and CI foundations.

**Implemented locally / in Task 20:** Gate 5A customer-domain contracts; customer identity/profile schema and RLS; local customer deletion lifecycle, worker runtime, restore gate, and security tests; local + linked Supabase schema (21 migrations); Customer Portal slices (auth, profile, settings, access/revoke, support, applications, snapshot-bound customer approval, activity, notifications, deletion request); staff workspace (roles/members, invitations, assignments, applications/fields/review, task queue, security/retention settings, immutable audit trail); accessibility/responsive foundation. Live Supabase browser auth and customer Document Vault upload/scan are not verified/implemented.

**Not implemented (AI Application Autopilot):** Production queue backend, durable queue storage, shared replay/revocation providers, authenticated API execution-context provider, AI site discovery/requirement extraction, vault gap analysis and QR document-request/upload flow, AI extraction/field-mapping/autofill, browser worker automation, credential/session handoff broker, automated external submission, submission evidence, Document Vault persistence/upload/scanner, production deployment, and production backup verification. Worker entrypoints run in explicit health-only mode unless the dedicated deletion runtime is explicitly configured. Playwright/runtime tooling and AI provider decisions remain pending (OD-01…OD-08). Gate 3 is committed at `c40fd57`; Gate 4 Task 15 is committed at `c573abf` and Gate 4 is complete. Task 14 Phase 1 exit review awaits human acceptance; Phase 1 is not yet accepted. U-03C approves the queue contract/foundation only; production queue backend selection and U-03E remain deferred. U-03B, U-03D, U-34, U-35, and U-03C are approved. Task 20 and Task 19 A5 continuation are committed on `main`.

Do not treat planning documents as evidence of runtime security testing.

## Start here

- [Product scope correction](docs/phase-0/product-scope-correction.md)
- [AI Application Autopilot architecture](docs/architecture/ai-application-autopilot.md)
- [Document requirements & QR upload architecture](docs/architecture/document-requirements-and-qr-upload.md)
- [Site automation & human handoff architecture](docs/architecture/site-automation-and-human-handoff.md)
- [Phase 0 summary](docs/phase-0/phase-0-summary.md)
- [Phase 1 implementation plan](docs/phase-0/phase-1-implementation-plan.md)
- [Development runbook](docs/phase-0/development-runbook.md)
- [Environment variables](docs/phase-0/environment-variables.md)
- [Supabase local setup](docs/phase-0/supabase-setup-notes.md)
- [Local Windows toolchain (H: drive)](docs/architecture/local-windows-toolchain.md)
- [Customer account deletion](docs/phase-0/customer-account-deletion.md)
- [Backup deletion architecture](docs/phase-0/backup-deletion-architecture.md)
- [Encryption integration plan](docs/phase-0/encryption-integration-plan.md)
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
@formpilot/worker    AI/Browser worker foundation
@formpilot/shared    Error codes, permissions, env schemas, UUID helpers
@formpilot/config    Shared TypeScript, ESLint, and Prettier configuration
@formpilot/testing   Synthetic fixtures and factory tests
```

`apps/api` is the Gate 2 API foundation. `apps/worker` is the Gate 3 worker foundation; it uses mock identity/queue boundaries and does not run browser automation.

## Routes

- `/` — foundation status
- `/app` — guarded staff placeholder (staff role required; workspace not implemented)
- `/portal` — customer portal workspace route; `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/portal/reset-password` are public auth routes; other `/portal/*` routes are authenticated
- `/health` — web shell health status

See `docs/architecture/web-routing-auth-guards.md` for route metadata, guard behavior, role hints, and ErrorBoundary details, and `docs/architecture/web-accessibility-responsive.md` for accessibility and responsive contracts. `MASTER_ROADMAP.md` tracks verified product progress; `docs/audit/ui-implementation-tracker.md` tracks screen status. Live Supabase auth connectivity remains pending local env/key rotation.

API (when running):

- `GET /health` — API process health
- `GET /ready` — API readiness status

The staff route renders the guarded StaffApp workspace backed by organization/assignment RPCs and RLS; the customer portal routes render the implemented Task 20 slices against the schema. AI Application Autopilot and Document Vault upload/scan remain future implementation slices.

## Local development

Approved toolchain (A-21):

- Node.js `26.13.0` (policy `26.x`)
- pnpm `12.27.0`
- pnpm workspace monorepo

Approved API framework (U-03B / A-22): Fastify `5.12.9`. The API package is committed at `d89c64c`; no product endpoints exist.

Approved Gate 3 architecture (U-03D / A-23, U-34 / A-24): separate AI and Browser Worker runtimes and an EdDSA job-token contract v1. The local worker implementation now uses the approved **v2 contract (U-35 / A-25)** with paired approvals, authorization version, instance binding, and a runtime-issued authenticated-context boundary. V1 tokens are rejected. Production job execution remains disabled. Playwright is deferred.

Approved queue contract foundation (U-03C / A-26): typed API producer and worker consumer boundaries, tenant-scoped idempotency, lease/ack/nack/cancel lifecycle, and a test-only in-memory adapter. Task 15 is committed at `c573abf`; Gate 4 is complete. No production queue vendor is selected; Phase 1 acceptance is pending Task 14 human review.

```bash
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm dev
```

On PowerShell, use `Copy-Item .env.example .env.local`.

Worker commands:

```bash
pnpm dev:worker:ai
pnpm dev:worker:browser
pnpm start:worker:ai
pnpm start:worker:browser
```

The web app is served by Vite. The API can be run with `pnpm dev:api` or `pnpm start:api`. The API is still a foundation shell. Customer auth/profile components, local Supabase migrations, and a WIP portal exist, but the portal is not yet routed in `App.tsx` and no external application workflow is implemented.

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
pnpm --filter @formpilot/worker test
pnpm check:bundle-secrets
pnpm format:check
pnpm audit --audit-level high
```

CI uses Node `26.13.0`, pnpm `12.27.0`, and the frozen lockfile.

## Environment contract

- Only `VITE_*` variables are exposed to browser code.
- Never put server secrets in `VITE_*` variables.
- `.env.example` contains placeholders and identifies future server-only keys.
- The Gate 2 API requires `NODE_ENV`, `HOST`, `PORT`, and `LOG_LEVEL`; startup fails if any is missing, empty, or invalid.
- Gate 3 workers use `WORKER_ID`, `WORKER_POOL`, `WORKER_INSTANCE_ID`, `WORKER_CONCURRENCY`, `WORKER_HEALTH_HOST`, `WORKER_HEALTH_PORT`, `WORKER_JOB_TIMEOUT_MS`, `WORKER_TEMP_ROOT`, and `LOG_LEVEL`.
- Worker env parsing uses a strict allowlist of worker configuration and documented harmless runtime variables. It rejects unrecognized variables and common credential/connection patterns, and removes rejected values from the provided environment object before application modules are dynamically loaded. This is not operating-system-level process isolation; deployment must not inject credentials the worker does not need.
- A hosted Supabase development project is linked for the applied identity/profile/deletion/portal migrations; no production AI provider, production queue, or external-service connection is configured.
- Browser-safe Supabase configuration uses only `VITE_SUPABASE_URL` and the public `VITE_SUPABASE_ANON_KEY`; service-role keys must never be exposed.

## Safety principles

- Never commit credentials, API keys, database passwords, private keys, or customer documents.
- Never bypass CAPTCHA, OTP, payment, identity verification, rate limits, or website access controls.
- Treat AI output and uploaded documents as untrusted input.
- Require purpose-specific customer consent and final customer approval of the exact application snapshot before any external submission.
- Keep privileged Supabase operations on a trusted server, never in the browser.
- Do not run migrations against hosted Supabase until they have passed disposable runtime validation and the exact target/migration is approved. Task 17 applied the 8 existing validated migrations with owner authorization and verified them.

## Validation status

Workspace verification, lint, typecheck, tests, production build, worker `dist` inspection, environment checks, secret/bundle checks, format check, dependency audit, and `git diff --check` are run locally with Node `26.13.0` and pnpm `12.27.0`. Local Supabase migrations, RLS tests, Auth/Storage integration, and the deletion lifecycle were also exercised on a disposable local stack. The hosted development project has the same 8 migrations applied and rollback-only RLS suites verified; hosted frontend env/auth connectivity is pending rotated-key configuration. Production deployment, real external-site submission, AI runtime, and browser automation remain unverified or unimplemented. Durable shared replay/revocation providers, runtime job execution beyond the dedicated deletion runtime, multi-process/restart durability, and Docker image builds remain unverified. Playwright is deferred.
