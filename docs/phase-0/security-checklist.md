# Security Checklist — Phase 1 Foundation (Gates 1–4)

**Scope:** Gates 1–4 are complete and committed locally. Gate 3 is accepted at `c40fd57`; Gate 4 Task 15 is committed at `c573abf`. The Task 14 Phase 1 exit review awaits human acceptance. This is a foundation/planning checklist, not a penetration test or legal review.

## Secrets and environment

- [ ] No `.env`, `.env.local`, credentials, tokens, private keys, or customer data committed.
- [ ] `.env.example` contains placeholders only.
- [ ] No server-only key uses a `VITE_` prefix.
- [ ] `pnpm check:env-example` passes.
- [ ] `pnpm check:vite-env` passes before build.
- [ ] `pnpm check:bundle-secrets` passes after build.
- [x] API startup requires `NODE_ENV`, `HOST`, `PORT`, and `LOG_LEVEL`; missing, empty, or invalid values fail fast.
- [ ] No Supabase URL/key, AI key, queue credential, or service-role key is present.

## Workspace and dependency boundaries

- [x] Workspace packages are `@formpilot/web`, `@formpilot/api`, `@formpilot/worker`, `@formpilot/shared`, `@formpilot/config`, and `@formpilot/testing`.
- [x] `apps/api` exists as the Gate 2 foundation; `apps/worker` exists as the Gate 3 foundation with separate AI/Browser entrypoints.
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

- [x] Gate 1 and Gate 2 complete; Gate 3 accepted and committed at `c40fd57`; Gate 4 Task 15 committed at `c573abf` and Gate 4 complete. Task 14 Phase 1 exit review awaits human acceptance.
- [x] U-03B, U-03D, U-34, U-35, and U-03C (queue contract/foundation) are approved; production queue backend selection and U-03E remain deferred; Playwright is deferred.
- [ ] `answer.md` and historical audit decisions unchanged.

## Gate 3 Worker Foundation (accepted and committed at c40fd57)

### Implemented and locally tested

- [x] Gate 3 implementation is separately authorized.
- [x] U-03D and U-34 approval records are present.
- [x] No `playwright` or `@playwright/test` dependency is installed.
- [x] No direct `pino` dependency; the minimal safe logger is used.
- [x] No `close-with-grace` dependency; native process signals are used.
- [x] No `pg-boss` dependency is installed; queue is mock/in-memory only.
- [x] Worker entrypoints run in explicit `health-only` mode and cannot claim, authorize, or execute jobs.
- [x] Job-execution mode requires authenticated identity and API dependencies and fails closed without them.
- [x] Test-only mock identity/API and queue modules are excluded from the production build.
- [x] Strict worker environment allowlist rejects unrecognized variables and common DB/Supabase/AI credential and connection patterns in both pools.
- [x] Rejected environment variables are removed from the provided environment object before application modules are dynamically loaded.
- [x] Job-token verification uses `jose@6.3.1`, EdDSA/Ed25519, JWKS, issuer/audience, expiry, bounded clock skew, bounded maximum lifetime, claim matrix, authorization-version binding, and runtime-issued authenticated-context binding.
- [x] The approved v2 contract (`token_version=2`) is implemented locally and v1 tokens are rejected. **U-35 / A-25 approved 2026-12-13.**
- [x] `authorization_version` is compared directly with the trusted execution context and passed to the revocation provider.
- [x] Submission tokens require two paired approval records with distinct approval IDs, distinct approval request IDs, and canonical `internal_review` then `customer` roles.
- [x] The production verifier hardcodes its private module-owned WeakSet check; no production-exported verifier factory or core accepts a caller-supplied authentication predicate, `allowTestProviders` flag, or equivalent policy. Plain objects, type casts, queue claims, and forged string markers are rejected at runtime.
- [x] Gate 3 exposes no production context-issuing factory. The production WeakSet remains empty until a separately reviewed authenticated API adapter is implemented.
- [x] Positive unit tests use the production verifier with a test-only mocked context predicate. The test-only authenticated-context boundary and fixtures live under `src/testing` and are excluded from the production build.
- [x] Production job execution remains disabled until a real authenticated API context adapter exists.
- [x] Revocation checks reject revoked/superseded tokens and fail closed when the provider is missing, errors, times out, or returns an unknown status.
- [x] Replay checks use an atomic insert-if-absent interface and fail closed when the store is missing, errors, or times out.
- [x] No signed token appears in queue payloads, URLs, logs, or browser storage.
- [x] Worker logging uses recursive redaction with case-insensitive key matching, arbitrary-string token/PEM/connection-string detection, PII keys, BigInt handling, depth limits, output-size limits, and prototype-key protection.
- [x] Worker health, graceful shutdown, concurrent shutdown handling, and job-scoped temporary-directory helpers exist.
- [x] Browser Worker contains isolation configuration only; no browser launch or external-site automation.
- [x] No AI provider calls or external submissions exist.

## Gate 4 Task 15 — Queue contract foundation (committed at c573abf; Gate 4 complete)

- [x] U-03C / A-26 approves the queue producer/consumer contract and foundation; no production queue vendor is approved.
- [x] Producer requests require an allowed job type, UUID tenant ID, opaque UUID payload reference, and bounded opaque idempotency key.
- [x] Idempotency is tenant-scoped; same-key/same-request returns the existing job and same-key/different-request is rejected.
- [x] Cross-tenant idempotency keys do not collide.
- [x] Concurrent enqueue is serialized by the test-only adapter's single-process critical section; no cross-process or restart durability is claimed.
- [x] Consumer leases bind worker ID, instance ID, job ID, and attempt; ack/nack/cancel reject wrong ownership.
- [x] Expired leases reject stale acknowledgement and are reaped to queued or failed state.
- [x] Queue states are `queued`, `leased`, `completed`, `failed`, and `cancelled`; invalid transitions are rejected.
- [x] Cancellation is represented in the lifecycle and prevents further claims.
- [x] Duplicate delivery does not create a second logical job.
- [x] Queue payloads contain references only; unsupported fields and non-opaque payload references are rejected before enqueue.
- [x] Queue foundation modules do not log payloads or raw customer data.
- [x] The API and worker test-only adapters live under `src/testing` and are excluded from production builds.
- [x] No production queue backend, API route, worker consumer wiring, durable queue, or job execution is introduced.

### Test/mock provider only

- [x] In-memory replay store lives under `src/testing`, is excluded from the production build, and is not exported from the production verifier module; the production verifier rejects test-kind stores.
- [x] Test revocation provider is defined in the test module, is not part of the production source or bundle, and the production verifier rejects test-kind providers.
- [x] Mock worker identity and mock API boundary live in `src/testing` and are excluded from the production build.
- [x] In-memory queue is under `src/testing`, is test-only, requires explicit tenant scope, and is excluded from the production build.
- [x] The generated worker `dist` contains no `testing` directory, no in-memory queue, and no exported verifier core with a caller-controlled authentication policy.

### Interface defined; no production provider

- [ ] Durable, shared replay store.
- [ ] Durable, shared revocation provider.
- [ ] Authenticated API execution-context provider.
- [ ] Production queue backend, durable queue storage, API route, and worker consumer wiring.

Production job execution must remain disabled until these providers exist. Multi-process and restart durability are not verified.

### Deferred to API/database authority

- [ ] Approval-event sequence, active/expiry/revocation state, and immutable approval evidence.
- [ ] Consent revalidation and immutable snapshot verification.
- [ ] Submission authorization transaction, revocation transaction, and ascending-ID lock ordering.
- [ ] Dispatch-intent recording, external request issuance, reconciliation, and `needs_review`.
- [ ] Prevention of blind retries after external dispatch begins.

The worker does not independently prove that an approval is currently valid.

### Deferred to future browser execution

- [ ] Browser launch, Playwright integration, external-site automation, and AI provider calls.

### Not verified

- [ ] Docker image builds; Docker is unavailable in this environment.
- [ ] Real API/queue integration.
- [ ] Shared replay/revocation behavior across processes or restarts.
- [ ] Production worker identity authentication.
- [ ] Operating-system-level process isolation.
