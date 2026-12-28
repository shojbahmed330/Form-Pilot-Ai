# Document-Required Autopilot E2E (Gap → QR Upload → Scan → Auto-Resume → AI → Submit)

**Status:** Verified end-to-end on 2026-12-28 against hosted Supabase `rpxyaemdmcxwszulzhuw`, local API (`8081`), ClamAV vault worker (`3004`), AI worker (`3003`), browser worker (`3002`), and the temporary synthetic HTTPS form. No new hosted migration was needed for this slice.

## Flow exercised

1. Operator instruction created an autopilot job whose approved integration spec required a `passport_copy` document (`requirementRefs: ["document|passport|passport_copy|Passport copy"]`) plus `full_name` from the profile.
2. `advance` ran discovery, requirements and gap analysis; the missing passport produced a pending `document_request` (`awaiting_documents`) with one `passport_copy` item.
3. Staff issued a 30-minute unlimited QR/upload token via `POST /v1/document-requests/:id/upload-token`.
4. Synthetic customer authenticated via Supabase Auth, redeemed the token (`customer_document_request_redeem`), uploaded a synthetic passport PDF through the API-mediated upload route (`POST /v1/documents/upload`, private Supabase quarantine bucket), and registered the version against the request item (`customer_document_request_register_upload`).
5. Vault worker scanned the PDF with ClamAV, promoted the clean object to the clean vault, and the DB trigger refreshed the request (`scan_pending → ready`). The DB trigger also moved the automation job to `documents_ready`.
6. API reconciliation loop (`AutomationOrchestratorService.resumeReadyDocumentRequests`, every 5s in `server.ts`) found the ready document request/job and continued the pipeline: `documents_ready → filling → ai_processing`.
7. AI worker claimed the `ai_extract` job with the clean document version, checked `ai_extraction` and `ai_form_filling` consents, extracted PDF text + classified it as `passport`, called OpenRouter with ZDR/no-data-collection routing, mapped `full_name`, recorded two `ai_runs` audit rows, and persisted the mapped field.
8. Orchestrator resumed after AI completion, created the immutable snapshot containing both the `full_name` field and `{ kind: "document", requirementKey: "passport_copy", documentVersionId }`, and moved the job to `awaiting_approval`.
9. Operator recorded **Customer approved (assisted)**, clicked **Approve & Submit** (operator approval recorded as the internal-review approval), browser worker loaded the snapshot, filled `full_name`, uploaded the authorized clean PDF from the vault via the worker document API, submitted, and recorded receipt `FP-SYN-31279CF1` with hash-only evidence.
10. Job `submitted`, submission attempt `submitted`, application `submitted` with status history `draft → awaiting_customer_approval → approved → submitted`.

## Gaps found and fixed

- **Document request resume stalled after DB trigger transition** — when a request became ready, the `document_requests_resume_automation_jobs` trigger moved the job to `documents_ready` directly, so the existing `awaiting_documents` poller path never picked it up. Added API-side reconciliation (`listReadyDocumentResumeCandidates` in `SupabaseAutomationJobRepository`, `resumeReadyDocumentRequests` in `AutomationOrchestratorService`, periodic tick in `server.ts`) covering both `awaiting_documents` and `documents_ready` jobs whose request is `ready`; resumes and advances the pipeline automatically. In-memory repository + engine pagination/reconciliation tests added.
- **PostgREST nested writes for requirements/gap/document requests** — repository now inserts parents/children separately with parent cleanup on child failure (from the prior full-autopilot slice; required for the document-request creation path).
- **Upload token at max 30-minute TTL violated DB TTL constraint** — API computed `expires_at = now + 1800s` while the DB row used its own `created_at` default, so small clock/network skew violated `expires_at <= created_at + 1800 seconds`. `DocumentRequestService.issueUploadToken` now sends the same `createdAt` timestamp used for expiry, and the repository persists it. Tests updated.
- **Snapshot omitted documents uploaded to satisfy a document request** — snapshot creation only read resolved documents from the original gap report (which stayed stale after upload). The live snapshot adapter now also includes documents from `ready` `document_request_items` for the requirement set, deduplicated with gap-report-resolved documents. Unit test added.

## Operator UI for upload links

`/app/autopilot` job cards in `awaiting_documents` with a `documentRequestId` now show a **Customer document request** panel with a **Create upload link** action. It calls `POST /v1/document-requests/:requestId/upload-token` with the staff session (`createStaffDocumentUploadToken` in `apps/web/src/staff/api.ts`), then displays the 30-minute customer link (selectable input) and its expiry. The customer must still sign in to the portal to redeem the token and upload documents. StaffApp tests cover the action and rendered link.

## Verified run evidence (2026-12-28)

- Job `b0861a59-0632-460b-9de4-f211919e9a39`: `submitted`; snapshot `ca2712f9-71d4-49a3-a7f5-10a013606aa4`.
- AI job `987c8835-ff94-4f0e-9a8c-a017ba575191`: `succeeded`; provider `openrouter`, model `deepseek/deepseek-v4.1-flash-1214`, `token_count=1687`, `cost_cents=1`, `fields_count=1`, classification `passport` (0.92). `ai_runs`: `extract:succeeded` (1100 tokens, `ai_extraction` consent) and `map:succeeded` (587 tokens, `ai_form_filling` consent).
- Document request `83440420-7c63-4938-bad3-c4f1fa30d135`: `ready`; uploaded version `ca3699b5-171d-47fb-b958-07e1529b9717`; synthetic PDF sha256 `7e0b387d154917457b798edcb7274f42d600f0ddd5d212a2cacbc1ebf83ddcb2`.
- Application `eca53ddd-55c9-442b-96f7-e1c0806122ee`: `submitted` with `approved → submitted` history row (`actor_type=worker`).
- Submission attempt `8aadb926-a779-4366-9951-493ec6d76b55`: `submitted`, receipt `FP-SYN-31279CF1`, hash-only evidence.
- Synthetic site log confirms multipart upload `document-ca3699b5-...pdf`, 934 bytes, `application/pdf`, sha256 matching the uploaded synthetic PDF, and `full_name=Synthetic Applicant One`.
- Synthetic registry/integration fixtures suspended/disabled after validation; synthetic site/tunnel stopped; audit/evidence rows retained.

## Validation

- API: 286/286 tests passed; `typecheck` and `build` passed.
- Worker: unchanged this slice; prior full run 407 passed / 7 skipped.
- SQL rollback suites: unchanged; prior 41/41 passed. No new migration required.

## Guardrails

- QR token remained opaque, hashed, customer-bound, 30-minute TTL, unlimited use within window; customer auth was required to redeem/register.
- Uploaded bytes were validated by size/magic/consent, kept private in quarantine, ClamAV-scanned fail-closed, and promoted only when clean.
- AI calls used synthetic non-PII data with ZDR/no-data-collection routing; consents and `ai_runs` hash-only audit recorded.
- Browser upload used the approved snapshot-bound document only; no CAPTCHA/OTP/payment/identity bypass; no credentials stored; evidence hash-only.
