# Owner Decisions — 2026-12-27

**Status:** Authoritative owner decisions communicated on 2026-12-27. These override earlier engineering defaults where they differ.

## 1. Site policy (OD-02 / OD-08)
- Initial site categories to launch: all university applications, bank job-circular applications, BDJobs, and passport/e-passport.
- More sites/categories will be added later; **only the Owner/builder** can add or approve sites.
- Users may request any site. A new site gets discovery draft + manual/assisted fallback until the Owner approves its allowlist/Registry entry (ToS reviewed first).
- High-risk sites (passport/government, visa/immigration, bank/payment/financial account, identity/biometric verification) are always human-gated.
- Low-risk categories can be approved faster, but still retain exact-snapshot customer approval.

## 2. Submission authority (OD-01)
- Auto-submit and standing authorization are **off initially**.
- Flow: Operator fills/creates final immutable snapshot → Operator shows it to the Customer (outside the system) → Customer approves → Operator records **“Customer approved (assisted)”** (`operator_attested`, with operator ID, timestamp and snapshot hash) → Operator clicks **Submit**.
- Customer portal/mobile approval is not required.
- If the snapshot changes, approval is invalid and Operator Submit is blocked.
- Concurrent high-risk steps (login, OTP/MFA, CAPTCHA, payment, identity) remain human-only.

## 3. Credential/session handling (OD-03 / OD-04)
- No password or OTP storage in the system.
- CAPTCHA/OTP/MFA/payment/identity verification is always completed by the Customer.
- Human handoff maximum: 15 minutes.

## 4. QR / upload tokens and document replacement (OD-05)
- The same QR/link/code stays active for **30 minutes (1800 seconds)** and allows **unlimited uploads** during that window.
- Token remains bound to the request + Customer; QR/link contains no PII; expiry or revocation stops access.
- Previously uploaded documents remain in the vault; Customer may replace before application submission.
- Replacing/removing old copies is allowed only **before application submit**; only the final copy is kept.
- After snapshot/submission, the submitted document version is immutable and cannot be replaced until evidence retention ends.

## 5. Evidence retention (U-23)
- Submission evidence retention is **30 days** from attempt creation (was 180 days).
- Evidence remains hash/reference-only; immutable audit metadata remains separate and is not shortened by evidence purge.
- Revocation/customer deletion rules still apply.

## 6. AI provider (OD-06 / U-02)
- Per-customer consent is required; zero-data-retention (ZDR) is mandatory; no AI processing without consent.
- OpenRouter (US) cross-border processing is disclosed in consent notice.

## 7. Email/notification
- Email sending stays disabled initially; manual links/copy until a provider and verified domain are available.

## 8. Hosting, queue, residency (U-03E / P-22 / U-25)
- Stay within Azure Free/Vercel free limits initially.
- PostgreSQL job state stays authoritative; Azure Service Bus wake-up adapter is optional/later.
- Current Supabase region (Tokyo) and AI processing (US, with customer consent) are accepted for now.

## 9. Consent and legal basis (U-05 / U-31 / U-08 / U-33)
- Consent notices in Bengali and English.
- Adult Customer self-consent only (no guardian flow initially).
- Revocation takes effect immediately.
- Phase 1/Task 14 is accepted.

## Implementation status
- **Implemented and hosted (through `20261215660000`):** 30-minute token TTL + unlimited use cap (`20261215600000`), 30-day evidence retention + updated external-submission notice version (`20261215610000`), operator-attested customer approval (`20261215620000`: `staff_record_assisted_customer_approval`, Operator “Customer approved (assisted)” action in `/app/applications`, customer portal approval buttons removed, customer sees “Awaiting operator confirmation”), pre-submit document replacement (`20261215630000`: `service_customer_replace_document_version`, old versions/storage objects removed, open document-request items re-pointed, locked after application submission; portal Documents page “Replace file” action), Bengali consent notices with language toggle (`20261215640000` + Access page বাংলা/English switch), initial registry categories `bank_jobs` and `passport_services` (`20261215650000`) alongside existing universities/private_jobs (BDJobs), submission → application status sync trigger (`20261215660000`, applied to hosted with explicit owner approval on 2026-12-27), with global registry add/approve restricted to platform Super Admin (the builder). Platform Super Admin bootstrap is complete for the staff account `shojibahmed330@gmail.com`; the old customer account's Super Admin was revoked.
- **Implemented locally (Operator Submit + browser-worker E2E):** StaffApp `/app/autopilot` now has **Approve & Submit** (`awaiting_approval` → `POST /v1/automation/jobs/:id/approve`) and **Advance job** actions. API worker mediation now issues job-token-v2 `approvals` (latest approved internal review + customer approval bound to the exact snapshot) on claim and returns the same approvals in context; claim fails closed with `approval_missing` if either is absent. Browser job bundle loading accepts both orchestrator camelCase snapshot entries and staff-review snake_case snapshot entries. The local Playwright browser worker runs via `C:\Users\rajsh\FormPilotLocal\browser-worker-launcher.cjs` (strict env, API-mediated) and `start-formpilot.ps1` / `stop-formpilot.ps1` now manage it (health port 3002). Application status sync on submission is added in `20261215660000_sync_submitted_application_status.sql` with SQL test `automation_submission_application_sync.sql`.
- **Synthetic E2E verified locally (hosted DB, applied sync trigger):** Cloudflare quick-tunnel HTTPS synthetic form + seeded hosted fixture → **Approve & Submit** → API submission authorization → browser worker claim → Playwright filled `full_name`/`email` from the approved snapshot → submitted → receipt `FP-SYN-*` recorded with hash-only evidence → job `submitted`, submission attempt `submitted`, linked application `submitted` with one `application_status_history` row (`approved` → `submitted`, `actor_type = worker`). Synthetic fixtures are labelled `synthetic-e2e`; registry/integration fixtures were suspended/disabled after validation while audit/evidence rows remain.
- **Implemented locally (full autopilot loop fixes, 2026-12-28):** document-request repository no longer relies on unsupported PostgREST nested writes (separate parent/child inserts with cleanup); orchestrator `runStage` no longer consumes the execution attempt budget on every first-try successful stage (so default `maxAttempts=5` leaves budget for the browser-worker claim); AI worker env allowlist permits documented OpenRouter provider variables only for the `ai` pool (browser still rejects them); profile-only `ai_extract` jobs carry an explicit empty `documentVersionIds` array (missing array still rejected) and map verified profile fields via the AI worker; operator **Approve & Submit** is recorded idempotently as the internal-review `application_reviews` approval for the current snapshot before submission authorization, with fail-closed `approval_actor_missing` if absent. Local AI worker launcher added; `start-formpilot.ps1` / `stop-formpilot.ps1` manage AI worker on port 3003 along with API `8081`, Web `5173`, Browser worker `3002`, Vault worker `3004`.
- **Full autopilot synthetic E2E verified (2026-12-28, hosted DB):** Operator instruction → site discovery → requirements → gap analysis (profile fields satisfied) → AI worker `ai_extract` with real OpenRouter ZDR mapping (`deepseek/deepseek-v4.1-flash-1214`, 571 tokens, 1 cent, active `ai_form_filling` consent, `ai_runs` audit row) → snapshot → operator-attested customer approval → **Approve & Submit** (operator approval recorded as internal review) → browser worker job-token-v2 with both approvals → Playwright submission receipt `FP-SYN-DE66C937` → job `submitted`, attempt `submitted` with hash-only evidence, application `submitted` and status history `draft → awaiting_customer_approval → approved → submitted`. Synthetic site/tunnel stopped and synthetic registry/integration fixtures suspended/disabled; audit/evidence rows remain. No new hosted migration was required.
- **Implemented locally (document-required resume fixes, 2026-12-28):** API reconciliation loop (`AutomationOrchestratorService.resumeReadyDocumentRequests` every 5s in `server.ts`) now auto-resumes/continues jobs whose document request is `ready` from both `awaiting_documents` and `documents_ready` (the DB trigger transitions the latter); upload-token issuance persists the same `createdAt` used for expiry so the 30-minute/1800s DB TTL constraint is not violated by minor clock skew; the live snapshot adapter includes documents resolved by ready `document_request_items` in addition to stale gap-report references.
- **Document-required synthetic E2E verified (2026-12-28, hosted DB):** missing `passport_copy` gap → document request + 30-minute unlimited QR/upload token → synthetic customer auth + redeem → API-mediated synthetic passport PDF upload (quarantine, sha256 matched) → ClamAV clean promotion → request `ready` → automatic API resume → AI worker PDF extraction + passport classification + ZDR mapping (`ai_runs`: extract succeeded 1100 tokens, map succeeded 587 tokens, 1 cent) → snapshot with field + `documentVersionId` → operator-attested customer approval → **Approve & Submit** → browser worker uploaded the vault PDF and submitted (receipt `FP-SYN-31279CF1`, hash-only evidence, site log sha256 matched uploaded PDF) → job/attempt/application `submitted`, status history `draft → awaiting_customer_approval → approved → submitted`. Synthetic site/tunnel stopped and registry/integration fixtures suspended/disabled; audit/evidence rows retained. No new hosted migration was required.
- **Operator document upload-link UI (2026-12-28):** `/app/autopilot` job cards waiting for documents now expose **Create upload link**, calling the staff-authenticated `POST /v1/document-requests/:requestId/upload-token` endpoint and displaying the 30-minute customer link and expiry. StaffApp tests updated (27/27 pass).
- **Implemented & hosted (CV + Word .docx vault support, 2026-12-28):** migration `20261215670000_document_cv_docx_support.sql` (explicit owner approval) adds the `cv` category and Word `.docx` support across vault upload UI/API, DB constraints/buckets/functions, ClamAV scan path (`.docx`), worker document download, AI text extraction from `word/document.xml`, and discovery CV requirement suggestion. Legacy `.doc` is intentionally unsupported (save as `.docx`/PDF). See `docs/architecture/cv-docx-vault-support.md`. Tests: shared 118/118, API 287/287, worker 408 passed/7 skipped, new SQL rollback suite `document_cv_docx.sql` passed on disposable PostgreSQL, local 64/64 migrations applied.
- **Customer linking + HTTPBin spec v3 (hosted data, 2026-12-28):** `rajshahi.jibon@gmail.com` (`e8429e1e-1b2f-4ff3-b493-2de229be02fd`) linked to FormPilot org via new shop **FormPilot Main Branch** (`122eed8a-4ced-4a85-a0f5-49f4999e2019`) with active `shop_customer_links` (`FP-0001`) and active no-expiry `shop_access_grants` (`profile.read`, `profile.write`, `documents.read`, `documents.write`, `applications.manage`); `automation_staff_can_manage_customer` verified `true`. HTTPBin integration revision v3 (`1e109407-f8f9-45a6-b8b0-01f75c208002`) approved/enabled with semantic keys `full_name`/`phone`/`email` aligned to portal profile fields (selectors map to `custname`/`custtel`/`custemail`). Customer AI/extraction/external-submission consents were **not** forged; the customer grants them via `/portal/access` after logging in. Gap analysis now allows a clean reusable vault `cv` document to cover missing field requirements (`needs_review` + `available_from_cv`, not customer-actionable), and AI extraction always includes clean `cv` document versions so email/mobile/name can be pulled from the CV text rather than requiring manual profile entry first; shared tests 119/119, API 287/287, no new migration required.
- **Hosted state:** all migrations through `20261215670000_document_cv_docx_support.sql` are applied to `rpxyaemdmcxwszulzhuw`; no pending migrations. Human ToS/ownership/hostname review is still required before any real external site is approved; only the platform Super Admin can add/approve global registry sites.
