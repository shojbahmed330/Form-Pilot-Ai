# Phase 1 — Repository and Application Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create a buildable, testable, secure monorepo foundation for FormPilot AI without implementing product features or database migrations.

**Architecture:** A workspace monorepo with separate `web`, `api`, and `worker` runtimes, shared schemas/types, and a `supabase/` integration boundary. The API is the trusted authorization layer; the worker is a separate constrained runtime; the web app never holds server secrets.

**Tech Stack:** Node.js 26 LTS (baseline 26.13.0, policy 26.x), pnpm 12.27.0 workspace monorepo, React 19, Vite 6, TypeScript 5.8 strict, Tailwind CSS; Fastify 5.12.9 (API, approved U-03B); worker runtime approved (U-03D) with separate AI/Browser entrypoints; queue contract/foundation approved (U-03C / A-26) with no production vendor selected; Playwright deferred.

**Spec:** `docs/phase-0/` (Phase 0 baseline). This plan does not implement product features.

**Status:** Gate 1 and Gate 2 are implemented, committed, and pushed; Gate 2 is at `d89c64c`. Gate 3 is accepted and committed at `c40fd57`. Gate 4 Task 15 is committed at `c573abf`; Gate 4 is complete. The Task 14 Phase 1 exit review report is produced and awaiting human acceptance; Phase 1 is not yet accepted. Production queue backend selection remains deferred. U-03E is required only before production hosting.

---

## Staged approval gates

Every gate requires **explicit human approval**. A proposed technology is not approved because it appears in this plan.

| Gate | Scope | Required decision | Allowed work | Not allowed |
|---|---|---|---|---|
| **Gate 1 — Repository and Toolchain Foundation** | Monorepo, workspace config, shared config, basic CI, env/test scaffolding | **U-03A approved** (Node 26 / pnpm 12.27.0); Gate 1 complete at `8b48b81` | Repository structure, workspace config, shared TS/lint/config, minimal web shell with no product screens, basic CI, env contract, test harness, docs | Product features, database schema, migrations, cloud resources |
| **Gate 2 — API Foundation** | Trusted API skeleton and foundational tests (committed/pushed at `d89c64c`) | **U-03B approved** (Fastify 5.12.9); Gate 2 complete | API health/error/env/request-ID skeleton, auth principal/guards, API structured logging/redaction, API workspace/build/CI integration, API container | Product endpoints, schema, queue, worker or web changes, browser automation |
| **Gate 3 — Worker Foundation** | Isolated worker skeleton and security boundaries (accepted and committed at `c40fd57`) | **U-03D approved** (worker runtime) **plus U-34 approved** (job-token contract v1) **plus U-35 approved** (job-token contract v2); commit created, push not authorized | Worker process/health, job-token verification with `jose`, mock identity/queue, worker logging/redaction, container boundary, no automation | Playwright/browser launch, real queue, external sites, AI provider calls |
| **Gate 4 — Queue Integration** | Queue contract and foundation implemented and committed at `c573abf`; production backend deferred | **U-03C approved** (queue contract/foundation, A-26); Gate 4 complete; Task 14 Phase 1 exit review awaiting human acceptance | Queue producer/consumer contracts, tenant-scoped idempotency, lease/ack/nack/cancel tests, test-only adapter; no product jobs | Production queue vendor, durable wiring, API routes, worker execution |
| **Production hosting** | Selecting/provisioning production hosts | **U-03E** (production hosting provider) | Production topology decision and provisioning approval | Provisioning production before approval; blocking local Gate 1 work |

**Gate mapping to tasks:** Gate 1 = Tasks 1, 2, 3, 6, 8, 9, 10, 13. Gate 2 = Tasks 4, 7, 11 (API observability only), API workspace/build/CI integration, and the API container portion of Task 12. Gate 3 = Task 5 (including worker observability), the job-token contract tests, and the worker container portion of Task 12. Gate 4 = Task 15. Task 14 is the final gate review after the approved gates. U-03E does not block local foundation work; it blocks production hosting.

Gate 2 workspace/build/CI integration includes updating `scripts/verify-workspace.mjs`, the root build/typecheck/test scripts as needed, and CI so `@formpilot/api` is included. No deployment is part of Gate 2.

**Gate 3 dependency:** U-03D and U-34 are approved. Gate 3 may use a mock issuer, mock worker identity, and a mock/in-memory queue adapter. End-to-end token issuance still requires a separately authorized API extension; the Gate 2 API currently has no internal worker endpoints. If end-to-end issuance is required, a separate API authorization is a prerequisite.

Node 26 LTS, pnpm 12.27.0, and the pnpm workspace monorepo are approved (A-21). Fastify 5.12.9 is approved (U-03B / A-22). Worker runtime is approved (U-03D / A-23); the job-token contract v1 is approved (U-34 / A-24) and v2 is approved (U-35 / A-25); U-03C approves the queue contract/foundation (A-26). Playwright is deferred; pg-boss remains **proposed** and is not approved by U-03C.

## Gate 3 shared job-token contract (v1, approved U-34 / A-24)

API and worker must consume the same versioned contract from `@formpilot/shared`.

**Header:** `alg=EdDSA` (Ed25519 only), `typ=JWT`, `kid` = RFC 7638 JWK thumbprint.

**Claims:**

| Claim | `ai_extract` | `ai_map` | `submit` |
|---|---|---|---|
| `iss` = `formpilot-api` | Required | Required | Required |
| `aud` = `formpilot-worker` | Required | Required | Required |
| `sub` = job UUID | Required | Required | Required |
| `jti` | Required | Required | Required |
| `iat`, `nbf`, `exp` | Required | Required | Required |
| `token_version` = `1` | Required | Required | Required |
| `tenant_id`, `customer_id`, `application_id` | Required | Required | Required |
| `job_type` | `ai_extract` | `ai_map` | `submit` |
| `scope` | `ai.extract` | `ai.map` | `submission.execute` |
| `attempt` | Required | Required | Required |
| `worker_id` | Required | Required | Required |
| `lease_id` | Required | Required | Required |
| `worker_pool` | `ai` | `ai` | `browser` |
| `document_version_ids` | Required | Optional | Absent |
| `form_template_version_id` | Absent | Required | Absent |
| `snapshot_id`, `snapshot_hash` | Absent | Absent | Required |
| `integration_id` | Absent | Absent | Required, non-null |
| `approval_request_ids` | Absent | Absent | Required; exactly two |
| `approval_ids` | Absent | Absent | Required; exactly two |

**Per-job-type rules:**

- `ai_extract` must not contain submission snapshot, integration, or approval claims.
- `ai_map` must not contain submission snapshot, integration, or approval claims; document version references may be included where needed.
- `submit` requires `snapshot_id`, a 64-character `snapshot_hash`, a non-null `integration_id`, and exactly one internal-review and one customer approval. Approval types and active state are revalidated against authoritative database state.

**Approved v2 revision:** The implementation uses the approved v2 contract with `token_version=2`, `authorization_version`, `instance_id`, and paired `approvals` records. U-35 / A-25 approved 2026-12-13. V1 tokens are rejected by the v2 verifier.

**Contract rules:**

1. EdDSA/Ed25519 asymmetric signing; API holds the private key, worker verifies public keys/JWKS.
2. Default lifetime 300 seconds; 30-second clock skew; maximum 15 minutes. Heartbeat refresh issues a new `jti`.
3. Claim-time issuance only. Never include a signed token in queue payloads.
4. Track `jti` hashes, job ID, attempt, worker ID, lease ID, expiry, and revocation state. Reject expired, revoked, superseded, replayed, or lease-mismatched tokens.
5. Key rotation uses overlapping `kid`s; unknown/invalid `kid` fails closed. Proposed 90-day rotation; emergency rotation can revoke the old key.
6. Worker identity and lease ownership must be verified. A valid token is not sufficient authorization; API/database state revalidation remains authoritative.
7. Worker does not implement RBAC or invent authorization policy; it validates the contract and defers to the database authorization transaction.
8. Never log raw tokens or place them in URLs, queue payloads, browser storage, logs, or error responses.
9. API and worker share contract tests and fixtures; token version changes require a new approved contract version.

**Gate 3 boundary:** `jose@6.3.1` is approved for token verification. Gate 3 uses a mock issuer and fixtures; it does not implement token signing or API internal endpoints. End-to-end issuance requires a separately authorized API extension.

**Remediation boundary:** Durable replay and revocation providers are interfaces only. The production verifier hardcodes the production WeakSet check and always rejects test-kind replay/revocation providers; no production-exported verifier core accepts a caller-controlled authentication policy. Positive unit tests use the production verifier with a test-only mocked context predicate and durable-labeled fixtures under `src/testing`. Runtime job execution is deferred; production token execution must fail closed until durable shared providers and an authorized API/queue path exist.

## Approved job-token contract v2 (U-35 / A-25)

**Status:** **Approved (U-35 / A-25), 2026-12-13.**

V2 differs from approved v1 as follows:

- `token_version` changes from `1` to `2`.
- Adds required `authorization_version` (positive integer) for revocation/supersession binding.
- Adds required `instance_id` for worker-instance and lease binding.
- Replaces `approval_request_ids`, `approval_ids`, and `approval_roles` with exactly two paired `approvals` records, each containing `approvalId`, `approvalRequestId`, and `role`.
- Enforces canonical approval order (`internal_review`, then `customer`) and distinct approval/request IDs.
- Requires a runtime-issued authenticated execution context from a private trust boundary; a plain object, string, boolean, enum, or type-level marker is not authentication.
- Rejects v1 tokens; there is no ambiguous dual-version verifier.

The API issuer, token fixtures, and worker must move to v2 together. Production job execution remains disabled until a real authenticated API adapter and durable replay/revocation providers exist.

**Proposal record:** [`adr-021-job-token-v2-proposal.md`](adr-021-job-token-v2-proposal.md)

## Gate 3 dependency decisions

| Dependency | Status |
|---|---|
| `jose@6.3.1` | **Approved** and installed for Gate 3 token verification |
| `playwright@1.66.0` | **Deferred; not approved** |
| `@playwright/test@1.66.0` | **Deferred; not approved** |
| `pino@10.4.0` | **Not approved**; use a minimal safe logger |
| `pg-boss@12.41.0` | **Not approved**; U-03C approves the queue contract/foundation only; vendor selection deferred |
| `close-with-grace@2.5.0` | **Deferred**; use native process signals |
| Existing TypeScript, Vitest, `@types/node`, and workspace packages | Reuse existing versions |

## Tooling evaluation (approved statuses marked)

| Component | Proposed choice | Status | Technical reasoning | Tradeoffs / compatibility |
|---|---|---|---|---|
| Runtime | Node.js 26 LTS (baseline 26.13.0) | **Approved (A-21)** | LTS; runtime policy 26.x; supports Vite/Fastify/Playwright | Pin exact baseline in project and CI |
| Package manager | pnpm 12.27.0 workspace | **Approved (A-21)** | Strict dependency resolution, workspace efficiency | Exact pinning; commit lockfile; CI uses same version |
| Frontend | React 19 + Vite + TypeScript | Existing direction | Fast SPA, strong typing | React 19 peer ranges; Vite 6 config |
| API | Fastify 5.12.9 | **Approved (U-03B / A-22)** | Fast, schema-friendly, Node-native | Smaller ecosystem than Express; plugin choices |
| Worker | Separate Node.js AI and Browser Workers | **Approved (U-03D / A-23)**; Playwright deferred | Worker isolation and API-mediated state | No application DB/service role; Playwright not installed |
| Queue | PostgreSQL + pg-boss (proposed) | **Contract approved (U-03C / A-26)**; production vendor deferred | Fewer vendors; transactional with Postgres; retries/leases | Needs direct/session Postgres connection, not transaction pooler; queue tables must be service-only |
| DB/Auth/Storage | Supabase | Approved direction | Managed Postgres/Auth/Storage/RLS | Region/DPA unresolved (U-08/U-25) |
| Repository | pnpm workspace monorepo | **Approved (A-21)** | Shared schemas/types; independent runtimes | CI must build each app; no cross-app internal imports |

Node 26 and pnpm 12.27.0 are approved. Fastify 5.12.9 is approved (U-03B / A-22); worker runtime is approved (U-03D / A-23); job-token contract v1 is approved (U-34 / A-24) and v2 is approved (U-35 / A-25); U-03C approves the queue contract/foundation (A-26). Playwright is deferred; pg-boss remains proposed and is not approved by U-03C.

## Global Constraints

- Node.js 26 LTS; baseline `26.13.0`; runtime policy `26.x`; pin exact version in project and CI configuration. `[Approved: A-21]`
- pnpm `12.27.0`; pnpm workspace monorepo; commit lockfile; exact version pinning in project and CI. `[Approved: A-21]`
- Project pinning: `.nvmrc = 26.13.0`, `engines.node = 26.x`, `packageManager = pnpm@12.27.0`. CI pinning: Node `26.13.0`, pnpm `12.27.0`.
- Fastify 5.12.9 API approved (U-03B / A-22); worker runtime approved (U-03D / A-23); job-token contract v1 approved (U-34 / A-24) and v2 approved (U-35 / A-25); queue contract/foundation approved (U-03C / A-26). Playwright is deferred; pg-boss queue remains proposed, not approved. `[U-03C]`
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

- [ ] **Step 1:** Create workspace manifests with Node `26.13.0` (policy `26.x`), pnpm `12.27.0`, and exact pinning in project/CI config.
- [ ] **Step 2:** Add shared tsconfig with strict flags.
- [ ] **Step 3:** Add ESLint/Prettier configs.
- [ ] **Step 4:** Add `verify-workspace` script that asserts all workspace packages resolve.
- [ ] **Step 5:** Run `pnpm install` and `pnpm verify:workspace`; expect success.
- [ ] **Step 6:** Commit.

**Acceptance:** Fresh clone installs from lockfile using Node 26.13.0 and pnpm 12.27.0; all workspace packages resolve; no app code yet.

**Tests:** `verify-workspace` script; CI will run it.

**Risks:** Node 26/pnpm 12.27.0 are approved; exact pinning must be kept aligned across local, CI, and hosting.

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

## Task 5 — Worker skeleton and observability

**Files:**
- Create: `apps/worker/src/ai/main.ts`, `apps/worker/src/browser/main.ts`, `src/config/env.ts`, `src/runtime/health.ts`, `src/runtime/job-token.ts` (verification interface only)
- Create: `apps/worker/src/observability/logger.ts`
- Create: `apps/worker/Dockerfile.ai`, `apps/worker/Dockerfile.browser`, `package.json`, `tsconfig.json`
- Test: `apps/worker/src/runtime/job-token.test.ts`, `apps/worker/src/observability/logger.test.ts`

**Interfaces:**
- Produces: worker process with no queue consumer yet; health/readiness check.
- Produces: worker structured logger with redaction and job correlation IDs.
- Produces: `createJobTokenVerifier({ jwks, replayStore, revocationProvider })` with `verify(token, context, { now? }): JobTokenClaims` enforcing the approved v2 contract: `iss`, `aud`, `sub` (job ID), `jti`, `token_version=2`, `authorization_version`, `tenant_id`, `customer_id`, `application_id`, `job_type`, `scope`, `attempt`, `worker_id`, `instance_id`, `lease_id`, `worker_pool`, paired approval evidence, `kid`, expiry, revocation, and replay.
- Produces: runtime-issued authenticated context from a module-owned WeakSet; plain objects and queue claims are rejected. The production verifier hardcodes the private WeakSet check, and Gate 3 exposes no production context-issuing factory or verifier core accepting a caller-controlled authentication predicate. A caller-supplied fake boundary object or injected policy argument cannot bypass it.
- Produces: trusted-context binding for job, tenant, customer, application, snapshot, integration, authorization version, approvals, worker pool, worker, instance, lease, and attempt.
- Produces: explicit `health-only` runtime mode; job execution requires authenticated identity/API dependencies and an authenticated context boundary.
- Consumes: `@formpilot/shared` job-token contract, errors/env.

- [x] **Step 1:** U-03D and U-34 are approved; Gate 3 implementation authorization received.
- [x] **Step 2:** Write failing tests for expired/mismatched/wrong-audience/wrong-issuer/unknown-kid/replayed/revoked/superseded tokens.
- [x] **Step 3:** Implement token verification against the shared contract and mock public keys.
- [x] **Step 4:** Add health process and container definitions.
- [x] **Step 5:** Add worker structured logger with redaction and job correlation IDs.
- [x] **Step 6:** Run tests/build; expect pass.
- [x] **Step 7:** Verify worker cannot import API internals or implement its own RBAC.
- [x] **Step 8:** Remediate independent-review findings C1-C4, H2/H3, H4/H5, H8/H9, and runtime hardening.
- [x] **Step 9:** Commit. Gate 3 is accepted and committed at `c40fd57`; push is not authorized.

**Acceptance:** Worker builds; contract tests pass; tokens fail closed on bad issuer/audience/expiry/claims/kid, revoked/superseded state, unavailable revocation/replay providers, context mismatch, and replay; submission tokens require two distinct approval IDs and one internal-review plus one customer role; worker logs redact tokens and PII; worker does not issue tokens or duplicate authorization policy. Durable replay/revocation providers and end-to-end runtime execution are deferred and fail closed. Worker runtime/hosting is approved (U-03D / A-23); production hosting remains U-03E. Playwright is deferred; no browser launch is part of Gate 3.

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
- Test: `apps/api/src/auth/guards.test.ts`

**Gate boundary:** Gate 2 is API-only. A web session placeholder is deferred to a later Web integration task or approved phase; Gate 2 must not modify `apps/web`.

**Interfaces:**
- Produces: `Principal = { type: 'staff'; userId; tenantId; role } | { type: 'customer'; userId; tenantId; customerId }`.
- Produces: `requireStaff(role?)`, `requireCustomer()`, `requireTenant()` guard interfaces.
- Does **not** implement Supabase login flows; that is Phase 3.

- [ ] **Step 1:** Write failing tests proving a customer principal cannot satisfy a staff guard and vice versa.
- [ ] **Step 2:** Implement principal types and guards with injected session resolver.
- [ ] **Step 3:** Add tenant-derived-from-session test (body tenant ignored).
- [ ] **Step 4:** Run tests; expect pass.
- [ ] **Step 5:** Commit.

**Acceptance:** Guard tests pass; no auth UI; no Supabase calls; no `apps/web` changes.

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

## Task 11 — API observability baseline

**Files:**
- Create: `apps/api/src/observability/logger.ts`, `src/observability/redact.ts`
- Test: `apps/api/src/observability/redact.test.ts`

**Interfaces:**
- Produces: API structured logger with redaction of tokens, cookies, authorization headers, document content keys.
- Produces: API request correlation IDs.

**Gate boundary:** Worker observability is not a Gate 2 deliverable. The worker logger and job correlation IDs are part of Task 5 under Gate 3.

- [ ] **Step 1:** Write failing API redaction tests for secrets/PII keys.
- [ ] **Step 2:** Implement API logger/redactor.
- [ ] **Step 3:** Wire API request IDs.
- [ ] **Step 4:** Run tests; expect pass.
- [ ] **Step 5:** Commit.

**Acceptance:** API redaction tests pass; no secret in sample API logs. No `apps/worker` files are created by this task.

---

## Task 12 — Build and deployment manifests (no deploy)

**Files:**
- Create: `apps/api/Dockerfile`, `apps/worker/Dockerfile.ai`, `apps/worker/Dockerfile.browser`, `apps/web/Dockerfile` or static build config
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

## Task 15 — Queue integration (Gate 4 only)

**Status:** U-03C / A-26 approved 2026-12-13 for the queue contract and foundation. Task 15 is implemented and committed at `c573abf`; Gate 4 is complete. The Task 14 Phase 1 exit review report is awaiting human acceptance. Production queue backend selection, API routes, durable wiring, and worker execution remain deferred.

**Files:**
- Update: `packages/shared/src/jobs.ts` (queue contract and state types)
- Create: `apps/api/src/queue/enqueue.ts`
- Create: `apps/worker/src/queue/consumer.ts`
- Test: `apps/api/src/queue/enqueue.test.ts`
- Test: `apps/worker/src/queue/consumer.test.ts`
- Test-only: `apps/api/src/testing/in-memory-queue-producer.ts`
- Test-only: `apps/worker/src/testing/in-memory-queue-consumer.ts`

**Interfaces:**
- Produces: `createJobEnqueuer(producer).enqueueJob({ jobType, tenantId, payloadRef, idempotencyKey })`.
- Produces: `QueueConsumer` lease/ack/nack/cancel boundary and explicit queue state machine.
- Consumes: `@formpilot/shared` queue and job types.

- [x] **Step 1:** Confirm U-03C is explicitly approved. Approved 2026-12-13 as U-03C / A-26 for the queue contract/foundation; no production backend selected.
- [x] **Step 2:** Write failing idempotency/lease/cancel tests.
- [x] **Step 3:** Implement queue skeleton with no product jobs.
- [x] **Step 4:** Verify jobs carry IDs only, no raw PII.
- [x] **Step 5:** Run tests; expect pass.
- [x] **Step 6:** Commit. Committed at `c573abf`.

**Acceptance:** Queue foundation works against the approved contract; duplicate idempotency key returns the existing job or rejects a conflicting logical request; cancellation is honored; no product AI/submission job is implemented. The test-only in-memory adapter is single-process and non-durable. No production queue backend or consumer wiring is selected.

---

## Dependency order

```text
Gate 1: Task 1 → Task 2 → Task 3/6/8/9/10/13
Gate 2 (U-03B approved): Task 4 → Task 7 → Task 11 (API observability only) → API container (Task 12)
Gate 3 (U-03D/U-34 approved; separate authorization): Task 5 (including worker observability) → worker container (Task 12)
Gate 4 (U-03C approved for the queue contract): Task 15
Final: Task 14 after the approved gates
```

Task 6 (Supabase config) can run after Task 1; it must not create SQL. Task 7 (auth boundary) can run after Task 2 and is API-only. Task 12 (containers) is split: API container in Gate 2, worker container in Gate 3. Gate 3 may use a mock token issuer and mock queue; real token issuance requires a separately authorized API extension.

## Phase 1 exit criteria

- All approved gates' acceptance criteria pass; unapproved gates are not started.
- CI required checks green; secret scan clean.
- Web bundle contains no server-only variables.
- API fails fast on missing env (Gate 2).
- API logging/redaction tests pass (Gate 2).
- Worker cannot import API internals and has no automation (Gate 3).
- Worker logging/redaction tests pass (Gate 3).
- Job-token contract tests fail closed on bad issuer/audience/expiry/claims/kid (Gate 3).
- Queue skeleton has no product jobs (Gate 4).
- No SQL, migrations, Supabase cloud calls, or deployments occurred.
- All docs accurately state “not implemented” where applicable.
- Open decisions blocking Phase 2 are listed and accepted.

## Explicitly not in Phase 1

Authentication UI, database schema, RLS, storage buckets, consent flows, AI integration, browser automation, product screens, billing, notifications.

## Risks

| Risk | Mitigation |
|---|---|
| Package manager/hosting not decided | Node/pnpm/Fastify/worker runtime and job-token contracts approved; U-03C queue contract approved with production vendor deferred; Playwright deferred; U-03E is a decision gate; pg-boss is not approved |
| Overbuilding the scaffold | Limit to health/shell/contracts; no product features |
| Secret leakage | Bundle checks, env schema, CI |
| Monorepo tooling churn | Pin versions and lockfile |
| CI green but untested | Required checks; deliberate failure test |
| Hosting choice forces rework | Keep API/worker container-portable |

## Current implementation status

Gate 1 and Gate 2 are implemented, committed, and pushed; Gate 2 is at `d89c64c`. Gate 3 is accepted and committed at `c40fd57`. Gate 4 Task 15 is committed at `c573abf`; Gate 4 is complete. The Task 14 Phase 1 exit review report is produced and awaiting human acceptance; Phase 1 is not yet accepted. Production queue backend selection remains deferred. U-03E remains unresolved. Playwright is deferred.

The API foundation exists. The worker foundation exists locally with mock identity/queue boundaries, EdDSA token verification, revocation/replay interfaces, authorization-version and authenticated-context binding, health, logging, and lifecycle handling. The entrypoints run in explicit health-only mode and cannot execute jobs. The in-memory replay store, test revocation provider, mock identity/API modules, and in-memory queue are test-only. Durable replay/revocation providers, an authenticated API context provider, and runtime job execution are not implemented; production job execution must fail closed until they are authorized. No real queue, database schema, SQL, Supabase cloud, authentication login flow, AI provider call, browser automation, or deployment exists. Historical Gate 1 and Gate 2 evidence is recorded in the committed repository and earlier reports; this plan remains a forward-looking specification.
