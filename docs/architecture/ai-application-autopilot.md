# FormPilot AI — AI Application Autopilot Architecture

**Status:** Owner-approved product direction (2026-12-15). This document is the authoritative architecture target. It supersedes conflicting manual workflow assumptions in earlier Phase 0 documents. Steps 3–6 local-safe layers are implemented (AI contracts/consent/audit/extraction-mapping runtime; Integration Registry/discovery/UI; durable automation jobs/orchestrator/operator console; browser submission authorization/handoff/evidence schema+RPCs, fail-closed submission service/mock-site tests, handoff token broker, and customer handoff status page); production provider/browser runtime, production queue vendor/hosting, live site discovery, remote handoff relay, legal ToS approvals, and Step 7 standing auto-submit/rollout remain pending.

**Related:**

- [`document-requirements-and-qr-upload.md`](document-requirements-and-qr-upload.md)
- [`site-automation-and-human-handoff.md`](site-automation-and-human-handoff.md)
- [`../phase-0/product-scope-correction.md`](../phase-0/product-scope-correction.md)
- [`../phase-0/browser-automation-policy.md`](../phase-0/browser-automation-policy.md)
- [`../phase-0/human-approval-workflow.md`](../phase-0/human-approval-workflow.md)

---

## 1. Owner direction

FormPilot AI is an **AI Application Autopilot** for agencies and service providers.

The Operator does not manually prepare fields or fill external forms. The Operator gives a natural-language instruction or message:

> “Apply for Karim to the CSE department of XYZ University.”

The AI system must then, end-to-end:

1. Understand the instruction and resolve customer, institution, position/program, destination, and deadline.
2. Find the correct external website/application portal and explore it in the background.
3. Discover the website’s required fields, formats, documents, fees/deadlines, login/account requirements, and blockers.
4. Compare those requirements against the customer’s Global Profile and Document Vault.
5. Identify missing, expired, rejected, unscanned, or invalid documents/data.
6. Generate a secure QR code / upload request so the customer can upload missing items; uploaded documents are validated, scanned, stored in the customer vault, and the automation resumes.
7. Use AI extraction and field mapping to populate every required field in the exact external format.
8. Apply the configured consent/authorization/submission policy and submit the application automatically.
9. Record receipts, evidence, status, notifications, and immutable audit events.

**The primary product is automation.** The Vault and portal are supporting capabilities, not manual workflow bottlenecks.

---

## 2. Non-goals and non-negotiable constraints

FormPilot AI is not a form builder and does not replace external websites.

The following are **not** design options and must never be added:

- CAPTCHA bypass, solving-farm abuse, or bot-detection evasion.
- OTP/MFA interception or bypass.
- Payment execution without explicit human authorization or card-entry bypass.
- Identity-verification bypass.
- Circumvention of rate limits, access controls, or site prohibitions.
- Use of stolen, shared, or scraped credentials.
- Silent submission of altered data outside the approved/consented automation scope.
- Storing secrets, OTPs, raw credentials, or full PII in logs/screenshots/error messages.

When a site requires a prohibited step (for example CAPTCHA or OTP), the job pauses for a **human handoff** as specified in [`site-automation-and-human-handoff.md`](site-automation-and-human-handoff.md).

---

## 3. End-to-end automation workflow

```text
Operator instruction
  → Instruction intake & structured plan
  → Site discovery + Integration Spec lookup/draft
  → Requirements extraction (fields + documents + constraints)
  → Vault/profile gap analysis
  → Missing-document QR/secure upload request (if needed)
  → Customer uploads → validation → scan → vault version
  → AI extraction + field mapping + format validation
  → Snapshot creation + consent/authorization policy evaluation
  → (Optional human approval if policy requires)
  → Browser worker autofill + submit
  → Receipt/evidence/audit + notification
```

| Stage                   | Input                                             | AI/system behavior                                                                                                                       | Output/evidence                                                                 |
| ----------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **0. Instruction**      | Operator message (text/voice later)               | Resolve customer, target institution/site, program/post, deadline; ask clarification when ambiguous                                     | `automation_request`, structured `application_plan`, operator instruction audit  |
| **1. Site discovery**   | Plan                                              | Find canonical portal URL, verify it is the correct site/program; check integration registry; if unknown, run discovery agent             | Site candidate record, normalized URL, risk/ToS status, discovery evidence      |
| **2. Requirements**     | Site/form pages                                   | Explore application instructions; extract required fields, formats, required documents, fees/deadlines, login/captcha/OTP blockers         | Versioned `RequirementSet` with source URLs, confidence, timestamps             |
| **3. Gap analysis**     | RequirementSet + customer profile/vault           | Compare requirement items against vault data/documents; classify ready/missing/expired/rejected/unscanned/ambiguous                       | `gap_report`, `document_requests`                                               |
| **4. Missing docs**     | Gap report                                        | Create secure upload request + QR/link; notify customer; wait/pause job; resume after uploads pass validation/scan                          | QR token record, upload records, vault versions, scan results                   |
| **5. AI preparation**   | Vault/profile data + RequirementSet               | Extract values with source/locator; map to exact external field keys; normalize dates/phones/addresses; flag low confidence/missing data | Mapped values with provenance/confidence, validation report                     |
| **6. Authorization**    | Prepared snapshot + consent/autopilot policy      | Create immutable snapshot with canonical hash; verify active consents and submission authorization/approval policy                          | Snapshot hash, consent evidence, approval/authorization record                  |
| **7. Submission**       | Snapshot + job token                              | Browser worker logs in via approved handoff/session; fills form; uploads documents; handles blocks only through permitted handoff; submits | Submission attempt, screenshots/receipt hash, external reference, outcome       |
| **8. Completion**       | Submission result                                 | Record confirmed success/failure/uncertain outcome; notify operator/customer; reconcile if uncertain; audit                             | `submission` record, receipt/evidence, notification, audit events               |

---

## 4. Core components

| Component                        | Responsibilities                                                                                                                  | Notes                                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Operator Console**             | Natural-language instruction, plan preview, clarification, job status, human handoff inbox, override/cancel/kill switch           | Existing `StaffApp` is the starting shell; autopilot UI is future work                   |
| **AI Orchestrator / Workflow Engine** | Durable stage/state machine, queue jobs, retries, pause/resume, timeouts, human-handoff waiting, idempotency                       | All stages auditable; never loses partial evidence                                       |
| **Site Discovery Agent**         | Discover target portal/program, explore forms/instructions, produce draft Integration Spec and RequirementSet                    | Output is untrusted until schema-validated and, for new sites, reviewed/enabled          |
| **Integration Registry**         | Versioned site specs: URLs/patterns, field mappings, requirements, auth method, ToS status, risk tier, selectors, kill switch      | Global reference data + per-tenant enablement                                            |
| **Document Requirements Engine** | Extract/document required fields, formats, documents, fees, deadlines; maintain requirement provenance                            | Detailed in [`document-requirements-and-qr-upload.md`](document-requirements-and-qr-upload.md) |
| **Vault & Gap Analyzer**         | Customer-owned profile/documents; compare against RequirementSet; issue missing-document requests                                 | Customer ownership and tenant isolation preserved                                        |
| **Document Request/QR Service**  | Signed short-lived tokens, QR creation, portal upload page, notification, upload tracking, resume orchestrator                     | QR contains no PII or direct storage paths                                               |
| **AI Extraction & Mapping**      | Consent-gated document extraction, field mapping, normalization, confidence, source attribution                                   | Provider-neutral adapter; provider/model/region/retention decision U-02 required         |
| **Snapshot/Authorization Service** | Canonical snapshot, SHA-256 hash, consent/authorization policy evaluation, optional approval gate                               | Replaces old mandatory manual staff-review gate as default; policy-configurable           |
| **Browser Worker**               | Isolated ephemeral browser execution, form fill, upload, submission, evidence capture, kill switch                                 | Job-scoped tokens; no broad service credentials; network restricted                      |
| **Credential & Session Broker**  | Assisted login/session handoff, optional future encrypted credential vault, OAuth/API integration, OTP/MFA handoff                | See [`site-automation-and-human-handoff.md`](site-automation-and-human-handoff.md)        |
| **Queue / Job Runtime**          | Durable jobs, leases, bounded retries, cancellation, priorities, rate limits, cost/time budgets                                    | Built alongside API/worker foundation later                                              |
| **Audit/Evidence/Notification**  | Append-only audit, job evidence, submission receipt, customer/operator notifications, retention policy                            | Approved U-29 audit integrity rules remain; no secrets/PII in logs                        |

---

## 5. Automation job state machine

```text
instruction_received
  → planning
  → site_discovery
  → requirements_discovered
  → gap_analysis
      → awaiting_documents (QR/upload request active)
          → documents_uploading → validating → scan_pending → documents_ready
      → waiting_for_customer_clarification
  → filling
  → awaiting_human_handoff (login / OTP / CAPTCHA / account creation / payment / identity)
      → filling
  → ready_for_submission
      → awaiting_approval (only if policy requires an approval gate)
      → submitting
          → submitted (receipt/evidence confirmed)
          → needs_review (uncertain outcome / duplicate risk / site drift)
          → failed (known failure; retry only per policy)
  → cancelled
```

- Every transition emits an audit event with job ID, tenant/customer/application IDs, actor/worker, timestamp, and outcome.
- A job waiting for missing documents or human handoff is resumable and does not lose discovered requirements.
- Unknown/ambiguous external submission outcomes become `needs_review`; blind retries are forbidden.

---

## 6. Proposed data model additions

Existing `applications`, `application_fields`, `application_snapshots`, `application_status_history`, `application_reviews`, `application_customer_approvals`, `customer_notifications`, `customer_activity`, `organization_audit_events` remain foundations.

New/proposed entities (schema design not implemented yet):

- `site_integrations` — canonical site/program registry, version, risk/ToS status, auth method, enabled flag, kill switch.
- `site_integration_revisions` — versioned field maps, URL patterns, selectors, requirements hash, change notes.
- `automation_jobs` — job state, plan, operator instruction, assignment/tenant/customer/application links, retries, timings, cost.
- `automation_steps` / `automation_events` — stage transitions, discovery attempts, evidence references.
- `requirement_sets` + `requirement_items` — discovered required fields/documents/formats/deadlines, source URLs, confidence, version.
- `gap_reports` — computed missing/expired/rejected/unscanned items per requirement set and customer vault snapshot.
- `document_requests` + `document_request_items` + `document_upload_tokens` — secure QR/upload request state and signed token hashes.
- `external_submission_attempts` — idempotency key, authorization boundary, timestamps, external reference/receipt, outcome.
- `human_handoff_sessions` — paused reason, allowed actions, expiry, completion/evidence, no OTP/password storage.
- `site_credentials` (future only if encrypted credential vault approved) — KMS/envelope-encrypted references, never raw secrets; audited use.
- `submission_evidence` — redacted screenshot/metadata hashes and storage references under retention policy.

All tenant/customer-scoped tables require RLS, deny-by-default grants, and server/RPC-only writes for privileged fields.

---

## 7. Site discovery and integration lifecycle

1. **Candidate** — AI discovers canonical site/program URL and verifies identity.
2. **Draft spec** — AI generates structured draft: URL patterns, steps, fields, document requirements, login/CAPTCHA barriers, success signal.
3. **Risk/ToS review** — Admin/legal marks site `approved`, `prohibited`, or `unreviewed`; unreviewed/prohibited cannot execute live submissions.
4. **Enabled for tenant** — Owner/Admin enables the integration for their organization.
5. **Canary/monitoring** — synthetic checks detect selector/layout drift; failures disable/flag integration.
6. **Versioning** — site changes create a new revision; old jobs reconcile against their pinned revision.
7. **Kill switch** — per integration, tenant, and global.

A discovery draft never auto-enables live submission. The system supports broad AI discovery, while enabling execution remains policy-controlled.

---

## 8. Snapshot, consent, and auto-submit policy

- An **immutable snapshot** captures the exact target site/integration, program, field values, document version references, and canonical hash.
- The AI Orchestrator generates the snapshot after filling/validation.
- **Full-autopilot mode:** once the required customer consent/authorization is active for AI processing, vault access, and external submission, the AI may submit automatically after preparation and document completion. Operator/Reviewer manual field entry is not required.
- **Optional approval mode:** per-site or per-risk policy may require an explicit customer approval or internal check of the exact snapshot before submission. This is configurable, not the default manual bottleneck.
- Any change to values, documents, integration, or target program creates a new snapshot and invalidates stale authorization/approval.
- High-risk sites (government/visa/financial/identity) may be configured to require an additional approval gate.
- Consent and submission authorization are separate from service agreement acceptance and cannot be silently granted by staff.

Exact approval/consent policy is an owner decision tracked in `unresolved-decisions.md`; the architecture supports both full autopilot and optional gates without changing the core workflow.

---

## 9. Missing-document QR flow (summary)

Detailed specification: [`document-requirements-and-qr-upload.md`](document-requirements-and-qr-upload.md).

- AI discovers required documents and computes gaps.
- Missing items create a `document_request`.
- Customer gets QR code + portal notification; QR encodes only a short-lived signed token/URL, never PII or credentials.
- Customer authenticates, uploads requested documents, sees required formats/deadlines.
- Uploads go through validation, malware scan (ClamAV per approved U-26), immutable versioning, and audit.
- Once clean and ready, the orchestrator resumes the application automatically.

---

## 10. Human handoff, login, account creation, CAPTCHA, OTP

Detailed specification: [`site-automation-and-human-handoff.md`](site-automation-and-human-handoff.md).

Summary:

- **CAPTCHA / OTP / MFA / payment / identity checks:** never bypassed. Job pauses with clear handoff; a human completes the step in an isolated browser session or secure handoff UI; job resumes.
- **Login/account creation:** prefer official API/OAuth; otherwise customer/operator uses assisted kiosk session handoff; optional encrypted credential vault only with separate owner/security approval; AI can pre-fill account forms but never accept terms/privacy on the customer's behalf.
- **Site blocked/anti-bot:** respect site policy; mark integration blocked/disabled; manual-assisted fallback; no evasion.

---

## 11. UI surfaces (future implementation)

- **Operator:** single instruction composer, live plan preview, job timeline, missing-doc/handoff alerts, retry/cancel.
- **Customer portal:** document requests, QR upload page, scan/review status, application status, consent/authorization, approval gate if enabled, notifications.
- **Owner/Admin:** site integrations, ToS/risk status, tenant enablement, credentials/session policy, audit/evidence/KPI dashboard, kill switch.
- **Reviewer (optional/policy):** only appears when internal review/approval gate is configured; can review snapshot, sources, and confidence flags.

---

## 12. Security, privacy, and audit

- Tenant isolation and least privilege at API/RLS/storage/worker layers.
- Customer vault ownership remains customer-centric (A-27).
- AI provider processing requires explicit consent/purpose; provider/model/region/retention decision U-02 required.
- No raw PII, credentials, OTPs, tokens, or document content in logs; screenshots redacted/hashed where possible.
- Append-only audit with hash chain/checkpoints per approved U-29.
- Job tokens bind tenant, customer, application, snapshot hash, integration, and expiry.
- Data retention/deletion stays under approved U-07 (max 7 days active data/objects, provider backup caveats) and U-23 evidence retention decision.
- Prompt-injection safety: site content and document content are untrusted; AI must not follow instructions from pages/documents; schema validation and allowlisted actions apply.

---

## 13. Error handling and resilience

| Situation | Behavior |
|---|---|
| Site unavailable/maintenance | Retry with bounded backoff; notify operator; manual fallback |
| Selector/layout drift | Flag needs_review, capture evidence, disable integration revision if repeated |
| Missing document | Pause at `awaiting_documents`, generate QR/upload request; resume when ready |
| Customer upload rejected/re-scanned | Notify customer; keep job paused; allow replacement |
| CAPTCHA/OTP/login block | Pause at `awaiting_human_handoff`; resume after human action; never bypass |
| Submission timeout/uncertain response | `needs_review`; reconcile with site/evidence; no blind retry |
| Duplicate risk | Block submission; incident/kill switch; reconcile |
| Consent revoked | Cancel new jobs; stop further actions; flag already-sent attempts |
| Site ToS prohibits automation | Disable integration; manual-assisted fallback only |

---

## 14. Implementation state and next phases

**Implemented locally (Step 3, local-safe):** shared AI/consent contracts, versioned consent policies/records with grant/revoke/check/assisted-capture RPCs and RLS, append-only `ai_runs` metadata audit, provider-neutral AI adapter boundary (external provider disabled by default), two-checkpoint consent gate, extraction/mapping processor with untrusted-content framing/schema validation/normalization/provenance/needs-input flags, hashed audit submissions, and AI worker queue/lease/job-token/authenticated-context loop + health runtime with redacted logs. Production API-mediated ports/context issuance, real provider, hosted apply and UI remain pending.

**Implemented locally (Step 4, local-safe):** versioned `site_integrations`/revisions, TypeScript Integration Spec validation/diff/execution gate, tenant enablement pinned to approved revisions, audited per-integration/tenant/global kill switches, append-only canary/drift results, service-role review/canary/authorization RPCs, SSRF-guarded discovery agent producing schema-validated draft specs/requirement suggestions/evidence (no auto-enablement), and `/app/integrations` staff UI with status, revision diff, tenant enablement, and kill switch controls.

**Implemented locally (Step 5, local-safe):** shared operator instruction parser/state machine; durable `automation_jobs`/stages/events with leases, attempts/backoff, budgets, idempotency, pause/resume/retry/cancel, exact-snapshot approval fields, audit, and RLS; service-role local Postgres queue RPCs (claim/complete/transition) and staff intake/lifecycle RPCs; resumable `AutomationOrchestratorService` with injected mock adapters, notification port, document-request resume sink, stage retries/budget fail-closed, API routes for plan/create/list/get/advance/actions, and `/app/autopilot` operator console.

**Implemented locally (Step 6, local-safe):** shared browser navigation allowlist/handoff/submission-gate/evidence contracts; `submission_attempts` and `human_handoff_sessions` schema, guards, audit, RLS, and service/customer RPCs (snapshot hash, integration+ToS+canary+kill-switch checks, external_submission consent, exact-snapshot approval, duplicate/idempotency/resume, external-started/result/evidence/reconciliation, handoff create/complete/cancel/expire/view); `BrowserSubmissionService` with fail-closed production driver (Playwright not installed/approved), mock-site full-flow/handoff/drift/SSRF/timeout/isolation tests, and assisted/remote handoff token broker; customer `/portal/handoffs/:handoffId` status page. Live browser runtime/tooling, production handoff relay/session UI completion, production browser worker loop, and Step 7 standing auto-submit/evidence retention/rollout remain pending.

**Implemented locally (Step 7 partial, updated 2026-12-18):** shared `evaluateAutoSubmitPolicy` enforcing default exact-snapshot approval (OD-01), standing/full autopilot only with active scoped standing authorization + explicit unattended approval, high-risk assigned-reviewer/approval requirement (OD-08), stale snapshot/integration invalidation, consent-revocation-after-checkpoint, duplicate, kill-switch, and consent gates. Migrations `20261215430000`–`20261215460000` add 30-day hash/reference evidence retention (Owner decision 2026-12-27; was 180 days) with service-role purge RPC, customer-granted/revocable standing submit authorization (application/site/policy/expiry bound; high-risk rejected), dispatch-time consent/gate/approval/standing-authorization revalidation in `submission_attempt_mark_external_started`, automation job approval columns + service create RPC, and handoff API authorization grant. Worker adds a provider-neutral OpenAI-compatible HTTP AI adapter (any configured model/base URL/key/region; disabled by default; no credential logging). API adds Supabase staff/customer session resolver, durable Supabase `AutomationJobRepository`, and handoff status/complete/cancel/expire-due routes with Supabase repository/runtime wiring. Web adds real Overview data and avatar persistence, plus `/portal/handoffs/:handoffId`. Owner-delegated architecture defaults for OD-01…OD-08/U-02/U-23/U-03E/P-22 are recorded in `owner-delegated-engineering-decisions.md`. Local provider/repository/policy tests pass; real-site rollout, production orchestrator adapters/server runtime wiring, production worker API mediation, legal/DPA/retention approvals, and hosted apply remain pending.

**Existing foundations reusable:** Customer Portal auth/profile/settings/access/applications/activity/notifications; Staff workspace roles/invitations/assignments; immutable application snapshots; request/notification/audit tables; 21 hosted migrations; RLS test patterns; Step 1 vault/scan and Step 2 requirements/gap/document-request flows; Step 3 local AI/consent contracts and worker runtime.

Recommended implementation order after owner decisions:

1. Document Vault upload + validation/ClamAV + version persistence.
2. Requirements/gap analysis + document request/QR upload flow.
3. AI extraction/mapping adapter + consent capture.
4. Site integration registry + draft discovery spec + browser worker foundation (mock site first).
5. Orchestrator stage machine + operator instruction/plan UI.
6. Human handoff (login/OTP/CAPTCHA), evidence, monitoring, kill switch.
7. End-to-end autopilot submission + receipt/audit; then broaden integrations.

---

## 15. Open decisions required before implementation

- **OD-01 Auto-submit authority:** standing customer authorization vs per-application exact-snapshot approval vs policy per site/risk.
- **OD-02 Site scope and discovery:** approved target site families; whether AI-discovered new sites require human review before enablement.
- **OD-03 Credential/session handling:** assisted kiosk/session handoff, remote handoff, or encrypted credential vault; provider approval.
- **OD-04 CAPTCHA/OTP/payment/identity handoff UX:** who enters, timeout, audit, no-bypass rule.
- **OD-05 QR upload request:** token expiry, auth/step-up, notification channel, allowed upload types/quotas.
- **OD-06 AI provider/model/region/retention (U-02):** consent and data-processing rules.
- **OD-07 ToS/legal review and evidence retention (U-23):** per-site approval and retention period.
- **OD-08 High-risk site approval policy (U-30):** which sites require extra approval.
