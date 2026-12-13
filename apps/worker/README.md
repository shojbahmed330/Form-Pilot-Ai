# FormPilot Worker Foundation (Gate 3)

This package contains the accepted mock-only worker foundation (Gate 3) and the committed queue contract foundation (Gate 4 Task 15, `c573abf`). It is not a production worker, production queue consumer, browser automation runtime, or AI runtime.

## Status matrix

### Implemented and locally tested

- Separate AI and Browser entrypoints.
- Explicit `health-only` runtime mode. The entrypoints currently use this mode.
- Strict environment-variable allowlist plus a bounded regeneration/removal pass.
- Health (`/health`) and readiness (`/ready`) endpoints.
- Graceful shutdown lifecycle, including concurrent shutdown requests.
- Worker-scoped temporary directory creation and cleanup.
- Minimal structured logger with recursive redaction.
- Job-token signature, issuer/audience, algorithm, timing, claim-matrix v2, authorization-version, runtime-issued authenticated-context, paired-approval, revocation, and replay checks.
- **Approved v2 contract:** `token_version=2` is implemented locally and v1 tokens are rejected. U-35 / A-25 approved 2026-12-13.
- **Queue contract foundation:** U-03C / A-26 approved 2026-12-13 for the producer/consumer contract only; Task 15 is committed at `c573abf`, Gate 4 is complete, and Phase 1 acceptance awaits Task 14 human review. No production queue backend is selected.
- Test-only in-memory queue in `src/testing` with mandatory tenant scope, lease, retry, cancellation, pool-affinity, duplicate-delivery, and explicit lease-reaping behavior.

### Test/mock only

- `InMemoryJtiReplayStore` in `src/testing`.
- Test revocation provider used by unit tests.
- Mock worker identity resolver in `src/testing`.
- Mock worker API boundary in `src/testing`.
- In-memory queue adapter.

The production verifier factory always rejects test-kind replay and revocation providers. It hardcodes the production WeakSet check and exposes no caller-controlled authentication predicate or `allowTestProviders` policy. Positive unit tests use the production verifier with a test-only mocked context predicate and durable-labeled test fixtures under `src/testing`; no permissive verifier policy is exported from production code.

### Interface defined; no production provider

- Durable, shared replay store.
- Durable, shared revocation provider.
- Authenticated API execution-context provider.
- Production queue backend and durable queue storage.
- Production queue consumer wiring.

No Redis, PostgreSQL, Supabase, or other external infrastructure is authorized or implemented. Until a real shared provider and authenticated API boundary exist, production job execution must remain disabled. The current entrypoints run in `health-only` mode and cannot claim, authorize, or execute jobs.

### Deferred to API/database authority

The worker does not independently prove that an approval is currently valid. The following remain authoritative API/database responsibilities:

- application and approval row locking;
- approval-event sequence validation;
- approval active/expiry/revocation state;
- consent revalidation;
- immutable snapshot verification;
- revocation transaction;
- submission authorization transaction;
- dispatch-intent recording;
- external request issuance;
- reconciliation and `needs_review`;
- prevention of blind retries after external dispatch begins.

Token claims are structurally validated and bound to an authenticated execution context. They are not a substitute for the API/database authorization transaction.

### Deferred to future browser execution

- External website navigation and form filling.
- Dispatch-intent and external-request recording.
- Submission reconciliation.
- Browser launch and Playwright integration.

### Not verified

- Docker image builds. Docker is unavailable in the current environment.
- Real API or queue integration.
- Real shared replay/revocation behavior across processes or restarts.
- Production worker identity authentication.
- Multi-process or restart durability.

## Runtime modes

`startWorker` requires an explicit mode:

- `health-only` — starts health, readiness, logging, lifecycle, and temporary-directory management only. It does not claim, authorize, or execute jobs. The current entrypoints use this mode.
- `job-execution` — requires an authenticated identity resolver, API client, and authenticated context boundary. No such production provider is implemented in Gate 3, so this mode fails closed without them.

The concurrency gate and `WORKER_JOB_TIMEOUT_MS` are primitives for a later authorized runtime path; they are not an execution loop.

## Trusted context boundary

The production verifier hardcodes the module-private production WeakSet check. Gate 3 exposes **no production context-issuing factory** and **no production-exported verifier core that accepts a caller-supplied authentication predicate or test-provider policy**; the production WeakSet remains empty until a separately reviewed authenticated API adapter is added.

Positive unit tests use the production verifier with a test-only mocked context predicate. The test-only context boundary and durable-labeled fixtures live under `src/testing`. A plain object, type cast, raw queue claim, forged `provenance` string, or test-only context is rejected by the real production verifier.

## Queue consumer contract (Gate 4 Task 15)

U-03C / A-26 approves the queue contract and foundation only. Task 15 is committed at `c573abf`; Gate 4 is complete; Phase 1 acceptance awaits Task 14 human review. No production queue backend, API route, durable queue, or worker consumer wiring exists.

- `apps/worker/src/queue/consumer.ts` defines the typed `QueueConsumer` boundary and the explicit `queued`, `leased`, `completed`, `failed`, `cancelled` state machine.
- `apps/worker/src/testing/in-memory-queue-consumer.ts` is a clearly identified test-only adapter. It is single-process and non-durable.
- Leases bind worker ID, instance ID, job ID, and attempt. Heartbeat, ack, nack, and cancel reject wrong ownership and expired leases.
- Duplicate enqueue with the same tenant, idempotency key, and logical request returns the existing job; conflicting reuse is rejected.
- Queue claims carry references only, not raw customer PII. The queue foundation does not log payloads or raw customer data.
- The worker entrypoints remain `health-only`; no production consumer or job execution is wired.

The pg-boss, SQS, Redis, Supabase Queues, and RabbitMQ options remain unapproved. Production queue vendor selection and durable behavior are deferred.

## Token contract remediation fields

The implementation uses the **approved v2 contract (U-35 / A-25)**. See `docs/phase-0/adr-021-job-token-v2-proposal.md`. V1 tokens are rejected.

- `token_version: 2`; v1 tokens are rejected.
- `authorization_version`: positive integer, directly compared with the trusted context and passed to the revocation provider.
- `instance_id`: worker instance identity bound to the lease and verification context.
- `approvals`: exactly two paired records:

```ts
{
  approvalId: string;
  approvalRequestId: string;
  role: "internal_review" | "customer";
}
```

Submission tokens require exactly one `internal_review` record followed by one `customer` record, two distinct approval IDs, and two distinct approval request IDs. A role swap is rejected even when context mirrors the swap.

The verifier cannot prove that the underlying approval rows are active or unexpired without the API/database transaction.

## Credential boundary limitations

`parseWorkerEnv` uses a strict allowlist of worker configuration and documented harmless runtime variables. Unrecognized variables and common credential/connection patterns are rejected. The error lists only variable names, never values.

`loadWorkerEnv` also removes rejected variables from the provided environment object before the entrypoint dynamically loads application modules. This is not operating-system-level process isolation, and it cannot remove secrets that were already consumed elsewhere in the process.

## Deletion worker runtime (local Phase 2)

The customer deletion runtime is a separate, server-only entrypoint and does not change the existing AI/Browser health-only entrypoints.

```bash
pnpm --filter @formpilot/worker build
pnpm --filter @formpilot/worker start:deletion
```

Required environment (validated by `src/config/deletion-env.ts`):

- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `DELETION_WORKER_ID`, `DELETION_TOMBSTONE_HMAC_KEY`, `DELETION_LEDGER_PATH`
- optional bounded values for health host/port, interval, gate retry, lease, attempts, retry delays, backup retention, PITR, and log level

The runtime starts `/health` first, runs the external-ledger restore replay, and keeps `/ready` at 503 until replay succeeds. Only then does it start the deletion loop and deadline monitor. A corrupted ledger or unavailable database leaves readiness blocked and keeps customer access blocked. Graceful shutdown stops the gate retry, monitor, deletion loop, and health server.

The dedicated runtime is locally verified against Supabase/PostgreSQL. It is **not deployed**, and the existing AI/Browser entrypoints remain health-only.

## Commands

```bash
pnpm --filter @formpilot/worker typecheck
pnpm --filter @formpilot/worker test
pnpm --filter @formpilot/worker build
```
