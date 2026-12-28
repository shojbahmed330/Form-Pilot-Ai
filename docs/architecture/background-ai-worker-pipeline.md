# Background AI extraction/mapping pipeline (Owner Decision #8)

**Status:** Implemented locally with tests; migration `20261215560000_background_ai_jobs.sql` is **not hosted-approved**. PostgreSQL remains authoritative; Azure Service Bus is an optional wake-up signal only.

## Architecture

- **Durable queue:** `public.ai_worker_jobs` (`queued|leased|succeeded|failed|cancelled`), `job_type` (`ai_extract|ai_map`), idempotency `(tenant_id, idempotency_key)`, bounded `attempt`/`max_attempts`, `authorization_version`, `input_refs`/`output_refs`, lease fields, `next_run_at`, timestamps. Only service-role RPCs write it: `ai_worker_job_enqueue`, `ai_worker_job_claim` (`FOR UPDATE SKIP LOCKED`, recovers expired leases, fails exhausted leases), `ai_worker_job_heartbeat`, `ai_worker_job_record_result`, `ai_worker_job_complete`, `ai_worker_job_retry` (bounded backoff, fails at max attempts), `ai_worker_job_fail`, `ai_worker_job_cancel`, `ai_worker_job_authorization_revoke`. Authenticated/anon have no table or RPC access.
- **Orchestrator change:** `AutomationOrchestratorService` filling stage calls the adapter; the live adapter (`apps/api/src/orchestrator/live-adapters.ts`) no longer calls model OCR/mapping inline. It enqueues an `ai_extract` job with input refs (clean document version IDs, requirement set ID, target fields, profile source values) and immediately returns `pending`. Engine transitions `filling → ai_processing` and stops; `resumeAfterBackgroundAi` continues once the worker reports completion. New `ai_processing` status is added in shared contracts and SQL transition validation.
- **Worker API mediation:** worker-only `/internal/v1/workers/ai/*` routes (`claim`, `context`, `heartbeat`, `complete`, `fail`, `retry`, `cancel`, `inputs`, `consent`, `documents/:id`, `audit`, `revocation/check`, `result`) are protected by the worker control token plus EdDSA job tokens and replay/revocation checks. `AiWorkerService` (`apps/api/src/workers/ai-service.ts`) validates claims/scopes, consent via `consent_check`, clean-scan document access, audit via `ai_run_record`, result schema validation/hash-only output refs, application-field persistence, automation job transition and notifications.
- **Worker execution:** `apps/worker/src/ai/document-pipeline.ts` performs document preparation (pdfjs embedded text, `pdf-to-img` page rasterization), model OCR/vision extraction, deterministic document classification, field mapping, schema/authorization validation, consent checks twice around provider calls, hashed audit records, and `result` submission before lease completion. OpenRouter calls use `apps/worker/src/ai/openrouter-vision.ts`, which enforces `provider: { zdr: true, data_collection: "deny" }` on every request, is disabled by default, and never logs prompts/completions.
- **Retries/recovery:** `AiWorkerLoop` handles retryable vs non-retryable errors; HTTP client (`http-ai-worker-api.ts`) maps durable lease retries. PostgreSQL claim recovers expired leases and enforces max attempts.
- **Optional Service Bus adapter:** `apps/api/src/queue/job-signal.ts` defines a provider-independent `JobSignalPublisher`; `JOB_SIGNAL_TRANSPORT=noop|postgres|azure_service_bus` selects no-op by default or dependency-free Azure Service Bus REST publish (SAS HMAC auth). Signals are best-effort wake-ups; failed/lost signals never lose jobs because workers poll PostgreSQL through the API boundary.
- **Notifications/audit:** worker result completion records `automation_job_stages`/events, writes `ai_runs` audit rows via the API, persists `application_fields` with source `ai`, and creates `customer_notifications` + `organization_audit_events` when required input is missing.

## Local E2E test

`apps/worker/src/ai/pipeline-e2e.test.ts` runs a 14-stage local flow through real API routes, API-mediated worker endpoints, worker HTTP client, token verifier, job loop and document pipeline processor:
consent → API-mediated upload → quarantine/SHA-256 pending registration → ClamAV clean scan promotion → idempotent background job enqueue + wake-up signal → worker claim/context/token → OCR/vision extraction → document classification → mapping → validation/field persistence → transient failure retry → durable status/stage update → AI audit trail → needs-input notification/operator audit.

SQL coverage (`supabase/tests/background_ai_jobs.sql`) validates privileges, idempotency conflict, single claim, lease checks, result storage, completion, retry backoff/failure, expired lease recovery and authorization revocation.

## Local configuration

- API worker controls: `WORKER_API_TOKEN`, `WORKER_JOB_TOKEN_PRIVATE_KEY`, `WORKER_JOB_TOKEN_KID`, `WORKER_JOB_TOKEN_TTL_SECONDS`.
- Worker: `WORKER_API_BASE_URL`, `WORKER_API_TOKEN_FILE`, `AI_PROVIDER_ENABLED`, `AI_PROVIDER_BASE_URL`, `AI_PROVIDER_MODEL`, `AI_PROVIDER_API_KEY`/`OPENROUTER_API_KEY`, timeout/response limits, prompt version.
- Optional Service Bus: `JOB_SIGNAL_TRANSPORT=azure_service_bus`, `AZURE_SERVICE_BUS_NAMESPACE`, `AZURE_SERVICE_BUS_QUEUE_NAME`, `AZURE_SERVICE_BUS_SHARED_ACCESS_KEY_NAME`, `AZURE_SERVICE_BUS_SHARED_ACCESS_KEY` (no cloud namespace/queue created; Azure Free plan constraints still apply).

## Remaining blocked/owner actions

- Hosted migrations through `20261215660000` are applied; no pending hosted migration.
- The `ai` worker pool is the only worker pool allowed to receive documented `AI_PROVIDER_*` / `OPENROUTER_API_KEY` variables (browser workers still reject them). Locally the AI worker runs via `C:\Users\rajsh\FormPilotLocal\ai-worker-launcher.cjs` (`127.0.0.1:3003`); `ai_extract` jobs for profile-only mapping carry an explicit empty `documentVersionIds` array.
- Production worker deployment, provider credentials/DPA/ZDR verification and Azure Service Bus resource creation remain owner/deployment actions; local defaults stay disabled/no-cloud-resource.
