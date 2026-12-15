# Product Scope Correction — AI Application Autopilot

**Date:** 2026-12-14; owner direction update 2026-12-15

**Status:** Corrective product definition updated for the owner-approved AI Application Autopilot direction. This supersedes conflicting manual Operator field-entry, mandatory staff review, and manual-assistance-only language in earlier Phase 0 documents.

---

## 1. What FormPilot AI is

FormPilot AI is an **AI Application Autopilot** for agencies and service providers: a B2B2C platform that processes applications on **existing third-party websites** end-to-end after an Operator gives a natural-language instruction.

Core automation:

- Operator writes/says whom to apply for, where (institution/portal), and for which program/post.
- AI discovers the target website/program and extracts requirements (fields, formats, documents, deadlines, blockers).
- AI compares requirements against the customer’s global profile and customer-owned Document Vault.
- Missing documents/data trigger a secure QR/secure upload request; customer uploads into the vault; automation resumes.
- AI extracts/maps vault data to the exact external form fields and submits automatically according to the configured consent/authorization policy.
- Receipts, evidence, status, notifications, and immutable audit records are stored.

The product does **not** create target forms or act as a form builder. The Vault and portal support the automation; they are not manual bottlenecks.

## 2. Correct workflow

1. Agency Owner/Admin creates an organization and manages staff roles.
2. Each customer has a permanent global Customer ID and customer-owned profile/vault.
3. Operator sends one instruction (e.g. “Apply for Karim to CSE at XYZ University”).
4. AI creates a structured plan and discovers the site/form requirements in the background.
5. AI performs gap analysis against vault/profile data.
6. Missing items create QR/secure upload requests; customer uploads; documents validate/scan/store and the job resumes.
7. AI extracts and maps data to the external form; preserves source/confidence; never invents facts.
8. Immutable snapshot captures exact submission data; consent/authorization policy is checked; optional approval gate may run if configured for that site/risk tier.
9. Isolated browser worker fills/uploads/submits automatically to the approved integration.
10. Results/evidence/receipts are recorded; customer/operator notified; audit trail maintained.

## 3. Module roles

| Module | Role | Status |
|---|---|---|
| AI Application Autopilot Orchestrator | Instruction intake, plan, stage machine, queue, retries, resume, handoffs | Designed; not implemented |
| Site Discovery & Integration Registry | Discover target portal/program; versioned field maps/requirements; ToS/risk status; kill switch | Designed; not implemented |
| Requirements & Gap Engine | Extract required fields/documents/constraints; compare with vault; generate gap report | Designed; not implemented |
| Document Request + QR Service | Secure short-lived QR/upload link, customer upload, scan/version, resume job | Designed; not implemented |
| Customer Document Vault | Customer-owned reusable document storage with validation/ClamAV/immutable versions | Partially specified; upload/scan/version pipeline not implemented |
| AI Extraction & Field Mapping | Consent-gated document extraction, field mapping, normalization, provenance/confidence | Designed; provider/runtime not implemented |
| Snapshot/Authorization Service | Immutable snapshot hash, consent/authorization policy, optional approval gate | Snapshot + customer approval foundations exist; auto-submit policy not implemented |
| Browser Worker | Isolated form fill/upload/submit, evidence, kill switch, human-handoff pause | Runtime model designed; worker/automation not implemented |
| Credential/Session Broker & Human Handoff | Assisted login/session handoff, optional encrypted credential vault, OAuth/API, CAPTCHA/OTP/payment/identity handoff | Designed; not implemented |
| Agency workspace/staff roles | Tenant boundary, staff management, assignments, audit/security settings | Partial implementation in Task 20 |
| Customer Portal | Auth/profile/settings/access/applications/activity/notifications/dashboard | Partial implementation in Task 20 |
| Audit and evidence | Append-only audit, job/submission evidence, notifications | Audit/notification foundations implemented; submission evidence not implemented |
| Account deletion lifecycle | Immediate access block; active data/objects deleted within max 7 days; honest backup wording | Implemented/local-tested; provider backup erasure not guaranteed |

## 4. Explicit non-goals

- An AI form builder, drag-and-drop form designer, or form-template marketplace.
- Replacing third-party application websites.
- CAPTCHA/OTP/payment/identity/access-control bypass, solving-farm abuse, rate-limit circumvention, or bot-detection evasion.
- Treating a Customer ID or tenant membership as blanket vault access.
- Using stolen/shared/scraped credentials or storing secrets in logs/browser code.
- Treating AI output as truth without validation/source/confidence.
- Silent submission of changed data outside the authorized snapshot/policy.

## 5. Documentation corrections

Updated by this owner direction (2026-12-15):

- `product-requirements.md` — AI Application Autopilot workflow and requirements.
- `browser-automation-policy.md` — site discovery/registry, login/session/handoff, browser worker, evidence.
- `human-approval-workflow.md` — full autopilot consent/authorization model plus optional approval gates.
- `consent-and-privacy.md` — autopilot/AI/upload/submission/credential handoff purposes.
- `unresolved-decisions.md` — new owner-direction decisions OD-01…OD-08.
- New architecture docs: `ai-application-autopilot.md`, `document-requirements-and-qr-upload.md`, `site-automation-and-human-handoff.md`.
- Historical execution reports in `answer.md` remain point-in-time unless explicitly appended with an update.

## 6. Implementation status vocabulary

- **Implemented and verified:** code/schema exists and executed locally with evidence.
- **Partially implemented:** some code/schema exists; end-to-end feature incomplete.
- **Designed but not implemented:** specification exists; no working implementation.
- **Not implemented:** no code/schema.
- **Blocked / awaiting decision/external verification:** depends on owner policy, legal review, provider behavior, or credentials.

No local synthetic test is presented as production verification, and no autopilot/browser/AI automation module is claimed as implemented.
