# Customer Document Vault — Product Requirements (Proposed)

**Status:** Proposed product requirements. Not approved for implementation.
**Date:** 2026-12-14
**Baseline:** `892e8f0eabe94c61a77553004447e6bda418a248`
**Related:** [`customer-document-vault-decision-proposals.md`](customer-document-vault-decision-proposals.md), [`customer-document-vault-security-model.md`](customer-document-vault-security-model.md), [`customer-document-vault-metadata.md`](customer-document-vault-metadata.md)

> This document describes the customer-first B2B2C product behavior once decisions and gates are approved. It does not implement the vault. Current `/portal/documents` remains read-only metadata.

---

## 1. Product boundary

FormPilot AI is a B2B2C application-processing platform. The Customer Document Vault is a **supporting customer-owned workspace** for documents used in applications prepared by authorized businesses.

It is not:

- a shop-owned file manager,
- a public file host,
- an automatic document-verification system,
- an AI form builder,
- an external submission mechanism.

The customer owns their vault documents. A business may access a document only through an authorized tenant/shop context, assignment, purpose-specific grant, and applicable consent.

---

## 2. Customer features

### Include in the approved MVP (after gates)

- View own document metadata and safe status.
- See which documents are pending scan, available, under review, approved, rejected, changes requested, expired, or unavailable.
- See which application uses a document, where the customer is authorized to see it.
- Upload own documents (approved 2026-12-14).
- Replace expired or rejected documents by uploading a new version; old versions remain immutable per retention.
- See safe reviewer feedback and requests for replacement.
- Request document/account deletion where policy permits.
- Manage consent and access grants where required.
- Never see another customer’s documents, staff-only notes, internal scan details, or private Storage paths.

### Customer status language

| Customer-visible state | Meaning |
|---|---|
| Uploading | Upload authorization issued/received; not validated |
| Scan pending | Security validation in progress |
| Available | Scan clean and metadata valid |
| Under review | Authorized staff review in progress |
| Approved | Business review accepted (not an automatic submission) |
| Changes requested | Replacement/correction needed |
| Rejected | Not accepted for the relevant use |
| Expired | Past validity date; replacement may be requested |
| Unavailable | Quarantined/deleted/access-restricted; safe explanation only |

Scan status is security, not business approval. “Available” does not mean “verified” or “approved.”

### Customer self-upload rules (approved 2026-12-14)

- Only authenticated own-customer context.
- No customer/tenant/shop/application ID supplied by browser.
- Uploads start unverified, not reviewed, and not reusable in applications.
- Clean scan + authorized staff review required before use.
- Rate limits, quotas, size/type limits, and abuse monitoring apply.
- Customer cannot upload on behalf of another customer.

### Customer exclusions

- Public or shareable public URLs.
- Unrestricted downloads or bulk export.
- Direct Storage access/paths.
- Staff notes or internal reviewer identities.
- Automatic approval/verification.
- AI/OCR extraction in the vault MVP.
- CAPTCHA/OTP/payment/identity-check bypass.
- External-site submission from a document upload.

---

## 3. Staff features

### Include only within authorization

- View documents for assigned customers in the active tenant/shop.
- Upload on behalf of a customer where role and purpose grant permit.
- Review scan status, metadata, and safe document details.
- Request replacement/correction.
- Record review/verification outcomes; internal notes remain staff-only.
- Link documents to authorized application contexts.
- Audit every access, download, review, upload, and denial.
- Never bypass customer consent, authorization, legal hold, or retention.
- Never access another organization’s/customer’s documents.

### Role boundary

| Role | Document behavior |
|---|---|
| Owner/Admin | Tenant-wide staff administration, within policy; no cross-tenant access |
| Operator | Assigned customers; upload/read/write per purpose grant |
| Reviewer | Assigned customers; read/review only |
| Customer | Own vault only |
| Worker | Job-scoped access only; no broad credentials |
| System | Service-role deletion/scanning with audit; never browser-exposed |

A Customer ID alone never grants staff access. Tenant membership alone never grants all customer documents.

---

## 4. Document categories, types, and statuses

The UI must not overload one status or use category as authorization.

- **Category:** broad organization (identity, education, employment, address, other).
- **Document type:** specific type (passport, ID card, proof of address, etc.).
- **Processing status:** pending upload/uploaded/validating/scanning/available/quarantined.
- **Scan status:** pending/clean/suspicious/malicious/error.
- **Review status:** not reviewed/under review/approved/rejected/changes requested.
- **Verification status:** unverified/verified/rejected.
- **Retention status:** active/archived/deletion requested/deleted/purged.
- **Expiry:** derived from a validity date; distinct from review status.
- **Supersession:** old versions remain immutable; the current version pointer changes.

---

## 5. Upload and download UX

### Upload (if approved)

- Explain accepted size limits (PDF ≤ 50 MB, images ≤ 30 MB); exact image formats remain pending U-19R.
- Show upload progress and scan/review states.
- Never claim “verified” or “approved” after scan.
- Provide a safe failure/quarantine message and support path.
- Prevent duplicate submits; show idempotent retry behavior.

### Download

- Require explicit user action.
- Use a short-lived authorized URL, not a public link.
- Do not display the URL or storage path in the UI.
- Show access-denied/expired-link messages safely.
- Audit issuance and denial.

### Empty/loading/error

- Current Task 10 read-only empty/loading/error states remain the baseline until implementation.
- No fabricated records, names, statuses, or dates.
- Legitimate “metadata unavailable” states must be explicit.

---

## 6. Consent, privacy, and data minimization

- Document storage/processing requires the applicable consent/permission; U-33 legal basis remains unresolved.
- AI/OCR requires separate consent and U-02 provider approval.
- Staff access must not rely on consent alone; assignment/grant/context required.
- Collect only fields needed for the vault; do not expose internal notes or scan details.
- Customer deletion must be honored through the existing lifecycle; legal hold exceptions must be disclosed where required.
- Backup behavior must be described honestly: the seven-day active-deletion requirement is approved; physical backup erasure is provider-controlled and not guaranteed. Legal-hold exceptions remain unresolved and must not override deletion silently.

---

## 7. MVP scope and exclusions

### Included only after gates

- Read/download of own available documents.
- Customer self-upload (approved 2026-12-14).
- Scan/review status and replacement requests.
- Metadata, immutable versions, and safe audit.
- Authorized staff review/upload within tenant/assignment/grant.
- Customer deletion integration.

### Explicitly excluded from MVP

- Public document URLs or public buckets.
- Unrestricted staff access.
- Automatic AI verification or approval.
- Automatic external submission from document upload.
- Unapproved cross-organization sharing.
- Unrestricted bulk downloads/exports.
- CAPTCHA/OTP/payment/identity-check bypass.
- OCR/AI extraction without separate approval.

---

## 8. Acceptance criteria for future implementation

1. Ownership model approved and documented.
2. U-07 deletion, U-19 size limits, U-26, U-28, U-29 recorded (2026-12-14); remaining U-19 details and D-07/D-08 recorded as open.
3. Tenant/member/assignment/grant/legal-hold/audit prerequisites implemented.
4. Additive metadata migration approved; deletion index compatibility verified.
5. Private storage and API-mediated signed URL authorization tested.
6. Scan-before-available and quarantine behavior tested.
7. RLS cross-customer/cross-tenant/cross-shop tests pass.
8. Customer and staff UX verified at 390/1440 with no console errors.
9. No public paths, secrets, or unapproved AI/OCR behavior.
10. Hosted configuration and production verification separately approved.

Until then, `/portal/documents` remains read-only metadata and no Document Vault implementation may begin.
