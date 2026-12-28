# FormPilot AI — Document Requirements Discovery, Gap Analysis & QR Upload

**Status:** Core flow implemented and verified end-to-end on 2026-12-28 (missing-passport request → hashed 30-minute unlimited upload token → API-mediated upload → ClamAV clean scan → automatic resume → AI extraction/mapping → snapshot → browser upload + submission). See [`document-required-autopilot-e2e.md`](document-required-autopilot-e2e.md).

**Related:** [`ai-application-autopilot.md`](ai-application-autopilot.md), [`site-automation-and-human-handoff.md`](site-automation-and-human-handoff.md)

---

## 1. Purpose

When the Operator instructs FormPilot to apply for a customer, the AI must determine exactly what the target website requires, compare it with the customer’s vault, and collect missing documents from the customer via a secure QR/link flow—without inventing requirements or exposing private data.

---

## 2. Requirements discovery

The AI discovery/requirements engine explores the target site (and official instruction pages) in the background and produces a versioned **RequirementSet**.

### Requirement item types

- `field` — textual/select/date/file/checkbox field required by the form, with format hints.
- `document` — required upload (type/category, accepted formats/sizes, mandatory/conditional, sample instructions).
- `constraint` — deadline, fee, eligibility, language, payment method, login requirement.
- `blocker` — CAPTCHA/OTP/MFA/payment/identity/account requirement detected.

### Provenance (mandatory)

Every requirement item records:

- source URL/path on the site
- extracted text/locator/hash
- confidence score
- discovery timestamp
- requirement set version
- whether the item is explicit on the site vs inferred (inferred items need confirmation/validation)

AI must not fabricate a requirement. Ambiguous/conflicting requirements go to `needs_review` or Operator clarification.

---

## 3. Vault matching and gap analysis

For each requirement item, the gap analyzer checks the customer’s **global profile** and **customer-owned Document Vault**:

| Vault state | Gap result |
|---|---|
| Required value exists and valid | `ready` |
| Required field missing | `missing_information` |
| Required document exists, scan clean, valid, accepted | `ready` |
| Document missing | `missing_document` |
| Document expired / validity past | `expired` |
| Document scan pending | `scan_pending` |
| Document quarantined/malicious | `unavailable` |
| Document rejected / changes requested | `needs_replacement` |
| Multiple candidate documents / ambiguous | `needs_confirmation` |

Vault ownership stays customer-centric (A-27). Staff assignment or a Customer ID never grants blanket vault access.

---

## 4. Missing-document request

When gaps contain customer-actionable items, the orchestrator creates a **document_request**:

- bound to tenant/customer/application/job/requirement_set version
- lists exactly which documents/information are missing and why
- shows format/size/deadline instructions
- status: `open → notified → uploading → validating → scan_pending → ready → partially_ready → expired/cancelled`
- notification goes through portal notification and configured channel (email/SMS/WhatsApp provider decision U-27/U-13)

While waiting, the automation job stays in `awaiting_documents` and resumes automatically when requested items become ready.

---

## 5. QR code / secure upload link

### Security rules

- QR contains **only** a short-lived opaque upload token URL (e.g. `/portal/document-requests/<token>`); it must not contain PII, document names, customer ID, application details, or storage paths in plaintext.
- The token is random, expiry-bound (active up to 30 minutes), unlimited-use while active (Owner decision 2026-12-27), rate-limited, and stored only as a hash server-side.
- Token binds customer + document_request/application + allowed items; it cannot be reused for another customer/application.
- Opening the link requires customer authentication (login/step-up); the token alone never grants vault access.
- Show only safe request details after authentication.
- Uploaded files are untrusted input: validate type/magic bytes/size/structure, malware-scan with ClamAV (approved U-26), quarantine failures, and store only after clean validation.
- Every token issue/use, upload, validation, scan, rejection, and completion is audited.
- No direct public Storage URLs; downloads/reads use short-lived authorized access.

### Customer experience

1. Customer scans QR or opens link.
2. Authenticates to portal.
3. Sees “XYZ University CSE application needs these documents” with checklist, formats, size limits, deadline.
4. Uploads one or more documents (mobile-friendly, progress, retry-safe, duplicate prevention).
5. Sees validation/scan/review status honestly.
6. When ready, orchestrator resumes AI filling and processing.
7. Customer is notified of next status/needs.

If the customer is physically at the shop, the Operator can show the QR on screen/print; the customer completes upload on their phone. Operator never sees the customer’s credentials.

---

## 6. Document lifecycle and statuses

Keep separate concepts (D-09):

- **Ingestion:** uploading / uploaded / validating / scan_pending / available / quarantined
- **Review/verification:** not reviewed / under review / approved / changes requested / rejected / verified
- **Expiry:** valid_until derived; expired
- **Retention:** active / archived / deletion requested / deleted / purged
- **Supersession:** before application submission, Customer replacement replaces the document and keeps only the final copy (Owner decision 2026-12-27); after snapshot/submission the submitted version is immutable until evidence retention ends

Upload completion does not equal verification/approval; scan clean only means safe to process.

---

## 7. APIs/entities (proposed, not implemented)

- `requirement_sets` (id, job/application, integration revision, status, version, created_at)
- `requirement_items` (id, requirement_set_id, kind, key, label, format, mandatory, condition, source_url, confidence, metadata)
- `gap_reports` (id, job, requirement_set_id, customer_id, summary, created_at)
- `document_requests` (id, tenant/org, customer_id, application_id, job_id, status, expires_at, created_at)
- `document_request_items` (request_id, requirement_item_id, status, resolved_document_version_id)
- `document_upload_tokens` (id, token_hash, request_id, customer_id, expires_at, max_uses, used_count)
- `document_upload_events` / audit events

All privileged writes are server/RPC-only; customer reads restricted by RLS to own requests; staff access restricted to authorized org/assignment/grant.

---

## 8. Edge cases

- Customer does not upload before deadline → notify/remind/expire request; job `needs_review`/paused; no submission.
- Upload wrong type/too large/corrupt → reject with clear safe message; allow replacement.
- Scan quarantines file → never available; customer sees safe unavailable reason and support path; no internal scanner details leaked.
- Requirement changes after upload (site updates) → new RequirementSet version; recompute gaps; request additional items.
- Customer deletes account → pending deletion blocks access; requests cancelled; existing deletion lifecycle (U-07) applies.
- Duplicate scan/upload submissions → idempotency keys prevent duplicates.

---

## 9. Implementation gate

Before coding this slice:

- Document Vault schema/storage/ClamAV pipeline must be implemented per approved decisions (A-27, U-07, U-19, U-26, U-28, U-29 and engineering baselines D-08–D-11/U-19R).
- QR token expiry/notification channel choices require owner decision.
- No production document scan/upload may use real customer data for testing; use synthetic fixtures/local stack.
