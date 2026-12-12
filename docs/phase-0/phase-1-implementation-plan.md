# Phase 1 — Repository and Application Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create a buildable, testable, secure monorepo foundation for FormPilot AI without implementing product features or database migrations.

**Architecture:** A workspace monorepo with separate `web`, `api`, and `worker` runtimes, shared schemas/types, and a `supabase/` integration boundary. The API is the trusted authorization layer; the worker is a separate constrained runtime; the web app never holds server secrets.

**Tech Stack (proposed):** Node 24 LTS, pnpm workspaces, React 19, Vite 6, TypeScript 5.8 strict, Tailwind CSS, Fastify (API), Playwright (worker), Vitest + Testing Library, GitHub Actions.

**Spec:** `docs/phase-0/` (Phase 0 baseline). This plan does not implement product features.

**Status:** Not started. Requires approval of U-03A–E and the Phase 0 baseline.

---

## Tooling proposal evaluation (not approved)

| Component | Proposed choice | Status | Technical reasoning | Tradeoffs / compatibility |
|---|---|---|---|---|
| Runtime | Node.js 24 LTS | U-03A / P-20 | LTS, current Vite/Fastify/Playwright support | Verify native module and hosting support; pin `.nvmrc`/`engines` |
| Package manager | pnpm 10 | U-03A / P-20 | Strict dependency resolution, workspace efficiency | Some CI/hosting cache support differs; commit lockfile |
| Frontend | React 19 + Vite + TypeScript | Existing direction | Fast SPA, strong typing | React 19 peer ranges; Vite 6 config |
| API | Fastify | U-03B / P-21 | Fast, schema-friendly, Node-native | Smaller ecosystem than Express; plugin choices |
| Worker | Separate Node.js + Playwright | U-03D | Real browser process, isolation, egress control | Cannot run in edge/serverless-only runtime; container required |
| Queue | PostgreSQL + pg-boss | U-03C / P-22 | Fewer vendors; transactional with Postgres; retries/leases | Needs direct/session Postgres connection, not transaction pooler; queue tables must be service-only |
| DB/Auth/Storage | Supabase | Approved direction | Managed Postgres/Auth/Storage/RLS | Region/DPA unresolved (U-08/U-25) |
| Repository | pnpm workspace monorepo | P-11 | Shared schemas/types; independent runtimes | CI must build each app; no cross-app internal imports |

These are proposals. None is approved until U-03A–E are resolved.

## Global Constraints

- Node 24 LTS; pin with `.nvmrc`/`engines`. `[Proposed: U-03A]`
- pnpm 10 with committed lockfile; fallback npm only if approved. `[Proposed: U-03A]`
- Fastify API and pg-boss queue are proposals, not approvals. `[U-03B/U-03C]`
- TypeScript `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.
- No `VITE_` secret; server secrets only in server runtimes.
- No product features, schema, migrations, SQL, or Supabase cloud calls in Phase 1.
- No external website automation.
- No deployment to production.
- Every task ends with a passing check and a commit.
- No false “implemented” claims in docs.

## Review Focus

These are the failure modes most likely to bite later; each owning task must include a test:

1. A server-only secret accidentally imported into the web bundle.
2. The API starting without validating required environment variables.
3. The worker sharing a process/credential with the API.
4. CI passing while typecheck or tests are skipped.
5. A workspace package importing another app’s internals instead of the shared contract.
6. Auth middleware treating a customer session as staff (or vice versa).

---

## Target file structure

```text
formpilot/
├── apps/
│   ├── web/                 # React/Vite/Tailwind staff app + portal routes
│   ├── api/                 # Fastify trusted API
│   └── worker/              # Playwright/AI job runtime
├── packages/
│   ├── shared/              # domain types, Zod schemas, error codes, constants
│   ├── config/              # eslint/tsconfig/prettier shared config
│   └── testing/             # fixtures, test helpers
├── supabase/                # local config; migrations begin Phase 2 (not now)
├── docs/
│   ├── phase-0/
│   └── superpowers/plans/
├── .github/workflows/
├── package.json
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── .nvmrc
├── .env.example
└── README.md
```

---

## Task 1 — Monorepo and toolchain

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, `.npmrc`, `.gitignore`, `README.md`
- Create: `packages/config/package.json`, `packages/config/tsconfig.base.json`, `packages/config/eslint.config.js`, `packages/config/prettier.json`
- Test: `scripts/verify-workspace.mjs`

**Interfaces:**
- Produces: workspace names `@formpilot/web`, `@formpilot/api`, `@formpilot/worker`, `@formpilot/shared`, `@formpilot/config`, `@formpilot/testing`.
- Produces: root scripts `dev`, `build`, `lint`, `typecheck`, `test`, `format:check`.

- [ ] **Step 1:** Create workspace manifests with pinned package manager/Node.
- [ ] **Step 2:** Add shared tsconfig with strict flags.
- [ ] **Step 3:** Add ESLint/Prettier configs.
- [ ] **Step 4:** Add `verify-workspace` script that asserts all workspace packages resolve.
- [ ] **Step 5:** Run `pnpm install` and `pnpm verify:workspace`; expect success.
- [ ] **Step 6:** Commit.

**Acceptance:** Fresh clone installs from lockfile; all workspace packages resolve; no app code yet.

**Tests:** `verify-workspace` script; CI will run it.

**Risks:** Package manager choice is unresolved (U-03A); if npm is chosen, adjust workspace scripts before starting.

---

## Task 2 — Shared domain contracts

**Files:**
- Create: `packages/shared/src/index.ts`, `errors.ts`, `permissions.ts`, `env.ts`, `ids.ts`
- Create: `packages/shared/src/schemas/*.ts`
- Test: `packages/shared/src/*.test.ts`

**Interfaces:**
- Produces: `AppError` codes (`validation_error`, `unauthenticated`, `forbidden`, `not_found`, `conflict`, `consent_required`, `approval_required`, `stale_snapshot`, `rate_limited`).
- Produces: `StaffRole`, `CustomerPrincipal`, `Permission` constants matching `role-permission-matrix.md`.
- Produces: Zod env schemas for web/API/worker (separate exports; no secrets in web schema).
- Produces: branded UUID helpers.

- [ ] **Step 1:** Write failing tests for error serialization and permission constants.
- [ ] **Step 2:** Implement shared error envelope and permission constants.
- [ ] **Step 3:** Write failing tests for env validation (missing required var fails; unknown var behavior).
- [ ] **Step 4:** Implement env schemas; web schema rejects server-only keys.
- [ ] **Step 5:** Run tests; expect pass.
- [ ] **Step 6:** Commit.

**Acceptance:** Shared tests pass; web env schema contains no server secret; API/worker schemas require their own keys.

---

## Task 3 — Web application shell

**Files:**
- Create: `apps/web/index.html`, `src/main.tsx`, `src/App.tsx`, `src/vite-env.d.ts`, `src/styles.css`
- Create: `apps/web/vite.config.ts`, `apps/web/tsconfig.json`, `apps/web/tailwind.config.ts`, `apps/web/postcss.config.js`
- Create: `src/routes/` placeholders for staff and portal
- Test: `src/App.test.tsx`

**Interfaces:**
- Consumes: `@formpilot/shared` env schema and error types.
- Produces: mountable app with route groups `/app/*` (staff placeholder) and `/portal/*` (customer placeholder); no auth logic yet.

- [ ] **Step 1:** Write a smoke test that renders the app shell.
- [ ] **Step 2:** Implement Vite/React/Tailwind shell.
- [ ] **Step 3:** Add route placeholders and a health page.
- [ ] **Step 4:** Run test, typecheck, build; expect pass.
- [ ] **Step 5:** Verify bundle contains no server-only env names (`grep` check in CI).
- [ ] **Step 6:** Commit.

**Acceptance:** `pnpm --filter @formpilot/web build` succeeds; smoke test passes; bundle check clean.

**Review focus:** secret leakage.

---

## Task 4 — Trusted API skeleton

**Files:**
- Create: `apps/api/src/server.ts`, `src/app.ts`, `src/config/env.ts`, `src/http/errors.ts`, `src/http/request-id.ts`, `src/http/health.ts`
- Create: `apps/api/tsconfig.json`, `package.json`
- Test: `apps/api/src/app.test.ts`

**Interfaces:**
- Produces: `buildApp(deps)` returning a Fastify instance.
- Produces: `GET /health` and `GET /ready` with dependency status (no secrets).
- Produces: error envelope matching `api-contract.md`.
- Produces: request ID + structured logger with redaction.

- [ ] **Step 1:** Write failing health and error-envelope tests.
- [ ] **Step 2:** Implement `buildApp` with request ID, error handler, and redacted logger.
- [ ] **Step 3:** Add env validation on startup; fail fast on missing vars.
- [ ] **Step 4:** Run tests; expect pass.
- [ ] **Step 5:** Verify no service-role key appears in logs or responses.
- [ ] **Step 6:** Commit.

**Acceptance:** API starts only with valid env; `/health` returns 200; unknown route returns envelope with request ID.

---

## Task 5 — Worker skeleton

**Files:**
- Create: `apps/worker/src/main.ts`, `src/config/env.ts`, `src/runtime/health.ts`, `src/runtime/job-token.ts` (verification interface only)
- Create: `apps/worker/Dockerfile`, `package.json`, `tsconfig.json`
- Test: `apps/worker/src/job-token.test.ts`

**Interfaces:**
- Produces: worker process with no queue consumer yet; health check.
- Produces: `verifyJobToken(token): JobClaims` interface with `jobId`, `tenantId`, `applicationId`, `snapshotHash`, `integrationId`, `expiresAt`.
- Consumes: `@formpilot/shared` errors/env.

- [ ] **Step 1:** Write failing tests for expired/mismatched job tokens.
- [ ] **Step 2:** Implement token verification interface (no real signing keys).
- [ ] **Step 3:** Add health process and container definition.
- [ ] **Step 4:** Run tests/build; expect pass.
- [ ] **Step 5:** Verify worker cannot import API internals.
- [ ] **Step 6:** Commit.

**Acceptance:** Worker builds; token tests pass; no queue/automation exists. Worker runtime/hosting remains U-03D.

---

## Task 6 — Supabase integration boundary (no migrations)

**Files:**
- Create: `supabase/config.toml` (local settings only)
- Create: `docs/phase-0/supabase-setup-notes.md`
- Create: `packages/shared/src/db-types.placeholder.ts`
- Test: documentation check only

**Interfaces:**
- Produces: documented local Supabase setup and environment variable names.
- Does **not** create tables, SQL, migrations, buckets, or cloud resources.

- [ ] **Step 1:** Document local Supabase CLI prerequisites and commands.
- [ ] **Step 2:** Add `supabase/config.toml` with local project settings only.
- [ ] **Step 3:** Add placeholder type-generation note for Phase 2.
- [ ] **Step 4:** Verify no SQL/migration files exist.
- [ ] **Step 5:** Commit.

**Acceptance:** Local config documented; zero migrations; no cloud connection.

---

## Task 7 — Authentication boundary scaffolding

**Files:**
- Create: `apps/api/src/auth/principal.ts`, `src/auth/session.ts`, `src/auth/guards.ts`
- Create: `apps/web/src/auth/session-placeholder.ts`
- Test: `apps/api/src/auth/guards.test.ts`

**Interfaces:**
- Produces: `Principal = { type: 'staff'; userId; tenantId; role } | { type: 'customer'; userId; tenantId; customerId }`.
- Produces: `requireStaff(role?)`, `requireCustomer()`, `requireTenant()` guard interfaces.
- Does **not** implement Supabase login flows; that is Phase 3.

- [ ] **Step 1:** Write failing tests proving a customer principal cannot satisfy a staff guard and vice versa.
- [ ] **Step 2:** Implement principal types and guards with injected session resolver.
- [ ] **Step 3:** Add tenant-derived-from-session test (body tenant ignored).
- [ ] **Step 4:** Run tests; expect pass.
- [ ] **Step 5:** Commit.

**Acceptance:** Guard tests pass; no auth UI; no Supabase calls.

**Review focus:** customer/staff confusion.

---

## Task 8 — Environment and secrets strategy

**Files:**
- Create: `.env.example`, `docs/phase-0/environment-variables.md`
- Modify: `README.md`
- Test: `scripts/check-env-example.mjs`

**Interfaces:**
- Produces: documented variable matrix per runtime; placeholder-only `.env.example`.
- Produces: script that fails if a `VITE_` variable name matches a server secret pattern.

- [ ] **Step 1:** Document public vs server-only variables.
- [ ] **Step 2:** Add `.env.example` with placeholders (no real values).
- [ ] **Step 3:** Add check script and failing test for a secret-like `VITE_` name.
- [ ] **Step 4:** Run check; expect pass.
- [ ] **Step 5:** Commit.

**Acceptance:** No real secret in repo; check script passes; README quickstart accurate.

---

## Task 9 — Test harness and fixtures

**Files:**
- Create: `packages/testing/src/fixtures.ts`, `src/factories.ts`, `src/setup.ts`
- Create: `vitest.workspace.ts`
- Test: `packages/testing/src/factories.test.ts`

**Interfaces:**
- Produces: synthetic organization/customer/staff/application factories; no real PII.
- Produces: test setup with deterministic IDs/time.

- [ ] **Step 1:** Write failing factory tests (tenant/customer consistency).
- [ ] **Step 2:** Implement factories with synthetic data.
- [ ] **Step 3:** Configure Vitest workspace for web/api/worker/shared.
- [ ] **Step 4:** Run all tests; expect pass.
- [ ] **Step 5:** Commit.

**Acceptance:** `pnpm test` runs all packages; no real data.

---

## Task 10 — CI pipeline

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `.github/workflows/security.yml`
- Test: workflow lint (actionlint if available) and a deliberate failing branch check

**Interfaces:**
- Produces: CI stages install → lint → typecheck → test → build → secret scan → dependency audit.
- Produces: required checks for `main`.

- [ ] **Step 1:** Add CI workflow with frozen lockfile.
- [ ] **Step 2:** Add secret scanning and dependency audit.
- [ ] **Step 3:** Add bundle secret check.
- [ ] **Step 4:** Verify a failing test blocks merge (on a throwaway branch).
- [ ] **Step 5:** Commit.

**Acceptance:** CI fails on type/test/secret errors; no deployment job yet.

**Review focus:** skipped checks.

---

## Task 11 — Observability baseline

**Files:**
- Create: `apps/api/src/observability/logger.ts`, `src/observability/redact.ts`
- Create: `apps/worker/src/observability/logger.ts`
- Test: `redact.test.ts`

**Interfaces:**
- Produces: structured logger with redaction of tokens, cookies, authorization headers, document content keys.
- Produces: request/job correlation IDs.

- [ ] **Step 1:** Write failing redaction tests for secrets/PII keys.
- [ ] **Step 2:** Implement logger/redactor.
- [ ] **Step 3:** Wire API/worker request IDs.
- [ ] **Step 4:** Run tests; expect pass.
- [ ] **Step 5:** Commit.

**Acceptance:** Redaction tests pass; no secret in sample logs.

---

## Task 12 — Build and deployment manifests (no deploy)

**Files:**
- Create: `apps/api/Dockerfile`, `apps/worker/Dockerfile`, `apps/web/Dockerfile` or static build config
- Create: `docs/phase-0/deployment-runbook.md`
- Create: `.dockerignore`
- Test: local `docker build` (if Docker available) or documented limitation

**Interfaces:**
- Produces: reproducible container builds for API/worker; static web build.
- Does not deploy or create cloud resources.

- [ ] **Step 1:** Add multi-stage Dockerfiles with non-root users.
- [ ] **Step 2:** Document env/secrets injection.
- [ ] **Step 3:** Build images locally if Docker is available; otherwise record “not run.”
- [ ] **Step 4:** Commit.

**Acceptance:** Builds succeed locally or limitation recorded; no deploy.

---

## Task 13 — Documentation and runbooks

**Files:**
- Create/Modify: `README.md`, `docs/phase-0/development-runbook.md`, `docs/phase-0/security-checklist.md`
- Test: link check script

**Interfaces:**
- Produces: accurate local setup, commands, troubleshooting, security checklist.

- [ ] **Step 1:** Write runbook with exact commands.
- [ ] **Step 2:** Add security checklist for Phase 1 exit.
- [ ] **Step 3:** Add link checker.
- [ ] **Step 4:** Run checks; commit.

**Acceptance:** New developer can run install/lint/typecheck/test/build from docs.

---

## Task 14 — Phase 1 exit review

**Files:**
- Create: `docs/phase-0/phase-1-exit-report.md`

- [ ] **Step 1:** Verify all Phase 1 acceptance criteria with command output.
- [ ] **Step 2:** Record tests actually run vs not run.
- [ ] **Step 3:** Confirm no product features, SQL, cloud resources, or deployments.
- [ ] **Step 4:** List open decisions blocking Phase 2.
- [ ] **Step 5:** Stop for human approval.

**Acceptance:** Report is evidence-based; no claim of runtime validation beyond what ran.

---

## Dependency order

```text
Task 1 → Task 2 → Task 3/4/5 (parallel) → Task 6/7/8 → Task 9/10 → Task 11/12 → Task 13 → Task 14
```

Task 6 (Supabase config) can run after Task 1; it must not create SQL. Task 7 (auth boundary) can run after Task 2. Task 12 (containers) can run after Tasks 4/5.

## Phase 1 exit criteria

- Fresh clone → install → lint → typecheck → test → build all pass.
- CI required checks green; secret scan clean.
- Web bundle contains no server-only variables.
- API fails fast on missing env.
- Worker cannot import API internals and has no automation.
- No SQL, migrations, Supabase cloud calls, or deployments occurred.
- All docs accurately state “not implemented” where applicable.
- Open decisions blocking Phase 2 are listed and accepted.

## Explicitly not in Phase 1

Authentication UI, database schema, RLS, storage buckets, consent flows, AI integration, browser automation, product screens, billing, notifications.

## Risks

| Risk | Mitigation |
|---|---|
| Package manager/hosting not decided | U-03A–E are decision gates; use pnpm/Fastify/pg-boss only if approved; fallback npm if needed |
| Overbuilding the scaffold | Limit to health/shell/contracts; no product features |
| Secret leakage | Bundle checks, env schema, CI |
| Monorepo tooling churn | Pin versions and lockfile |
| CI green but untested | Required checks; deliberate failure test |
| Hosting choice forces rework | Keep API/worker container-portable |

## No implementation claim

This plan is not started. No files, packages, or infrastructure exist beyond this document.
