# Full Autopilot Synthetic E2E (Instruction → AI Mapping → Approval → Submission)

**Status:** Verified end-to-end on 2026-12-28 against the hosted Supabase project `rpxyaemdmcxwszulzhuw`, local API (`8081`), local AI worker (`3003`), local browser worker (`3002`), and a temporary synthetic HTTPS form. No new hosted migration was required for this slice.

## Flow exercised

1. Operator created an autopilot job through `POST /v1/automation/jobs` with an instruction containing customer name, program, institution, deadline, and a temporary synthetic HTTPS URL.
2. Operator advanced the job: `instruction_received → planning → site_discovery → requirements_discovered → gap_analysis → filling → ai_processing`.
   - Site discovery matched the approved integration, tenant enablement, passing canary, active business website approval, and global registry allowlist.
   - Requirements were built from the integration `fieldMap`; gap analysis found the verified customer profile fields `full_name` and `email`, so no document request was created.
3. The AI worker claimed the durable `ai_extract` job, verified its job token and context, checked `ai_form_filling` consent, called OpenRouter with `provider: { zdr: true, data_collection: "deny" }` and model `deepseek/deepseek-v4.1-flash-1214` to map the verified profile values to target fields, recorded an `ai_runs` audit row (hash-only output refs), and persisted two `application_fields`.
4. API completion resumed the orchestrator: `ready_for_submission → snapshot created (canonical hash) → awaiting_approval`; the linked application moved to `awaiting_customer_approval`.
5. Operator recorded **Customer approved (assisted)** (`staff_record_assisted_customer_approval`, operator-attested, snapshot-bound).
6. Operator clicked **Approve & Submit** (`POST /v1/automation/jobs/:id/approve`):
   - Orchestrator transitioned `awaiting_approval → submitting` and authorized submission via `submission_attempt_authorize_with_policy`.
   - The API recorded the operator's approval as an approved `application_reviews` row (internal review) before authorization when the current snapshot had no post-snapshot internal review.
   - Browser worker claimed the job with a job-token-v2 carrying both `internal_review` and `customer` approvals, filled the synthetic form with `full_name` and `email` from the snapshot, submitted, extracted the receipt, and recorded hash-only evidence.
7. Worker completion transitioned the job to `submitted`; hosted trigger `20261215660000` marked the application `submitted` and appended status history.

## Gaps found and fixed while running the full flow

- **PostgREST nested writes fail on hosted (`PGRST204`)** — `SupabaseDocumentRequestRepository` inserted requirement sets/gap reports/document requests with embedded child arrays. PostgREST rejects nested inserts, so the requirements stage failed with `stage_failed`. The repository now inserts the parent row and bulk-inserts child rows as separate requests (with parent cleanup on child failure) in `apps/api/src/document-requests/supabase-repository.ts`; unit tests updated.
- **Execution attempt budget consumed by successful stages** — `AutomationOrchestratorService.runStage` incremented `job.attempt` for every first-try stage, so a job with the default `maxAttempts = 5` reached `attempt = 5` before submission and the worker claim failed with `attempts_exhausted`. `runStage` now uses a stage-local counter and only raises the job attempt for retries/failures, leaving budget for the browser-worker claim. Added a regression test in `engine.test.ts`.
- **AI worker could not load documented provider configuration** — the strict worker env allowlist rejected `AI_PROVIDER_*` / `OPENROUTER_API_KEY` even for the `ai` pool, although the AI entrypoint parses them for OpenRouter. The allowlist now permits only the documented AI provider variables for the `ai` pool; browser workers still reject them and all other provider/database credentials remain rejected. Tests added in `env.test.ts`.
- **Profile-only AI extraction had no valid job token** — the v2 verifier required a non-empty `document_version_ids` array and the API omitted it when there were zero documents. For `ai_extract`, an explicit empty array is now valid (missing array still rejected); the API AI service always includes `documentVersionIds` for `ai_extract` claim/context. Tests added in `job-token.test.ts`.
- **Autopilot snapshots had no internal-review approval row** — worker token issuance requires paired internal-review and customer approvals. The live submission adapter now records the operator's Approve & Submit actor as an approved `application_reviews` row when no approved review exists at/after the snapshot creation time (idempotent on retry), and fails closed with `approval_actor_missing` if the job has no approval actor. Tests added in `live-adapters.test.ts`.
- **Local AI worker launcher** — added `C:\Users\rajsh\FormPilotLocal\ai-worker-launcher.cjs`; `start-formpilot.ps1` / `stop-formpilot.ps1` now manage the AI worker on `127.0.0.1:3003` (browser `3002`, vault `3004`, API `8081`, web `5173`). `synthetic-site\start-reachable-tunnel.mjs` retries Cloudflare quick tunnels until the public HTTPS URL is reachable.

## Verified run evidence (2026-12-28)

- Job `dbb228b8-7f95-49f2-949b-e0ac514b2bf9`: `submitted`; snapshot `cb7c91fb-a249-4f84-9f55-e0694d0b66c2`.
- AI job `d20301f1-6094-4cb3-9551-0ed4a7ef5047`: `succeeded` attempt 1; provider `openrouter`, model `deepseek/deepseek-v4.1-flash-1214`, `token_count=571`, `cost_cents=1`, `fields_count=2`; `ai_runs` audit row `purpose=map, status=succeeded`, bound to the synthetic customer's active `ai_form_filling` consent.
- Application `c98dd791-1891-46bc-8725-7bba351a65b6`: status history `draft → awaiting_customer_approval → approved → submitted`; `submitted_at` set; internal review row recorded with reviewer = operator member and note “Operator approved submission (autopilot internal review)”.
- Browser submission attempt `3a0767c0-f3bf-4cfd-b536-611d04d9cdb0`: `submitted`, receipt `FP-SYN-DE66C937`; evidence hashes only (`pageUrlHash`, `receiptHash`, `confirmationTextHash`, `screenshotHashes`).
- Synthetic site log confirms the posted form contained `full_name=Synthetic Applicant One` and the expected synthetic email.
- Synthetic registry entries were set to `suspended` and integrations to `disabled` after validation (`site_integration_authorize_execution` returns `allowed=false`); the synthetic site/tunnel was stopped. Application/job/attempt/audit evidence rows remain for traceability.

## Validation

- API: 283/283 tests passed; `typecheck` and `build` passed.
- Worker: 407 passed, 7 skipped (57 test files passed, 4 skipped); includes env (17), job-token, AI pipeline, and document-request tests.
- SQL rollback suites: 41/41 passed (no SQL changes in this slice).
- Full autopilot synthetic E2E exited 0 with job and application both `submitted`.

## Guardrails

- No auto-submit or standing authorization was enabled; submission required operator-attested customer approval bound to the exact snapshot, active external-submission consent, active integration gates, and the operator's explicit **Approve & Submit** action.
- OpenRouter request used synthetic non-PII data only and mandatory ZDR/no-data-collection routing; AI consents were recorded for the synthetic customer; output references are hash-only.
- Browser egress remained HTTPS + exact approved domain/path; no CAPTCHA/OTP/payment/identity bypass; no credentials stored.
