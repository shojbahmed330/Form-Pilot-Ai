# FormPilot AI — MVP Scope

**Status:** Updated for owner-approved AI Application Autopilot direction (A-28, 2026-12-15).
**Implementation state:** Partial foundation only. Customer portal/staff basics, schema/RLS, snapshots/approvals/notifications/audit foundations exist; AI Application Autopilot modules (site discovery, requirements/gap analysis, QR document requests, AI extraction/mapping, browser worker, credential/handoff, auto-submit/evidence) are **not implemented**.

---

## 1. MVP goal

An agency/service provider uses FormPilot AI to process customer applications end-to-end on **existing third-party websites**:

- Operator gives one natural-language instruction (who, where, which program/post).
- AI discovers the target website and its requirements in the background.
- AI compares requirements with the customer-owned profile and Document Vault.
- Missing documents/data trigger secure QR/upload requests; customer uploads; automation resumes.
- AI extracts/maps data, fills every external field in the required format, and submits automatically under the configured consent/authorization policy.
- Receipts, evidence, status, notifications, and immutable audit records are retained.

The product does not create target forms or act as a form builder.

## 2. MVP modules

### Module A — AI Application Autopilot (primary)
- Operator instruction intake + clarification/plan preview.
- Site discovery agent + versioned integration registry (URLs, field maps, requirements, ToS/risk, selectors, success signal, kill switch).
- Requirements discovery (fields, formats, documents, deadlines, fees, blockers).
- Vault/profile gap analysis.
- Secure QR document-request/upload flow + validation/ClamAV scan/resume.
- AI extraction/field mapping with source/confidence; no invented personal facts.
- Snapshot generation + consent/authorization policy; optional approval gate by site/risk.
- Isolated browser worker: fill, upload, submit, receipt/evidence capture, human handoff.
- Job orchestration/state machine/queue, retries, cancellation, kill switches, observability.

### Module B — Customer Portal (supporting)
- Registration/login/password recovery/profile versioning.
- Consent/authorization grant/revoke and access history.
- Document Vault upload/download/status, missing-document QR/upload requests.
- Application status/timeline, notifications, activity, optional approval gate.
- Account settings and deletion request lifecycle.

### Module C — Customer Document Vault (supporting, customer-owned)
- Private storage; immutable versions; validation/magic bytes; ClamAV quarantine/scan; honest statuses; no public URLs/paths; deletion lifecycle integration.

### Module D — Agency workspace (supporting)
- Organization/staff roles/invitations/assignments.
- Site integration enablement, security/retention settings, audit/evidence, kill switches, handoff operations.

## 3. Explicit non-goals

- AI form builder / drag-and-drop form designer / form-template marketplace.
- Replacing external application websites.
- CAPTCHA/OTP/MFA/payment/identity-verification/rate-limit/access-control bypass, solving-farm abuse, or bot-detection evasion.
- Unreviewed/prohibited site execution; unrestricted arbitrary URL actions outside approved integration/snapshot policy.
- Treating a Customer ID or tenant membership as blanket vault access.
- Storing/printing secrets, raw credentials, OTPs, or unnecessary PII in logs/screenshots.
- Production billing, marketplace, unlimited integrations, multiple AI providers, enterprise analytics, native apps (deferred).

## 4. Safety and legal gates

- External site execution requires integration registry policy/ToS/risk approval and tenant enablement (OD-02/OD-07/OD-08).
- CAPTCHA/OTP/MFA/payment/identity/login/terms blockers pause for human handoff or manual-assisted fallback—never bypass.
- Customer consent/authorization is granular, revocable, policy-versioned, and never staff-forged.
- AI provider/model/region/retention requires U-02/OD-06 decision.
- Vault storage/upload/scan requires approved U-26/U-28/U-29 and D-08–D-11/U-19R engineering implementation + legal review (U-08/U-33).
- No real customer documents/accounts in tests; synthetic fixtures/local stack only.

## 5. Target workflow

1. Operator instruction.
2. AI plan + target site discovery.
3. Requirements extraction.
4. Vault gap analysis.
5. Missing-document QR/upload request → customer uploads → validation/scan/vault.
6. AI extraction/mapping/autofill + validation.
7. Snapshot + consent/authorization policy (+ optional approval gate).
8. Isolated browser worker submits (or pauses for human handoff).
9. Receipt/evidence/notification/audit.

## 6. Related architecture

- [`../architecture/ai-application-autopilot.md`](../architecture/ai-application-autopilot.md)
- [`../architecture/document-requirements-and-qr-upload.md`](../architecture/document-requirements-and-qr-upload.md)
- [`../architecture/site-automation-and-human-handoff.md`](../architecture/site-automation-and-human-handoff.md)
- [`human-approval-workflow.md`](human-approval-workflow.md)
- [`browser-automation-policy.md`](browser-automation-policy.md)
