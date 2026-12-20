# FormPilot AI Ã¢â‚¬â€ Detailed Project Roadmap

**Status:** Authoritative step-by-step roadmap based on a read-only repository audit (2026-12-15).
**Repository baseline:** `49bb3498a36f2c4704535a885257cac6931fa617`.
**Owner direction:** AI Application Autopilot (A-28, 2026-12-15) Ã¢â‚¬â€ Operator gives a natural-language instruction; AI discovers the external site/requirements, compares with the customer-owned vault, requests missing documents via secure QR/upload flow, uses AI extraction/mapping to fill forms, and submits automatically under configured consent/authorization policy with evidence and audit.

**Authoritative architecture references:**

- [`docs/architecture/ai-application-autopilot.md`](docs/architecture/ai-application-autopilot.md)
- [`docs/architecture/document-requirements-and-qr-upload.md`](docs/architecture/document-requirements-and-qr-upload.md)
- [`docs/architecture/site-automation-and-human-handoff.md`](docs/architecture/site-automation-and-human-handoff.md)
- [`docs/architecture/customer-document-vault-owner-decisions.md`](docs/architecture/customer-document-vault-owner-decisions.md)
- [`docs/phase-0/unresolved-decisions.md`](docs/phase-0/unresolved-decisions.md)
- [`docs/audit/ui-implementation-tracker.md`](docs/audit/ui-implementation-tracker.md)
- [`answer.md`](answer.md)

> This roadmap is planned work, not evidence of implemented functionality. Only mark a step complete after code + tests + docs evidence exist. Never bypass CAPTCHA/OTP/MFA/payment/identity/rate-limit/access controls; never store/log secrets or OTPs; human handoff/manual fallback is mandatory for those blockers.

## Latest execution update (2026-12-20)

- **Model-based OCR/AI extraction:** owner-directed no local OCR; `DocumentExtractionService` uses `pdfjs-dist` for embedded PDF text and OpenRouter multimodal model `deepseek/deepseek-v4.1-flash-1214` for scanned pages/images. OpenRouter requests enforce `provider: { zdr: true, data_collection: "deny" }`. Real synthetic text + vision smokes passed; provider/DPA/privacy verification in `docs/architecture/openrouter-provider-verification.md`; unresolved legal/dashboard items remain production gates.
- **Consent notices:** new local migration `20261215490000_ai_consent_policies_external_provider.sql` + customer portal Access page grant/revoke UI with full external-AI/cross-border notice.
- **Orchestrator live adapters:** Step 5's live adapters (customer authorization, approved-integration discovery/gate, requirement sets, gap reports, document requests, model OCR + field mapping/persistence, immutable snapshot/hash, submission attempt authorization queue handoff, notifications) are now implemented and wired in `server.ts` with Supabase repository. Customer-approval workflow handoff and browser worker execution adapters remain incomplete.
- **Worker API mediation:** Ed25519 job-token v2 issuer/JWKS, token-authenticated `/internal/v1/workers/*` routes (claim/context/heartbeat/complete/fail/cancel/replay/revocation/bundle/submission/handoff/document bytes), durable replay/revocation tables/RPCs, and migration `20261215500000_worker_api_mediation.sql` implemented/tested locally. Browser worker HTTP adapters are wired in `apps/worker/src/runtime/http-worker-api.ts` + browser `main.ts` when `WORKER_API_BASE_URL` + token file are configured; otherwise fail-closed. AI worker queue remains disabled (AI runs server-side inline).
- **Hybrid deployment prep:** `docs/architecture/hybrid-deployment-vercel-azure-supabase.md`, `deploy/vercel/vercel.json`, `deploy/azure/main.bicep`, and Azure env examples added. No cloud resources purchased/deployed. **Azure Blob storage adapters implemented** (`packages/shared/src/azure-blob.ts`, API signed URLs/model-OCR load/worker document streaming, vault scan/download/promote, deletion list/remove/versioning; selected by `DOCUMENT_STORAGE_PROVIDER=azure`). Remaining storage gap: customer portal upload still uses Supabase Storage directly from browser; portal upload must move to API/serverless mediation before production cutover. Service Bus adapter/queue wiring remains pending; Postgres job state remains authoritative.
- **Hosted Supabase:** owner explicitly approved ONLY `20261215490000` + `20261215500000` on `rpxyaemdmcxwszulzhuw`. Pre-checks confirmed additive/no-destructive changes and valid dependency order; execution attempt 2026-12-20 was blocked by CLI 403 / current login lacking project access, so hosted apply is still pending re-authentication with the project-owning account.
- **Azure Free plan:** owner confirmed Free subscription only, no upgrade/purchases. Assessment `docs/architecture/azure-free-plan-region-assessment.md` documents 30-day Pay-as-you-go upgrade limitation, 12-month-only free allowances for ACR/Service Bus/Blob/Key Vault, Container Apps free grant/overage risks, and Bangladesh latency (Southeast Asia ~76ms warm, South India ~86ms, Central India ~105ms); no resources created; local stack is the no-cost alternative.
- **Global Website Registry:** local migration `20261215510000_global_website_registry.sql` (local-only, NOT hosted-approved), shared allowlist contracts, staff admin UI, portal support request form, discovery default-deny enforcement, audit log, and 23 verified Bangladesh seed entries (`in_review`/ToS unreviewed/hostnames pending) implemented with tests.

---

## 1. Read-only audit: verified repository state

### 1.1 Repository and engineering foundation Ã¢â‚¬â€ completed

- pnpm workspace monorepo with Node.js 26 policy, TypeScript, ESLint, Prettier, Vitest, shared config/testing packages, build/lint/typecheck/format/link/secret-check scripts.
- Packages: `@formpilot/web` (React 19 + Vite + TS), `@formpilot/api` (Fastify), `@formpilot/worker`, `@formpilot/shared`, `@formpilot/config`, `@formpilot/testing`.
- Web architecture: customer portal routes/pages, staff workspace, auth provider/session guards, role guards, routing metadata/focus/ErrorBoundary, accessible/responsive foundation (A5 + continuation).
- Shared contracts: customer identity/profile, deletion, vault document metadata/version validation, document reuse matching, QR upload session validation (max TTL 900s in shared contract), applications/status history, job tokens v1/v2, permissions, errors, IDs, validation.
- API foundation: Fastify app with `/health`, `/ready`, request IDs, error envelope, logging/redaction, auth guard/session/principal boundaries, deletion service, document access authorization + signed URL service (service layer only), queue enqueue contract, in-memory test adapter. **No product API endpoints beyond health/ready.**
- Worker foundation: runtime lifecycle/health/concurrency/temp, job-token v2 verification/authenticated context, queue consumer contract; **deletion worker implemented** with Supabase/Storage/Auth/database adapters, ledger, restore gate, deadline monitor, retries/tombstones; **AI and browser workers are health-only/mock mode only** Ã¢â‚¬â€ no AI provider or browser automation runtime.
- Tests present (static count; full suite not rerun during this read-only audit): 33 web test files, 12 API test files, 29 worker test files, 8 shared test files; 17 SQL rollback RLS test files (now 17/17 local pass after Step 1A). Last committed validation report recorded 216 web tests passing and 16/16 local SQL RLS pass.

### 1.2 Database / Supabase migrations Ã¢â‚¬â€ completed foundation

45 local migrations: all 45 applied to linked hosted project `rpxyaemdmcxwszulzhuw` (hosted verification 2026-12-19: 45/45 migration history entries, 55 public tables, 59 RLS policies, 30/30 hosted rollback SQL suites pass, zero persisted test rows):

- Customer identity/profile/documents/deletion lifecycle: `customer_identities`, `shop_customer_links`, `shop_access_grants`, `customer_profile_versions`, `customer_profile_fields`, `customer_document_objects`, `customer_auth_identities`, deletion request/job/step/storage-target/tombstone/audit tables, RLS/helpers.
- Customer portal: `customer_portal_save_profile`, private `customer-avatars` bucket/policies (avatar API helpers exist; UI/persistence not wired).
- Task 20 foundation: `applications`, `application_status_history`, `organizations`, `shops`, `organization_members`, `customer_assignments`, `organization_invitations`, `application_reviews`, `application_customer_approvals`, `application_fields`, `application_snapshots` (immutable), `customer_notifications`, `organization_audit_events` (immutable), `organization_settings`, `customer_activity` view, staff/app RPCs, RLS policies.

**Hosted verification (2026-12-19):** all 24 pending migrations (`20261215250000`–`20261215480000`) were applied via `supabase db push --linked` after CLI login under the owning account; hosted `supabase_migrations.schema_migrations` shows 45 entries matching local, 30/30 hosted rollback SQL suites passed with zero persisted rows, and `supabase db lint` reported only 3 harmless unused-variable warnings.

### 1.3 Customer Portal Ã¢â‚¬â€ completed and partial

**Completed (real UI/API/RPC + tests):**

- Registration/sign-in/sign-out/password recovery/reset, protected routes/returnTo guards.
- Profile load/save with versioned fields.
- Settings: email/password update (when configured), account deletion request flow (`customer_request_account_deletion()`; immediate block, 7-day max wording; backup caveat honest).
- Access & consent: `shop_access_grants` read + customer revoke RPC.
- Support page (honest guidance, no fake ticket backend).
- Applications list/status history; customer approval/request-changes bound to latest immutable `application_snapshots` row.
- Activity (`customer_activity` view: status history, access grants, profile versions).
- Notifications (`customer_notifications` table/RLS, status-change trigger, read/read-all RPCs; page + header bell).
- Shared components available: Button, TextField, SelectField, Checkbox, Badge, PortalCard, Alert, EmptyState, LoadingSkeleton, Link, drawer/dialog, etc.
- Accessibility/responsive A5 continuation: skip links/landmarks/single h1 across shells/routes, Checkbox/Badge, 96 headless-Chrome routeÃƒâ€”width samples passed; not a formal WCAG audit.

**Partial / blocked:**

- Overview still has sample-labeled application/activity summaries (real dedicated pages exist).
- Profile avatar UI/persistence absent; profile/customer verification policy/UI absent (U-04).
- Documents page is metadata read-only; **no vault upload/download/version/scan UI**.
- Invitation email delivery not connected (owner creates token manually).
- Audit retention stored as preference only (no purge/archival; conflicts with immutable audit U-29 until policy decided).
- Live browser Supabase auth unverified (`.env.local` absent; credential rotation owner-deferred).

### 1.4 Staff / Owner / Admin / Operator / Reviewer Ã¢â‚¬â€ completed and partial

**Completed foundation (hosted-applied RPCs/RLS + StaffApp/tests):**

- Role-aware StaffApp shell, loading/error/no-membership/invitation acceptance.
- Owner/Admin: members list, role update/remove with last-owner/admin/self guards; invitations create/revoke/accept; customer assignments add/remove; organization name/slug update; security & retention settings (invitations enabled/max expiry enforced; audit retention preference); immutable audit event list; invitation token management.
- Operator: application create/update/submit; field add/delete; derived task queue (missing fields, changes requested, rejected fields, ready-to-submit).
- Reviewer: field verify/reject; internal approve/change-request; internal review history; review requires assigned reviewer.
- Application snapshot created on internal approval; customer approval requires/binds snapshot.

**Partial / not implemented:**

- Admin dashboard still basic relative to Owner; no platform admin.
- No Operator natural-language instruction/autopilot console; no site integration management UI; no document oversight/review UI; no full customer management directory beyond assignments.
- No autopilot orchestrator, requirements/gap UI, QR request UI, AI mapping UI, handoff inbox, submission monitoring/dashboard.

### 1.5 Shared contracts / APIs / workers Ã¢â‚¬â€ partial

- Document Vault metadata/reuse and QR upload session contracts exist in shared; **runtime upload/scan/QR service absent**.
- API document access authorization/signed URL functions exist as service modules; not exposed as product routes yet.
- API deletion service + worker deletion runtime implemented; production queue backend not selected (U-03E/P-22; in-memory adapter is test-only).
- Worker job tokens/runtime/health exist; AI worker runtime plus **Approved Playwright Chromium browser driver/runtime** (2026-12-19: isolated per-job context, URL allowlist/egress route filtering, blocker handoff, hashed evidence, Dockerfile Chromium install, real-browser local mock-site tests) are implemented and wired; live external site submission still requires owner ToS/allowlist approvals.

### 1.6 Decisions / governance

- Approved preserved decisions: A-27 global customer identity/owned vault; U-07 deletion; U-19 sizes; U-26 ClamAV; U-28 registration/upload; U-29 audit integrity; A-28 AI Application Autopilot direction.
- Open decisions requiring owner/legal/security before implementation: **OD-01Ã¢â‚¬Â¦OD-08** (auto-submit authority, site discovery/execution policy, credential/session handling, CAPTCHA/OTP/payment/identity handoff UX, QR token policy, AI provider U-02, site ToS/evidence retention U-23, high-risk site policy U-30), plus U-03E hosting/queue, U-05/U-31 consent evidence/validity, U-08/U-33 legal basis/DPA, U-13/U-27 notification/email provider, U-19R quotas/formats, U-23 evidence retention, U-25 residency, U-03E queue/hosting.
- `D-08`Ã¢â‚¬â€œ`D-11` engineering baselines documented but vault schema/storage/outbox implementation still missing.

---

## 2. How work will proceed (execution rules)

For every roadmap step:

1. Confirm the step's prerequisite decisions are resolved; if not, stop and record the blocker instead of inventing policy.
2. Read the relevant architecture doc and current code; write/update a short implementation plan in `answer.md` or task report.
3. Implement schema/backend/worker/frontend incrementally in small slices; keep existing architecture/design tokens and APIs unless justified.
4. Add/extend automated tests (unit, local/hosted rollback RLS, local mock-site integration, accessibility).
5. Run verification: web tests (with `--maxWorkers=2` if needed), API/worker/shared tests, typecheck, lint, build, format check, `check:links`, `git diff --check`; record what actually ran and what did not.
6. Update `docs/audit/ui-implementation-tracker.md`, `answer.md`, and this roadmap step status.
7. Commit/push only with owner authorization; never print/store/use secrets or `service_role` in browser/VITE vars; never touch production data; never bypass CAPTCHA/OTP/payment/identity/rate-limit/access controls.

---

## 3. Step-by-step roadmap

### Step 0 Ã¢â‚¬â€ Owner decisions & prerequisite closure (blocker gate)

**Status: Ã¢â€ºâ€ Engineering defaults recorded in `docs/architecture/owner-delegated-engineering-decisions.md` (owner-delegated 2026-12-15); legal/provider/hosted-production approvals remain open.**

Decision deliverables:

| ID     | Decision                                                                                                                                                                                               | Needed before       |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------- |
| OD-01  | Auto-submit authority: full autopilot standing authorization vs approval gate per site/risk vs hybrid; who approves high-risk; consent scope/expiry/revocation                                         | Steps 5Ã¢â‚¬â€œ7    |
| OD-02  | Site discovery/execution scope: allowed site families, whether AI-discovered specs require human/legal review before enablement, initial sites                                                         | Steps 4, 6, 7       |
| OD-03  | Credential/session handling: official API/OAuth vs kiosk/session handoff vs remote handoff vs KMS encrypted credential vault                                                                           | Step 6              |
| OD-04  | CAPTCHA/OTP/MFA/payment/identity handoff UX: who completes, channels, timeout/cancel/resume                                                                                                            | Steps 6Ã¢â‚¬â€œ7    |
| OD-05  | QR document-request token policy: expiry/auth/step-up/notification/quotas/formats                                                                                                                      | Step 2              |
| OD-06  | AI provider/model/region/data retention (U-02) + consent text/DPA                                                                                                                                      | Step 3              |
| OD-07  | Per-site ToS/legal review + submission evidence retention/redaction (U-23)                                                                                                                             | Steps 4, 6, 7       |
| OD-08  | High-risk site approval policy (U-30/U-16/U-17 as applicable)                                                                                                                                          | Steps 5Ã¢â‚¬â€œ7    |
| Prereq | D-08Ã¢â‚¬â€œD-11/U-19R vault quotas/formats + legal basis U-08/U-33; notification/email U-13/U-27; production queue/hosting U-03E; Playwright/browser tooling approval; pre-launch credential rotation | Steps 1, 3, 6, 8, 9 |

**Acceptance:** decision records/architecture docs updated; no code uses unresolved policy as if approved.

---

### Step 1 Ã¢â‚¬â€ Document Vault core: storage, upload, validation, ClamAV, download, deletion

**Status: Ã¢Â¬Å“ Partial Ã¢â‚¬â€ Step 1A local foundation implemented (`20261215250000_document_vault_core.sql`): customer_documents/customer_document_versions schema, quarantine/clean private buckets, immutable version trigger, customer upload registration RPC, RLS for customer own + assigned staff with active documents.read grant, local SQL rollback test `document_vault_core_rls.sql` pass (17/17 local SQL suites). Step 1B API signed-download route added (`POST /v1/documents/:documentId/signed-url`) with injected repository/issuer, auth/tenant/consent checks and scan-clean enforcement (`scanStatus` pending/suspicious/malicious/error rejected); route + access tests pass. Step 1C ClamAV scanner/promotion worker foundation added (`apps/worker/src/vault/clamav-scanner.ts`, `scan-worker.ts` + tests): ClamAV exit-code classification fail-closed (0 clean / 1 malicious / timeout/error fail closed), clean-only promotion from quarantine to clean bucket, blocked/error recording without promotion, temp cleanup best effort, no path/secret leakage; 9 tests pass. Step 1D staff consented upload RPC added (`20261215260000_document_staff_upload_rpc.sql`): owner/admin/operator with active `documents.write` grant (operator also requires customer assignment), immutable quarantine version creation/replacement, validation and audit-safe source `staff_upload`; rollback RLS test `document_staff_upload_rls.sql` pass. Step 1E `/portal/documents` real vault UI + API client added: `loadCustomerVaultDocuments` (metadata + current version scan status), `uploadVaultDocument` (client validation PDFÃ¢â€°Â¤50MB/JPEG/PNGÃ¢â€°Â¤30MB, SHA-256, quarantine Storage upload, `customer_register_document_version` RPC, cleanup on RPC failure), real upload panel, scan-status badges, empty/loading/error/preview states; `DocumentsPage.test.tsx`/`vault-api.test.ts` pass. Step 1F deletion integration added (`20261215270000_document_vault_deletion_integration.sql`): trusted purge allows immutable version deletion only under transaction-local customer marker, clears active version pointer, deletes vault versions/documents/objects and folds counts into `documents`; residual verification includes all vault tables; rollback test `document_vault_deletion_rls.sql` pass. Step 1G DB/Storage adapters added: API `SupabaseDocumentAccessRepository` (document + current version, deletion request, identity status, trusted staff RPC) and `SupabaseSignedUrlIssuer` (server-only Storage sign endpoint, clean bucket/path validation, no key/path leakage), runtime env wiring (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` together or route stays 503); document authorization corrected to A-27 global vault semantics (customer own document from any shop context; staff via `document_staff_can_read` RPC mirroring RLS). Worker `SupabaseVaultStorage` (quarantine download to temp, Storage move to clean bucket, cleanup, size cap, path traversal rejection) + `SupabaseVaultScanStore` (service-role scan-state RPCs with fail-closed response validation) + `createVaultScanProcessor` composition; migrations `20261215280000_document_scan_state_rpc.sql`/`20261215290000_document_staff_access_rpc.sql` with rollback tests; local Supabase smoke verified Storage move/sign/download, staff RPC via PostgREST, and the built repository/issuer against a synthetic clean document (cleaned up afterward). Step 1H durable scan queue + worker runtime added: `20261215300000_document_scan_jobs.sql` (`document_scan_jobs` table, insert trigger/backfill, deny-by-default RLS, service-role claim/complete RPCs with leases, attempt bounds, expired-lease takeover, retry-to-failed at max_attempts; rollback test `document_scan_jobs.sql`); worker `SupabaseVaultScanQueue`, `VaultScanLoop` (bounded batch, terminal clean/suspicious/malicious completion, exponential retry, safe logging), `VaultScanRuntime` (health/readiness, non-overlapping polling, graceful stop), `config/vault-env.ts`, and `vault/main.ts` entrypoint (`pnpm --filter @formpilot/worker start:vault`). Live local Supabase smoke through the built worker passed clean promotion and errorÃ¢â€ â€™retryÃ¢â€ â€™clean recovery (job attempt 2) with downloadable clean objects, then synthetic rows/objects were deleted. Remaining: build/run the vault image with an actual ClamAV signature database and resource limits (Dockerfile.vault added, unbuilt), live Supabase Auth session resolver, hosted apply/verification.**

1. Finalize storage architecture per D-08/D-10/D-11: private buckets/prefixes for quarantine/clean/archived, server-generated opaque paths, no public bucket/path exposure, short-lived signed upload/download authorization (reuse `api/documents/access.ts` direction), deletion target synchronization.
2. Add migrations/schema for immutable document versions, metadata, processing/scan/review/verification/retention statuses (D-09), SHA-256 hash, unique version numbers, active version pointer, expiry, uploader provenance, audit events; RLS deny-by-default for customer-own, assigned staff per grants, worker job scope.
3. Implement server upload/download APIs or security-definer RPCs: customer upload, consented staff upload, validation (size U-19, MIME/magic bytes, extensions/PDF/image checks, quotas U-19R), idempotency, no silent overwrite, version replacement.
4. Implement ClamAV scanning worker (isolated, fail-closed, quarantine, signatures/retries/timeouts, status transitions, audit; no availability before clean scan; no scanner details leaked to customer).
5. Wire deletion lifecycle targets for vault metadata/versions/objects; verify U-07 max 7-day process; preserve restore-gate protections.
6. Build `/portal/documents` real UI: upload/replace, status/empty/loading/error, safe feedback; staff document oversight UI within assignment/grant; no false verification/approval badges.
7. Tests: SQL rollback RLS (customer isolation, staff grant/assignment, deletion), upload validation tests, scanner state/retry/fail-closed tests, local storage integration, UI tests; later hosted rollback rerun.

**Acceptance:** authenticated customer uploads synthetic PDF/image Ã¢â€ â€™ validates Ã¢â€ â€™ ClamAV clean Ã¢â€ â€™ available immutable version; malicious/invalid stays quarantined/unavailable; customer sees only own docs; staff sees only authorized docs; deletion lifecycle covers vault files/versions.

---

### Step 2 Ã¢â‚¬â€ Requirements discovery, vault gap analysis & QR document-request flow

**Status: Ã°Å¸Å¸Â¢ Local implementation complete Ã¢â‚¬â€ hosted apply and production integrations pending.** Shared contracts (`packages/shared/src/requirements.ts`, 13 tests) define validated requirement sets/items with provenance, gap engine, requestable gaps, request progress/resume policy, token validation, and opaque QR URL building. Migrations `20261215310000`Ã¢â‚¬â€œ`20261215340000` add versioned requirement sets/items, gap reports/items, document requests/items, SHA-256-hashed short-lived upload tokens (max TTL 900s/max uses 5), request events/audit trigger, RLS, service-role staff-management/refresh/cancel RPCs, customer-session redeem/register/view RPCs bound to `auth.uid()`/`app.current_customer_id()` with cross-customer rejection, scan-clean auto-refresh trigger, and no token hash leakage. API `apps/api/src/document-requests/` adds the service layer (trusted staff authorization via RPC, draft/unvalidated requirement rejection, hashed tokens, rate limits, QR URL without PII, resume sink hook), Supabase service-role repository, runtime wiring (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DOCUMENT_REQUEST_QR_BASE_URL` fail-closed all-or-nothing), and HTTP routes for requirement sets, gap reports, requests, token issuance, view, refresh, and cancel. Web adds `/portal/document-requests/:token`, browser SHA-256 hashing, single-use redeem, request-ID status refresh using the customer view RPC, per-item validation/upload/registration through trusted RPCs, and safe loading/error/expired/revoked/exhausted/not-authorized states. Verified locally: API 170 tests, shared 68, worker 305 pass/7 skipped, web 231, SQL 23/23 rollback suites including request RLS/token/cancel/expiry/customer-RPC/scan-trigger cases; API/web/shared typecheck and targeted lint pass. Remaining externally blocked: hosted apply/RLS verification of the local-only migrations, production notification/email delivery (U-13/U-27), production orchestrator resume sink adapter (the service emits the signal; orchestrator is Step 5), operator requirements/gap UI, and live browser auth verification.

1. Add RequirementSet/requirement item/gap report schema + RPC/APIs with provenance (source URL, locator/hash, confidence, version, kind field/document/constraint/blocker); AI-discovered requirements remain draft/untrusted until schema validation.
2. Implement gap engine: compare requirement items with customer profile/vault documents (ready/missing/expired/scan_pending/unavailable/needs_replacement/ambiguous) and record gap reports.
3. Add document request + request items + upload token tables: hashed short-lived single/multi-use token bound to tenant/customer/application/request/items (OD-05 expiry policy; shared contract max TTL 900s as baseline), rate limits, audit, no PII in QR payload.
4. Implement request/notification service (portal + configured channel when approved) and resume hook for orchestrator job.
5. Build customer portal page/route for document requests (e.g. `/portal/document-requests/:token`): auth/step-up, checklist, upload/retry, validation/scan/review statuses, expiry/denied/used states; mobile-friendly accessible UI.
6. Tests: token security/replay/expiry/cross-customer rejection, gap matching cases, upload Ã¢â€ â€™ scan Ã¢â€ â€™ request-ready Ã¢â€ â€™ job-resume state test, RLS/audit; local mock site not needed yet.

**Acceptance:** given a RequirementSet with missing documents, system creates secure request/QR; customer authenticates and uploads; validation/scan succeeds; vault versions stored; request/job state resumes; no cross-customer access and no PII in QR.

---

### Step 3 Ã¢â‚¬â€ AI provider adapter, document extraction & field mapping/autofill

**Status: Ã°Å¸Å¸Â¢ Local implementation complete Ã¢â‚¬â€ hosted apply, real provider/API adapters and production context/queue integration pending.** Shared contracts (`packages/shared/src/ai.ts`, 15 tests) add consent purposes/status/capture/evaluation, provider-neutral adapter config/request/response shapes, prompt-injection-safe untrusted framing, extraction/requirement-suggestion/field-mapping validation with provenance/confidence and needs-input flags, conservative date/phone/name/address/email/number/checkbox normalization, redacted audit metadata, and PII redaction. Migrations `20261215350000`Ã¢â‚¬â€œ`20261215360000` add immutable versioned consent policies, purpose-specific revocable consents with portal/assisted capture evidence constraints, `consent_epoch`, append-only `ai_runs` metadata with schema allowlist/hash/consent validation and audit triggers, RLS (customer own; staff owner/admin/assignment + documents.read; ai_runs owner/admin only), customer-session grant/revoke RPCs, and service-role assisted-capture/consent-check/AI-run-record RPCs. Worker `apps/worker/src/ai/` adds a provider-neutral adapter with disabled-by-default production provider, mock provider testing fixture, two-checkpoint consent gate, extraction/mapping processor with untrusted-content framing, schema/authorization validation, normalization/provenance/needs-input flags, hashed audit records, bounded provider/job timeouts, retryable vs non-retryable errors, queue/lease/job-token/authenticated-context loop, health/polling runtime, and redacted logs; production defaults fail closed with no testing imports and browser worker remains health-only. Verified locally: shared 83 tests, API 170, worker 346 pass/7 skipped, web 231, local SQL 24/24 including `consent_ai_controls.sql`; lint, Prettier, typecheck and worker build/dist boundary pass. Remaining externally blocked: hosted apply/RLS verification of local-only migrations, real AI provider credentials/DPA (U-02/OD-06), production API-mediated worker ports/context issuance/durable queue, real provider adapter, consent portal UI, orchestrator revocation job cancellation, legal consent text/DPA.

1. Implement provider-neutral AI adapter interface (extraction, requirement suggestions, field mapping/autofill), with U-02/OD-06 provider config server-side only; API keys never in browser/VITE; cost/latency/timeout budgets and audit metadata (provider/model/prompt version/outcome, no unnecessary raw PII).
2. Implement consent enforcement: `ai_extraction`, `ai_form_filling`, `external_submission`, document storage/handoff purposes stored/versioned/revocable; block AI calls without active consent; staff cannot forge consent.
3. Implement schema validation for all AI outputs; source/locator/confidence required; unsourced/low-confidence values marked needing input; never invent personal facts; reject invalid output; prompt-injection defense treats site/document content as untrusted and ignores embedded instructions.
4. Implement extraction from authorized vault documents (text/fields) and mapping to RequirementSet/external field keys with normalization (dates, phone, address, names) and validation rules; flag ambiguities/missing values.
5. Implement AI worker real runtime (replace health-only `apps/worker/src/ai/main.ts` wiring) with queue consumer/job-token context, bounded retries/timeouts, redacted logs.
6. Tests: mock provider fixtures (valid/invalid schema, prompt injection, consent missing, PII redaction), extraction/mapping normalization, provenance/confidence, no real customer data.

**Acceptance:** with consent + synthetic documents, AI returns schema-valid mapped values with source/confidence; missing/ambiguous fields flagged; no-invention/consent/injection tests pass; audit records provider/model/outcome.

---

### Step 4 Ã¢â‚¬â€ Site discovery agent & versioned Integration Registry

**Status: Ã°Å¸Å¸Â¢ Local implementation complete Ã¢â‚¬â€ hosted apply, legal/ToS review, live-site discovery and production browser execution pending.** Shared contracts (`packages/shared/src/integrations.ts`) define validated Integration Specs/revisions (canonical HTTPS domain/URLs, URL patterns, field map, requirement refs, auth method, blocker types, success/receipt spec, selector checks, risk tier), lifecycle/health/ToS enums, spec diffing, and the pure execution gate (draft/prohibited, unapproved ToS, unverified/drifted canary, tenant/revision mismatch, and global/integration/tenant kill switches block execution; high-risk sites require assigned reviewer and all live execution remains exact-snapshot approval-gated by default). Local migrations `20261215370000`Ã¢â‚¬â€œ`20261215380000` add `site_integrations`, immutable `site_integration_revisions`, revision-pinned `site_integration_tenant_enablements`, audited `site_integration_kill_switches`, append-only canary runs, and append-only `site_integration_events`; spec shape/allowlist checks, lifecycle/immutability guards, RLS (staff read; tenant rows scoped to organization; owner/admin canary/events), direct-write denial, service-role draft/revision/review/canary/kill-switch/execution-authorization RPCs (ToS approval required before approval; draft/prohibited cannot execute), and Owner/Admin-only tenant enablement/kill-switch RPCs. Worker `apps/worker/src/ai/discovery/` adds an SSRF-safe discovery pipeline: strict HTTPS/no-credential URL validation, host allowlists, DNS resolution checks blocking private/loopback/link-local/reserved IPv4/IPv6 and mixed answers, redirect revalidation and limits, content-type/size/timeout controls, a deterministic local page interpreter extracting form fields, blockers, auth hints, success signals, requirement/document suggestions with source evidence/hashes, schema-validated draft Integration Spec + draft requirement suggestions, and no live execution enablement; no real network/customer data is used in tests. Web adds `loadStaffIntegrationRegistry`, Owner/Admin tenant enablement/kill-switch RPCs, and `/app/integrations` showing status/ToS/risk/health, revision history with shared spec diffs, tenant enable/disable, and tenant kill-switch controls (non-admin denied). Verified locally: shared 92 tests (10 files), API 170, worker 357 pass/7 skipped (46 files), web 235 (35 files), local SQL 25/25 including `site_integration_registry.sql`; lint, Prettier, typecheck, worker build/dist boundary pass. Remaining externally blocked/not done: hosted apply/RLS verification, legal/ToS per-site review and global review console (service-role review RPC exists; tenant UI is read/tenant-control), live external site discovery in production/main job types (no discovery job type yet), production browser execution/handoff (Steps 5Ã¢â‚¬â€œ6), DB-backed integration create HSM/API adapter and live canary scheduler.

1. Add integration registry schema: `site_integrations` + revisions (canonical domain/URL patterns, program/post resolution, field map, requirement refs, auth method, CAPTCHA/OTP/payment/identity blockers, success signal/receipt spec, ToS/risk status, selectors, version, owner, test target, kill switch); global reference data + tenant enablement; RLS/audit.
2. Implement site discovery agent in AI/orchestrator runtime: explores target site/instructions in background with allowlisted/controlled network/SSRF limits; produces schema-validated draft Integration Spec + RequirementSet with evidence; never auto-enables live submission.
3. Implement policy review workflow (Owner/Admin/legal status per OD-02/OD-07): draft Ã¢â€ â€™ reviewed/approved/prohibited Ã¢â€ â€™ tenant enabled; UI for integration status/version/diff/kill switch.
4. Implement selector/layout validation + canary checks (synthetic/mock/local site or approved synthetic account), drift detection, disable/flag integration; kill switches per integration/tenant/global audited.
5. Tests: registry schema/versioning/RLS, discovery draft schema validation, ToS-disabled blocked, drift detection/kill switch, SSRF/allowlist checks; no live real-site customer data.

**Acceptance:** AI draft cannot execute until approved/enabled; approved site spec version pinned by jobs; canary drift disables/flags; registry UI shows status/kill switch; tests pass.

---

### Step 5 Ã¢â‚¬â€ Autopilot Orchestrator, durable jobs & Operator instruction console

**Status: Ã°Å¸Å¸Â¢ Local implementation complete Ã¢â‚¬â€ production queue vendor/hosting (U-03E/P-22), production API repository/runtime wiring and live worker execution pending.** Shared contracts (`packages/shared/src/orchestrator.ts`, 7 tests) add the 21-state autopilot state machine/transition validator, active/waiting/terminal status classifications, operator instruction parser (customer name, institution, program/post, deadline, HTTPS site URL, clarification questions), and idempotency-key validation; shared total 99 tests. Migrations `20261215390000`Ã¢â‚¬â€œ`20261215400000` add `automation_jobs` (tenant/customer/application links, instruction hash, idempotency uniqueness, plan/refs, attempts/max attempts, cost budget/spend, exact-snapshot approval fields, leases/next-run/cancel/pause/resume state, terminal evidence refs), append-only `automation_job_stages`/`automation_job_events`, state-transition/terminal guards, organization audit triggers with no instruction/PII metadata, RLS (assigned/owner-admin staff with active `applications.manage` grant), staff instruction/pause/resume/retry/cancel RPCs with server authorization, service-role transition/claim/lease/attempt-outcome RPCs with bounded retry/backoff/budget validation, and a document-request-ready trigger resuming `awaiting_documents` jobs to `documents_ready`. API `apps/api/src/orchestrator/` adds the resumable orchestrator service (`previewInstruction`, idempotent `createJob`, `advanceJob` through planning/site-discovery/requirements/gap/document-request/review/documents/fill/snapshot/approval/submission/evidence, `enqueueApplicationResume` matching Step 2's resume sink, pause/resume/retry/cancel/approve, operator/customer notification port, stage retry backoff, budget fail-closed, safe error codes) plus HTTP routes for plan preview, job create/list/get/advance/pause/resume/retry/cancel/approve; local tests use injected mock adapters + in-memory repository (no external network/provider/site). Web adds `/app/autopilot` operator console with instruction composer, parsed plan preview/clarification questions, job creation via `staff_create_automation_job`, per-job timeline/stage/ref/error visibility, and pause/resume/retry/cancel controls; Owner/Admin/Operator only. Verified locally: shared 99 tests (11 files), API 184 (22 files), worker 357 pass/7 skipped (46 files), web 239 (35 files), local SQL 26/26 including `automation_jobs.sql`; lint, Prettier, typecheck, worker build/dist boundary pass. Remaining externally blocked/not done: hosted apply/RLS verification, production queue vendor/hosting selection (U-03E/P-22) and production worker loop executing the orchestrator, Supabase-backed API orchestrator repository/runtime wiring (API routes currently injected/local-test; staff UI uses durable Supabase RPCs/tables), live notification/email channel (U-13/U-27), real external browser submission (Step 6) and standing auto-submit policy/evidence (Step 7).

1. Select/implement production queue/job runtime per U-03E/P-22 (or approved backend); add durable automation job/stage/event tables, leases, idempotency, retries/backoff/timeouts, cancellation, budgets, audit.
2. Implement Operator natural-language instruction intake API/UI in staff workspace: parse/resolve customer, target institution/site, program/post, deadline; show structured plan preview/clarification questions; record instruction/plan/audit; respect role/assignment.
3. Implement orchestrator state machine: instruction Ã¢â€ â€™ planning Ã¢â€ â€™ site discovery Ã¢â€ â€™ requirements Ã¢â€ â€™ gap Ã¢â€ â€™ awaiting_documents/QR Ã¢â€ â€™ AI fill/validation Ã¢â€ â€™ snapshot/authorization Ã¢â€ â€™ optional approval gate Ã¢â€ â€™ queue browser submission Ã¢â€ â€™ receipt/evidence; persist resumable state and stage evidence.
4. Implement pause/resume/retry/cancel/handoff waiting, notifications to Operator/Customer (in-app + configured channel), job timeline/exception queue UI, audit events; integrate existing notifications/activity safely.
5. Tests: orchestrator unit/state machine with mock services; local end-to-end mock flow (instruction Ã¢â€ â€™ mock discovery/requirements/gap Ã¢â€ â€™ mock QR/upload/scan Ã¢â€ â€™ mock AI fill Ã¢â€ â€™ mock submission); retries/cancel/resume/idempotency; RLS/tenant isolation.

**Acceptance:** one Operator instruction creates and drives a resumable job through all steps against local mocks; missing docs pause/resume; failures surface audibly/visibly; audit trail complete; no duplicate jobs.

---

### Step 6 Ã¢â‚¬â€ Browser worker, login/session/credential broker & human handoff

**Status: Ã°Å¸Å¸Â¡ Local-safe browser/handoff/submission layer + handoff API + retention purge complete Ã¢â‚¬â€ Playwright/browser runtime approval, real worker loop, and hosted apply pending.** Shared contracts (`packages/shared/src/browser-automation.ts`, 5 tests) define handoff types/status/mode/15-minute max TTL and safe session/session-secret-field rejection, HTTPS/allowlist browser navigation policy (domain/path patterns, no credentials/private/local hosts/non-HTTP protocols), redacted submission evidence hash validation, and the pure submission authorization gate (idempotency, snapshot hash, integration execution gate, external_submission consent, exact-snapshot approval, duplicate/existing-attempt resume). Migrations `20261215410000`Ã¢â‚¬â€œ`20261215460000` add canonical application snapshot hashing, `submission_attempts` (authorizationÃ¢â€ â€™external_startedÃ¢â€ â€™submitted/needs_review/failed/cancelled transitions, unique active-per-snapshot and tenant idempotency keys, hashed evidence allowlist only, immutable terminal rows, 180-day evidence retention metadata + trusted purge, audit events, staff RLS), `human_handoff_sessions` (CAPTCHA/OTP/MFA/login/account/payment/identity/terms/drift/fallback types, assisted kiosk/remote modes, no credential/OTP columns, expiry/completion guards, audit, customer/staff RLS), and RPCs: service-role `submission_attempt_authorize` (snapshot hash/integration/canary/kill-switch/consent/approval/duplicate checks + resume), `submission_attempt_mark_external_started` (revalidates consent/gate/standing authorization/approval before dispatch), `submission_attempt_record_result`, `human_handoff_create/complete/cancel/expire_due`, retention purge, and customer-session `customer_human_handoff_view`. Worker `apps/worker/src/browser/` adds `BrowserSubmissionService` with fail-closed production driver (`browser_runtime_unavailable`; no Playwright installed), API-mediated bundle/authorization/handoff ports, per-job ephemeral session lifecycle, mapped-field/document upload, blocker handling (CAPTCHA/OTP/login/etc create handoff and never submit; selector drift/unexpected field fail before dispatch), redirect/egress allowlist revalidation, mark-external-started before submit, timeout/uncertain `needs_review` (no blind retry), redacted evidence hashes, and guaranteed session close; credential handoff broker issues opaque 43-char base64url tokens with SHA-256 hashes and bounded TTL (credential vault rejected). API adds `apps/api/src/handoffs/` staff/customer handoff status/complete/cancel/expire-due routes backed by Supabase RPC/repository and the Supabase session resolver; web adds `/portal/handoffs/:handoffId` safe status page. Verified locally: shared 104 tests (12 files at Step 6), API/worker/web/SQL suites green (see `answer.md` for latest counts). Remaining externally blocked/not done: Playwright/browser runtime approval and real isolated browser execution/container isolation/egress enforcement, production browser worker job loop/queue wiring (browser entrypoint remains health-only), real remote browser session relay (handoff status/completion API + kiosk instructions only), hosted apply/RLS verification, real external site ToS approvals, and real-site rollout.

1. Obtain approval/implement browser runtime/tooling (pinned dependency/browser binaries, isolation/container/VM, egress allowlist/SSRF controls, ephemeral job-scoped context/profile, read-only FS, CPU/memory/timeouts, no broad credentials).
2. Implement browser worker against approved Integration Spec: navigate allowed URLs, login/session using approved mechanism, fill mapped snapshot fields, upload snapshot documents, validate before submit, submit, capture redacted evidence/receipt; stop on unexpected/ambiguous fields/account selection.
3. Implement credential/session broker per OD-03: official API/OAuth/SSO; assisted kiosk/session handoff (customer enters own login/OTP privately; Operator never sees); remote handoff link if approved; optionally KMS/envelope-encrypted credential vault with short-lived decryption/audit/rotation only after separate approval; account creation flow with human terms/privacy acceptance and OTP; no password/OTP logging/storage.
4. Implement human handoff UX/API: pause `awaiting_human_handoff` for CAPTCHA/OTP/MFA/payment/identity/terms/unexpected fields; in-shop/portal handoff screen; timeout/cancel/resume; audit completion without codes/secrets; manual-assisted fallback.
5. Implement submission authorization boundary & idempotency: serialized transaction/locks revalidating token/snapshot hash/consent/authorization/approval gate/integration/ToS/kill switch/no duplicate before `authorized`; dispatch intent/issued/submitted/uncertain states; blind retry prohibited; `needs_review` reconciliation.
6. Tests: local mock external site end-to-end (fill/upload/submit/receipt), SSRF/egress/isolation/no cross-job cookies, selector drift, CAPTCHA/OTP/login handoff no-bypass, duplicate/timeout reconciliation, kill switch; no real customer accounts/documents.

**Acceptance:** approved mock site full flow submits with receipt/evidence; CAPTCHA/OTP/login pauses for human handoff and resumes; no bypass path; isolation/SSRF/duplicate tests pass.

---

### Step 7 Ã¢â‚¬â€ Auto-submit policy, submission evidence, site rollout & full end-to-end acceptance

**Status: Ã°Å¸Å¸Â¡ Partial Ã¢â‚¬â€ local policy/standing-authorization/retention/provider/repository foundations complete; real site rollout, prod worker runtime, legal approvals and hosted apply blocked.** Shared `packages/shared/src/auto-submit.ts` adds `evaluateAutoSubmitPolicy` over the Step 4 integration gate + Step 6 submission gate inputs: default exact-snapshot approval gate per OD-01, standing/full autopilot only with active scoped authorization + explicit unattended approval, high-risk sites always approval-gated with assigned reviewer (OD-08), stale snapshot/integration revision invalidation, revoked consent after checkpoint, duplicate, kill switch, and external_submission consent blocks. Migrations `20261215430000`Ã¢â‚¬â€œ`20261215460000` add 180-day hash/reference evidence retention + service-role purge RPC, customer-granted/revocable standing submit authorization table/RPCs (application/site/policy/expiry scoped; high-risk rejected), dispatch-time consent/authorization revalidation, automation job approval columns + service create RPC, and handoff API service authorization. Worker adds a provider-neutral OpenAI-compatible HTTP AI adapter (configurable base URL/model/key/region/timeout/budget; default disabled; no credential logging) for U-02 model flexibility. API adds Supabase session resolver (staff/customer principal lookup), Supabase durable automation job repository, and handoff API routes; web Overview now loads real application/document/activity data and Profile supports private avatar upload/remove persistence. Verified locally: see `answer.md` (shared/API/worker/web/SQL all green). Remaining blocked: OD-01/02/04/07/08 real-site legal/owner approvals, U-02 DPA/provider signature, U-23 legal retention sufficiency, production browser/worker/AI API mediation and queue runtime wiring, real orchestrator adapters/runtime wiring in `server.ts`, remote browser relay, production email/notification transport, hosted apply/RLS verification, full formal accessibility/security review (Steps 8Ã¢â‚¬â€œ9).

1. Implement consent/auto-submit policy engine: standing customer authorization bound to tenant/agency/site/application/policy version/expiry/revocation; optional approval gate per site/risk; high-risk rules; snapshot invalidation on any data/document/integration/program change; revocation race handling.
2. Implement submission evidence storage/retention/redaction per U-23: receipt/reference, timestamps, redacted screenshots/hashes, integration revision, approval/authorization IDs, access controls, deletion/retention hooks.
3. Enable first approved real site integrations only after OD-02/OD-07 review; run canary/synthetic checks; monitor success/handoff/drift/duplicate/cost metrics; keep kill switches ready; manual fallback for prohibited/blocked sites.
4. End-to-end acceptance across modules: Operator instruction Ã¢â€ â€™ AI discovery/requirements Ã¢â€ â€™ gap/QR Ã¢â€ â€™ customer upload/scan Ã¢â€ â€™ AI extraction/mapping Ã¢â€ â€™ snapshot Ã¢â€ â€™ auto-submit Ã¢â€ â€™ receipt/evidence/audit; failure cases (missing docs, CAPTCHA/OTP, site drift, timeout, duplicate risk, consent revoked).
5. Security review: tenant isolation tests with 2 orgs/staff/customers; no cross-tenant vault/submission; secret/OTP redaction; prompt-injection; audit immutability; worker token replay/revocation.

**Acceptance:** full local/mock end-to-end passes; approved synthetic site test passes; all preconditions/duplicate/revocation/no-bypass tests pass; evidence visible to authorized roles only.

---

### Step 8 Ã¢â‚¬â€ Remaining product/UX gaps & operational polish

**Status: 🟡 Partial — Overview real data, avatar persistence, audit archive manifest, email transport and hosted verification complete; live email delivery/auth/accessibility items remain.** Overview uses real application/document/activity reads; Profile supports private avatar upload/signed URL/remove; immutable audit archive manifest RPC/API added; Resend-compatible email transport added (default disabled); hosted Supabase migrations (45/45), 30/30 hosted rollback suites and zero persisted rows verified 2026-12-19. Live invitation email delivery requires provider/domain/credential approval; live auth verification requires owner credential rotation; axe/Pa11y/Playwright accessibility tooling approval (U-14) remains pending (Playwright runtime approval for browser worker does not cover formal WCAG audit tooling).

1. **Overview real data:** replace sample application/activity summaries with real counts/recent activity from existing APIs; keep honest empty/error/loading states.
2. **Profile avatar / verification:** implement avatar persistence RPC/UI per existing private avatar bucket (or explicitly defer); profile/customer verification only after U-04 policy decision (no false badge).
3. **Invitation email delivery:** choose provider/domain/U-27/U-13 decision; implement provider-neutral email outbox with safe token delivery/expiry; keep manual token fallback offline; do not log tokens.
4. **Audit retention policy:** resolve OD-07/U-21/U-29 conflict before any purge/archival; implement archival/retention with immutable/hash-chain evidence if approved; keep preference honest until enforced.
5. **Hosted verification:** COMPLETE 2026-12-19 — all 45 migrations applied hosted (`rpxyaemdmcxwszulzhuw`), 30/30 hosted rollback RLS/security suites passed, zero persisted rows verified, `supabase db lint` only unused-variable warnings.
6. **Live auth verification:** owner rotates credentials/removes exposed keys, configures local `.env.local` with public publishable key only; verify login/session flows; never use old exposed credentials.
7. **Accessibility completion:** obtain approval for axe/Pa11y/Playwright tooling (U-14); run formal WCAG 2.2 AA audit, keyboard/screen-reader script, visual regression; fix findings.

**Acceptance:** each item implemented with tests/docs or explicitly marked deferred with decision/blocker; no fake data or security weakening.

---

### Step 9 Ã¢â‚¬â€ QA, security, deployment & pre-launch

**Status: Ã¢Â¬Å“ Pre-launch.**

1. Expand automated suites: API/worker integration, orchestrator/browser mock E2E, RLS/tenant isolation, SSRF/egress, idempotency/duplicate reconciliation, handoff/no-bypass, deletion, vault scanning; API/worker/shared tests run in CI with web suite.
2. Run full checks: all unit/integration/RLS tests, typecheck, lint, build, format, check:links, bundle-secret check, dependency audit; record actual results and non-runs honestly.
3. Production readiness: hosting/region decision U-03E/U-25, production queue backend, observability/alerts/cost budgets, backup/restore/PITR policy, incident response/kill-switch drills, rate limits/quotas, retention/DPA/legal reviews.
4. Production security checklist: secrets scanning, RLS audit, least-privilege service roles, no service-role in browser, worker isolation, audit integrity/anchors, deletion lifecycle verification, vulnerability/dependency review.
5. Owner-only pre-launch credential rotation and deployment dry run; final security sign-off; only then production launch.
6. Do not start Document Vault/AI/browser work without prerequisite decisions; do not bypass controls; do not claim WCAG/security certification without evidence.

---

### 2026-12-19 increment (local-safe)

- **Hosted Supabase apply (COMPLETE 2026-12-19):** after owner logged CLI in as the FormPilot-owning account (`prithibiraj247@gmail.com`), `supabase migration list --linked` showed 21 applied + 24 pending; dry-run listed the exact 24 pending additive migrations; `supabase db push --linked --yes` applied all 24 successfully; second `migration list` shows 45/45 matched; hosted `db query --read-only` confirms 55 public tables, 59 RLS policies, 45 migration history entries; all 30 rollback SQL suites passed hosted and zero persisted test rows confirmed.
- **OpenRouter AI provider:** added API-side provider-neutral OpenRouter/OpenAI-compatible adapter (`apps/api/src/ai/openrouter-provider.ts`), env config (`AI_PROVIDER_ENABLED`, `AI_PROVIDER_BASE_URL=https://openrouter.ai/api/v1`, `AI_PROVIDER_MODEL`, `AI_PROVIDER_API_KEY`/`OPENROUTER_API_KEY`, timeout/site/app metadata), safe Owner/Admin status route `/v1/ai/provider`, server wiring, tests and `.env.example` docs. Disabled by default; no real call without server-side key and legal/DPA approval.
- **Remote handoff flow:** migration `20261215470000` adds hash-only `human_handoff_tokens`, service-role issue/redeem RPCs, customer-session `customer_human_handoff_complete_remote` RPC, replay/expiry/cross-customer checks, audit events; API staff remote-token issue + customer remote-complete routes; web HandoffPage completes remote handoff using URL token hashed in-browser (no secret inputs displayed). No actual live browser screen relay yet.
- **Audit archival:** migration `20261215480000` adds immutable `organization_audit_archives` hash manifests + service-role `organization_audit_archive_range` RPC that archives metadata/hash without deleting immutable audit rows (U-29); API `/v1/audit-archives` create/list for Owner/Admin; SQL/route tests.
- **Email transport:** provider-neutral Resend-compatible HTTP transport (`apps/api/src/notifications/email-transport.ts`), disabled by default; env config `EMAIL_PROVIDER`, `EMAIL_API_KEY`/`RESEND_API_KEY`, `EMAIL_FROM`, base URL/timeouts; safe validation and tests. Not wired to invitation delivery provider/domain (owner credential/domain decision pending).
- **Still not implemented:** production API-mediated worker adapters/job-token issuance/durable queue loop deployment for AI/browser/queue workers (Playwright driver + browser runtime loop exist and fail closed without API adapters), live orchestrator adapters wired in `server.ts`, live external site ToS/allowlist approval and remote browser screen relay, live auth/credential verification, formal accessibility tooling/WCAG audit, production hosting/backups/observability, final security sign-off.

### 2026-12-19 incremental maintenance worker

- Added dedicated worker maintenance runtime (`apps/worker/src/maintenance/`): strict env parsing, service-role-only Supabase RPC store for `human_handoff_expire_due`, `submit_authorization_expire_due`, `submission_evidence_purge_due`, health/readiness server, interval loop, and tests; scripts `start:worker:maintenance` / `dev:worker:maintenance` added. This completes the scheduled expiry/retention runtime for the local SQL RPCs; hosted migrations for its RPCs are now applied (2026-12-19); production deployment of the maintenance worker remains pending.

## 4. Milestone dependency summary

```text
Step 0 Decisions
  Ã¢â€Å“Ã¢â€â‚¬Ã¢â€ â€™ Step 1 Vault + ClamAV Ã¢â€â‚¬Ã¢â€ â€™ Step 2 Requirements/Gap/QR Ã¢â€â‚¬Ã¢â€Â
  Ã¢â€Å“Ã¢â€â‚¬Ã¢â€ â€™ Step 3 AI provider/extraction/mapping Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€Â¤
  Ã¢â€Å“Ã¢â€â‚¬Ã¢â€ â€™ Step 4 Site Discovery/Integration Registry Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€Â¤
  Ã¢â€Å“Ã¢â€â‚¬Ã¢â€ â€™ Step 5 Orchestrator + Operator Console Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€Â¤
  Ã¢â€â€Ã¢â€â‚¬Ã¢â€ â€™ Step 6 Browser Worker + Handoff + Submission Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€Â¤
                                                           Ã¢â€“Â¼
                                 Step 7 Auto-submit policy + E2E + evidence
                                                           Ã¢â€“Â¼
                                 Step 8 Remaining portal/staff polish
                                                           Ã¢â€“Â¼
                                 Step 9 QA/security/deployment/pre-launch
```

### Immediate next action

**Current state (2026-12-19):** Steps 1–6 local-safe implementations, Step 7 local policy/standing-auth/retention/provider/repository foundations, Step 8 Overview/avatar/audit-archive/email-transport items, hosted Supabase migrations (45/45) + hosted rollback RLS verification (30/30), approved Playwright Chromium browser driver/runtime, and OpenRouter-compatible AI adapter are implemented and verified. Remaining owner-gated items: live OpenRouter key/DPA approval, real-site ToS/allowlist/rollout, production API-mediated worker/queue/hosting/email decisions, live auth credential rotation, formal accessibility audit, and final security sign-off.

### 2026-12-20 increment (Owner decisions #3–#8, local-safe)

- **#3 Website Registry governance:** platform Super Admin separated from Business Owner/staff; separate global vs business approvals; owner-delegated permissions; reasoned audit; default-deny requires both layers. Local migrations `20261215520000`/`20261215530000`/`20261215550000`; docs `website-registry-governance.md`.
- **#4 Family document scope:** fail-closed gate (non-production, owner flag, per-member consent confirmation, ZDR policy verification, private quarantine confirmation) `apps/api/src/ai/real-family-document-gate.ts`; docs `real-family-document-testing.md`; production activation separate.
- **#5 Remote browser relay:** CDP Screencast + WSS gateway, 15-min max sessions, single-use hashed tickets, customer-bound authorization, strict input allowlist (no raw CDP/eval/clipboard/file/recording), auto-revoke on expiry/handoff termination, Playwright source, browser worker wiring, portal canvas viewer. Local migration `20261215580000`; docs `remote-browser-relay.md`.
- **#6 Email workflows:** Resend backend module + 8 workflow templates + outbox/audit + manual single-use expiring tokens + domain verification gate; local migration `20261215570000`; docs `email-delivery-workflows.md`.
- **#7 API-mediated document upload:** portal cutover to `/v1/documents/upload`; server validation/consent/SHA-256/quarantine; provider-independent storage adapter (Supabase default/Azure Blob); ClamAV scan queue unchanged; local migration `20261215540000`; docs `api-mediated-document-upload.md`.
- **#8 Background AI pipeline:** PostgreSQL `ai_worker_jobs` queue + API-mediated worker endpoints + dedicated AI worker OCR/classification/mapping/validation/retry/audit/result flow + optional Azure Service Bus wake-up signal adapter + local 14-stage E2E; local migration `20261215560000`; docs `background-ai-worker-pipeline.md`.
- **Verification:** shared 114, API 253, worker 404 pass/7 skipped, web 258, local SQL 37/37 rollback suites; typecheck/build/lint/format/links/env/bundle-secret/workspace checks pass.
- **Not done/hosted blocked:** all new migrations (`20261215520000`–`20261215580000`) are local-only and NOT hosted-approved; no real provider/email/relay traffic or Azure resources; hosted `490+500` still blocked by CLI login 403; production activation/deployment remains owner-gated.
