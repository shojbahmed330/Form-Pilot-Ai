# Operator Submit + Browser Worker Synthetic E2E

**Status:** Operator-submit flow and browser-worker submission verified end-to-end against a synthetic HTTPS form on 2026-12-27, including the hosted `20261215660000_sync_submitted_application_status.sql` trigger applied with explicit owner approval to `rpxyaemdmcxwszulzhuw`.

## Flow

1. Operator sees an application in `/app/applications` with **Customer approved (assisted)** (`operator_attested` approval bound to the exact immutable snapshot).
2. In `/app/autopilot`, an `awaiting_approval` job shows **Approve & Submit**. The button calls `POST /v1/automation/jobs/:jobId/approve`.
3. The orchestrator transitions `awaiting_approval` → `submitting`, records approval actor/time, and calls `enqueueSubmission`.
4. `submission_attempt_authorize_with_policy` validates snapshot hash, approved integration revision, kill switches, tenant enablement, canary health, `external_submission` consent, and the customer approval. It inserts an authorized `submission_attempts` row.
5. The API-mediated browser worker claims the job (`/internal/v1/workers/claim`), receives a signed EdDSA job token (contract v2), loads context and bundle, then authorizes and marks the attempt `external_started`.
6. Playwright opens the approved HTTPS `canonicalUrl`, fills mapped snapshot fields, checks blockers/selector drift/unexpected fields, submits, and extracts a receipt reference. Only hashes are stored as evidence (`pageUrlHash`, `receiptHash`, `confirmationTextHash`, `screenshotHashes`).
7. The worker records the attempt result and completes the job. When hosted migration `20261215660000` is applied, an `automation_jobs.status = 'submitted'` update syncs `applications.status = 'submitted'`, `submitted_at`, and appends one `application_status_history` row (`actor_type = 'worker'`).

## Code changes in this slice

- `apps/web/src/staff/StaffApp.tsx`, `apps/web/src/staff/api.ts`: **Approve & Submit** and **Advance job** actions on `/app/autopilot`, calling the staff-authenticated automation API.
- `apps/api/src/workers/service.ts`:
  - Issues job-token-v2 `approvals` on claim (latest approved `application_reviews` row as `internal_review`; latest approved `application_customer_approvals` row matching the job snapshot as `customer`) and returns the same records in context.
  - The existing schema has no separate `approval_requests` table, so each `approvalRequestId` is a stable RFC 4122-shaped UUID derived from the immutable approval row id (distinct and deterministic across claim/context).
  - Claim fails closed (`approval_missing`) if either approval is missing or malformed.
  - Browser bundle loading accepts both camelCase snapshot fields (`fieldKey`/`value`, orchestrator snapshots) and snake_case fields (`field_key`/`field_value`, staff manual-review snapshots).
- `apps/worker/src/config/env.ts`: allow `PLAYWRIGHT_BROWSERS_PATH` in the documented worker runtime allowlist.
- `supabase/migrations/20261215660000_sync_submitted_application_status.sql`: trigger to sync the linked application on terminal `submitted`; terminal job rows remain immutable.
- Local ops helpers (outside repo): `C:\Users\rajsh\FormPilotLocal\browser-worker-launcher.cjs`, `synthetic-site\start-synthetic-site.ps1` (local HTTP form + Cloudflare quick tunnel), `seed-synthetic-e2e.mjs`, `cleanup-synthetic-e2e.mjs`.

## Local services

`C:\Users\rajsh\FormPilotLocal\start-formpilot.ps1` starts API (`8081`), Web (`5173`), Vault scan worker (`3004`), and Browser worker (`3002`) when the worker API token file exists. The browser worker runs with `WORKER_API_BASE_URL=http://127.0.0.1:8081`, `WORKER_API_TOKEN_FILE=C:\Users\rajsh\FormPilotLocal\worker-api-token.txt`, `BROWSER_RUNTIME_ENABLED=true`, and headless Playwright.

## Verified synthetic E2E run

- Synthetic site: temporary HTTPS form via Cloudflare quick tunnel, path `https://<random>.trycloudflare.com/apply/<token>`, received POST with snapshot values `full_name=Synthetic Applicant One` and the snapshot email.
- API: `POST /v1/automation/jobs/:id/approve` returned `status=submitting`; a submission attempt was authorized and then externally started by the worker.
- Result: job `submitted`; submission attempt `submitted`; receipt reference `FP-SYN-B74BC45F`; evidence contains only SHA-256 hashes; synthetic site log confirms the expected `full_name` and email values.
- Application `48b0c7da-4eb2-47f9-94a5-7f384d63fa32` transitioned to `submitted` with `submitted_at` set and one status-history row `approved → submitted` (`actor_type = worker`). The hosted trigger `20261215660000` produced the sync; local SQL tests cover the sync trigger and terminal-job guard.
- Temporary synthetic registry entries were set to `suspended` and integrations to `disabled` after verification (`site_integration_authorize_execution` now returns `allowed=false`); synthetic fixture records remain labelled for audit.

### Validation totals

- SQL rollback tests: 41/41 passed (includes `automation_submission_application_sync.sql`).
- API: 279/279 tests passed; `typecheck` and `build` passed.
- Shared: 115/115 passed.
- Browser worker driver/submission/worker tests: 16/16 passed; worker env tests 16/16 passed.
- StaffApp tests: 26/26 passed.

## Guardrails preserved

- No auto-submit or standing authorization was enabled; submission required the operator-attested customer approval bound to the exact snapshot, active `external_submission` consent, an approved integration revision, passing canary health, tenant enablement, and no active kill switch.
- Playwright remains restricted to HTTPS, the exact approved domain, and approved path patterns; blocked hosts (localhost/private IPs) are rejected. The synthetic fixture used a public HTTPS quick-tunnel host approved only for the test and was suspended afterward.
- No CAPTCHA/OTP/payment/identity bypass; no passwords or OTPs stored; evidence is hash-only.
