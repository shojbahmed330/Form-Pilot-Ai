# Final Decision Closure — D-07 to D-12 & U-19R

**Status:** Engineering defaults recorded for implementation. Owner-approved decisions remain unchanged except the 2026-12-15 owner direction A-28 (AI Application Autopilot) recorded in `unresolved-decisions.md` and `ai-application-autopilot.md`; items marked "owner policy" are not represented as approved.
**Date:** 2026-12-15
**Authoritative prior approvals:** [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md)
**Unresolved register:** [`../phase-0/unresolved-decisions.md`](../phase-0/unresolved-decisions.md)

---

## 1. Closed engineering baselines (not policy approvals)

| ID | Engineering baseline | Implementation state |
|---|---|---|
| D-07 Staff authorization | Server-side RBAC + org membership + customer assignment + application-specific customer grant + purpose/document scope + expiry/revocation + audit. Roles: Owner, Admin, Operator, Reviewer. UI visibility never authorizes; staff role never grants global vault access. | Organization/shop/member/assignment/invitation schema + helpers/RLS hosted-applied and tested (local + hosted rollback); read-only StaffApp implemented. Staff management/onboarding API and full Operator/Reviewer workflows remain pending. |
| D-08 Storage architecture | Private Supabase Storage; separate quarantine and clean areas; server-mediated authorization; server-generated opaque paths; short-lived signed upload/download; no public document bucket; no path exposure; audit access; deletion synchronized with metadata/objects. | Existing `customer-avatars` private bucket only. Vault bucket not provisioned; no direct client paths. |
| D-09 Taxonomy | Seven independent concepts: category, document type, processing status, scan status, review status, verification status, retention status. `valid_until` derives expiry; `current_version_id` derives supersession. | Shared contract currently uses overloaded vault status; staff/vault UI not built. Defaults documented for future migration. |
| D-10 Versioning | Immutable versions; SHA-256; version history; replacement creates new version; duplicate hash flagged not silently deduped; unique `(document_id, version_no)`; advisory lock/idempotency key; explicit active version pointer. | No vault version table yet; no overwrite behavior in existing read-only documents UI. |
| D-11 Consistency | Metadata and storage changes use durable outbox/jobs; idempotent storage operations; retries; orphan detection/reconciliation; deletion/replacement never reported complete until verified. | Deletion lifecycle already has verified steps/targets/tombstones; vault integration deferred. |
| D-12 AI/OCR | Separate `ai_extraction`/`ai_form_filling` consents from document storage; minimum data; provider-neutral adapter; AI output schema-validated with source/confidence; site/document prompt injection treated as untrusted. Autopilot direction A-28 extends AI to site discovery, requirement extraction, mapping/autofill, and submission orchestration under consent/authorization policy (provider U-02/OD-06). | No AI/OCR/autopilot backend implemented; architecture docs added 2026-12-15. |
| U-19R file policy defaults | Approved sizes remain PDF ≤ 50 MB, images ≤ 30 MB. Engineering defaults (configurable, not owner-approved quotas): PDF + JPEG + PNG only; reject SVG/HTML/archives/executables; PDF ≤ 50 pages; image ≤ 25 MP; ≤ 100 documents/customer; ≤ 500 MB/customer; magic-byte + MIME + extension + parser checks; isolated worker. | Upload UI not implemented; existing preview states uploads are disconnected. Quotas are not claimed as owner-approved. |

## 2. Owner-policy items still requiring later approval (not blocking current UI)

- Legal basis/DPA/jurisdiction for document processing (U-33/U-08).
- Legal-hold exception versus the approved seven-day deletion requirement.
- Whether quotas/page/pixel limits should be changed for commercial policy.
- Backup-erasure guarantees (provider-controlled).
- AI provider/region/retention (U-02/OD-06) before AI integration.
- Site discovery/execution scope and ToS/risk policy (U-01/OD-02/OD-07) before browser automation.
- Auto-submit authority (OD-01), credential/session handling (OD-03), CAPTCHA/OTP/payment/identity handoff UX (OD-04), QR token policy (OD-05), high-risk approval policy (OD-08).

## 3. Execution rule

Existing UI work continues with honest "not connected" states where backend/schema is absent. The AI Application Autopilot architecture (`ai-application-autopilot.md`, `document-requirements-and-qr-upload.md`, `site-automation-and-human-handoff.md`) is the authoritative target for future automation work; implementation remains blocked on OD-01…OD-08 and prerequisite vault/browser/AI decisions. Engineering defaults do not invent owner approval and do not weaken RLS, tenant isolation, audit, no-bypass, or no-secret-logging controls.
