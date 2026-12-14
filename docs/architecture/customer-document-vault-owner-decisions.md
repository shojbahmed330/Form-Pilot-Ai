# Customer Document Vault — Owner Decision Record (2026-12-14)

**Status:** Approved decision record. This document records explicit product-owner decisions communicated on 2026-12-14. It supersedes the corresponding proposals in [`customer-document-vault-decision-proposals.md`](customer-document-vault-decision-proposals.md) only for the items marked Approved below.
**Task:** Phase 3 — Task 14
**Verified baseline:** `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`
**Rule:** Approval is limited to the exact requirements recorded here. Anything not recorded remains Proposed, Unresolved, or a future enhancement.

---

## 1. Approval summary

| ID | Decision | Approval status | Approved scope | Remaining limitation |
|---|---|---|---|---|
| A-27 | Global customer identity and customer-owned vault | **Approved** | One persistent global Customer ID; customer-owned profile and global document vault; separate applications; scoped, expiring, revocable authorization | Exact schema, grants, and storage design still require D-07/D-08 approval |
| U-07 | Customer data retention and deletion | **Approved** (deletion requirement) | All account data, metadata, versions, and objects deleted within maximum 7 days; immediate access revocation; verified completion; retries; honest backup wording | Legal-hold exception and backup-erasure guarantee are **not** approved |
| U-19 | File size limits | **Partially approved** | PDF ≤ 50 MB; images ≤ 30 MB; server-side MIME/magic-byte validation; filename normalization; secure structure/dimension checks | Allowed image formats, per-customer quota, PDF page limit, image pixel limit remain unresolved |
| U-26 | Malware scanning | **Approved** | Self-hosted ClamAV, isolated worker, private quarantine, updated signatures, bounded resources, retries, fail closed, no availability before clean scan | Managed scanner and operational vendor details are future decisions |
| U-28 | Customer registration and upload | **Approved** | Self-registration; shop-assisted registration with verification/consent; customer upload; staff upload on behalf with consent; customer ownership; actor recording; audit; no blanket vault access; per-application authorization | Consent evidence standard (U-05/U-31) and staff-authorization design (D-07) remain unresolved |
| U-29 | Audit integrity | **Approved** | Append-only audit; SHA-256 hash chain; preceding-event reference; regular integrity verification; checkpoints/anchors across a separate security boundary; no update/delete via ordinary permissions; WORM later | Independent anchoring infrastructure and WORM are future implementation; not tamper-proof by hash chain alone |

---

## 2. A-27 — Global customer identity and customer-owned vault

**Approved requirement.** A customer has one persistent global identity across participating shops. The customer owns their profile and their global document vault. Shops/tenants are authorized service providers, not owners. Applications remain separate records, and each application requires separate customer authorization.

**Explicit rules.**

- One persistent Customer ID, independent of any shop.
- Customer-owned Personal Profile.
- Customer-owned Global Document Vault.
- Separate application records for separate applications.
- Separate shop/tenant/application contexts.
- Explicit customer authorization for staff access.
- Access limited to a specific application, purpose, selected information/documents, and approved time period.
- Access expires automatically; the customer can revoke it.
- New applications require new authorization.
- A Customer ID alone never authorizes access.
- External destinations never receive direct vault access.

**Technical implications.**

- Document ownership must be `customer_id`-based, not tenant-based. Tenant/shop/application association becomes a context, not ownership.
- Staff authorization needs a per-application, time-limited, revocable grant in addition to any shop-level purpose grant.
- Deletion is customer-centric; organization deletion must not delete customer-owned vault data.
- Existing `customer_document_objects` is already customer-global and remains compatible.
- The logical tenant-owned `documents` model in the ERD/data dictionary must be reconciled before implementation.

**Dependencies.** D-07 staff authorization; D-08 storage; per-application authorization schema; organization/shop tables; legal basis for document storage (U-33).

---

## 3. U-07 — Customer data retention and deletion

**Approved requirements.**

1. Deletion processing begins when the customer requests account deletion.
2. All account-associated personal data, profile information, document metadata, document versions, and stored document objects are deleted within a maximum of 7 days (168 hours).
3. Earlier deletion is required when possible; seven days is a maximum deadline, not a waiting period.
4. Access is revoked immediately when deletion is initiated.
5. Failed deletion operations are retried and monitored.
6. Deletion is not marked complete until required active database and storage deletion is verified.
7. Backup lifecycle and provider-controlled backup expiry are documented honestly; deleting active records must not be described as immediate backup deletion.
8. Backup limitations are documented for technical and legal review.

**Explicit non-approval.** No legal-hold exception may silently override the seven-day deletion requirement. If a legal conflict is identified, it must be documented separately for owner/legal review. The logical `legal_holds` design is not approved as an override.

**Verified existing implementation.**

- `customer_deletion_requests` enforces `deadline_at <= requested_at + interval '7 days'` and records breaches.
- Pending deletion immediately blocks customer document-index and profile access through RLS.
- Deletion jobs/steps/storage targets, tombstones, audit rows, retries, leases, and a finalization guard exist in local migrations.
- `docs/phase-0/backup-deletion-architecture.md` and `customer-account-deletion.md` already avoid claiming guaranteed backup erasure.

**Remaining impact.** When vault metadata/versions are implemented, they must be added to deletion steps and storage targets; the existing deletion index covers objects but not complete metadata. Backup erasure remains provider-controlled and unverified.

---

## 4. U-19 — File size limits (partial approval)

**Approved limits.**

| File category | Maximum size |
|---|---|
| PDF | 50 MB |
| Images | 30 MB |

**Approved validation requirements.**

- Validate actual MIME type and magic bytes.
- Do not trust browser MIME types or filename extensions.
- Enforce limits server-side.
- Normalize filenames.
- Validate image dimensions and PDF structure/page limits through a secure processing pipeline.
- Keep dangerous or unsupported formats blocked until separately approved.

**Not approved by this decision.**

- Exact allowed image-format list (JPEG/PNG/WebP/other).
- Maximum documents per customer.
- PDF page limit.
- Image pixel/dimension limit.
- Any other quota.
- Whether non-PDF document formats are allowed.

`packages/shared/src/document-vault.ts` currently lists `passport`, `id_card`, `proof_of_address`, `other` as categories; that is a metadata taxonomy, not an approved MIME allowlist. No file-format approval should be inferred from it.

---

## 5. U-26 — Malware scanning

**Approved MVP architecture.**

- Self-hosted ClamAV.
- Isolated scanning worker.
- Private quarantine storage.
- Updated malware signatures.
- Bounded CPU, memory, and processing time.
- Retry and monitoring for failures.
- No download or application processing before a successful clean scan.
- Failure, timeout, or unavailability fails closed (quarantine/blocked, never available).
- Managed commercial scanning may be evaluated later under separate approval.

**Cost principle.** ClamAV is free/open-source; worker compute, storage, bandwidth, signature operations, and monitoring are not free. The MVP must keep infrastructure minimal but must not trade away fail-closed behavior.

**Dependencies.** Private bucket and quarantine design (D-08), worker isolation, scan result persistence, audit events, retry/dead-letter handling.

---

## 6. U-28 — Customer registration, assisted registration, and upload

**Approved requirements.**

1. Customers may register independently and create their own Customer ID.
2. Authorized shop staff may initiate registration for customers needing assistance.
3. Customers may upload documents to their own vault.
4. Shop staff may upload on a customer's behalf only with the customer's consent.
5. Documents remain owned by the customer regardless of uploader.
6. Record who created the account and who uploaded each document.
7. Audit records include actor identity, relevant shop/tenant, customer, timestamp, and action.
8. Shop-assisted registration requires customer verification and consent before activation.
9. Staff cannot unilaterally assert that a customer verified or consented.
10. Assisted registration/upload never grants blanket access to the customer's vault.
11. Each application still requires separate customer authorization.

**Verified existing implementation.**

- Self-registration through the Auth trigger creates a global `customer_identities` row and profile version; compatible with requirement 1.
- `customer_identities`, `shop_customer_links`, and `shop_access_grants` provide the global identity and scoped grant foundation.
- No shop-assisted registration flow, consent capture for assisted onboarding, uploader provenance on documents, or vault upload API exists.

**Remaining dependencies.** Consent evidence standard (U-05), consent validity (U-31), staff authorization (D-07), storage design (D-08), scan pipeline (U-26), and review/verification vocabulary (D-09).

**Important boundary.** Upload does not equal verification or approval. U-26 requires a clean scan before availability. Business verification/review remains a separate state; customer-uploaded documents must not be presented as verified merely because they exist.

---

## 7. U-29 — Audit integrity

**Approved MVP architecture.**

- Append-only audit log.
- SHA-256 hash chain.
- Each event references the preceding event hash.
- Regular integrity verification.
- Hash-chain checkpoints/anchors stored across a separate security boundary.
- Ordinary staff or database application permissions cannot update or delete audit events.
- Future enhancement: external immutable/WORM storage or independent audit backup.

**Minimum event coverage.**

- Customer registration and verification.
- Profile updates.
- Document upload.
- Document view and download.
- Document replacement and version creation.
- Document deletion.
- Application creation and updates.
- Customer access approval and revocation.
- Staff access attempts, including denied attempts.
- Administrative actions.
- Account deletion and deletion failures.

**Data-minimization rule.** Audit events must never contain passwords, OTPs, access tokens, raw document contents, or unnecessary sensitive personal data.

**Honesty requirement.** A hash chain alone is not absolute tamper-proofing. Independent anchoring, verification key/process separation, and operational monitoring are required. WORM remains future work.

**Implication.** Existing logical `audit_events` requires `tenant_id NOT NULL`; customer-only events (registration, own-profile updates, own-vault view) may have no tenant. The canonical audit model needs nullable tenant plus explicit customer/context fields, or a separate customer audit stream with the same chain guarantees.

---

## 8. Decisions that remain unapproved

| ID | Decision | Status | Why still open |
|---|---|---|---|
| D-07 | Staff authorization | **Proposed — not approved** | Role/assignment/application-grant model needs approval; organization/member/assignment tables are not implemented |
| D-08 | Storage architecture | **Proposed — not approved** | Bucket, path convention, API-mediated signing, and quarantine implementation need approval |
| U-19 details | Formats, quotas, page/pixel limits | **Unresolved** | Only PDF 50 MB and image 30 MB are approved |
| D-09 | Category/type/status vocabulary | **Proposed** | Owner confirmed the product model, not the final enum taxonomy |
| D-10 | Versioning/checksum/concurrency | **Engineering prerequisite** | Required for safe implementation; does not need a product decision but must be reviewed |
| D-11 | Storage/database consistency | **Engineering prerequisite** | Reconciliation/outbox are implementation requirements, not product policy |
| D-12 | AI/OCR boundary | **Unresolved / future** | Requires U-02 and consent approval; excluded from vault MVP |
| Legal-hold override | Legal hold versus 7-day deletion | **Unresolved — legal review required** | Owner did not approve an override; any conflict must be escalated |

---

## 9. Approval boundary statement

- These approvals authorize architecture reconciliation and planning, not implementation.
- No migration, bucket, scanner, upload/download API, or RLS change is authorized by this record.
- D-07 and D-08 must be approved before the staff-authorization and storage implementation gates.
- If a future conflict between an approved requirement and another approved requirement is discovered, stop and escalate; do not silently weaken either decision.
