# Customer Document Vault — Decision Proposals

**Status:** Decision-preparation document. The original Task 13 recommendations are retained for history; approved items are superseded by [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md).
**Date:** 2026-12-14
**Task:** Phase 3 — Task 13
**Baseline:** `892e8f0eabe94c61a77553004447e6bda418a248`

> Every recommendation below is input for the responsible human owner. **As of 2026-12-14**, U-07 (deletion requirement), U-19 (size limits only), U-26, U-28, U-29, and customer-owned vault ownership are approved; D-07/D-08 and remaining U-19 details are not. The original Task 13 text is retained for history; see section 0 and the owner decision record.

**Related:** [`customer-document-vault-readiness.md`](customer-document-vault-readiness.md), [`customer-document-vault-security-model.md`](customer-document-vault-security-model.md), [`customer-document-vault-product-requirements.md`](customer-document-vault-product-requirements.md), [`customer-document-vault-metadata.md`](customer-document-vault-metadata.md), [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md)

> **Owner decision record (2026-12-14):** U-07 (deletion requirement), U-26, U-28, U-29, and global customer-owned vault ownership were approved. U-19 is approved only for PDF ≤ 50 MB and images ≤ 30 MB plus validation requirements; formats, quotas, page/pixel limits remain unresolved. D-07 and D-08 remain unapproved. See [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md). The original recommendations below are retained for history; where they differ from the owner record, the owner record governs.

---

## 0. Owner decisions as of 2026-12-14

| Item | Status | Authoritative scope |
|---|---|---|
| D-01 / A-27 | **Approved** | Customer-global identity and customer-owned vault; tenant/shop/application are contexts; per-application, expiring, revocable customer authorization |
| D-02 / U-07 | **Approved** (deletion requirement) | Maximum 7 days; earlier when possible; immediate access revocation; retries; verified completion; honest backup wording; no silent legal-hold override |
| D-03 / U-19 | **Partially approved** | PDF ≤ 50 MB; images ≤ 30 MB; MIME/magic-byte validation; filename normalization; secure structure/dimension checks |
| D-04 / U-26 | **Approved** | Self-hosted ClamAV; isolated worker; private quarantine; updated signatures; bounded resources; retries; fail closed |
| D-05 / U-28 | **Approved** | Self-registration; shop-assisted registration with verification/consent; customer/staff-consented upload; customer ownership; provenance; audit; no blanket access |
| D-06 / U-29 | **Approved** | Append-only; SHA-256 chain; separate-boundary anchors; regular verification; no ordinary update/delete; WORM later |
| D-07 | **Proposed — not approved** | Staff authorization model |
| D-08 | **Proposed — not approved** | Storage architecture |
| D-09–D-11 | **Proposed / engineering prerequisites** | Vocabulary, versioning, consistency |
| D-12 | **Unresolved / future** | AI/OCR boundary |

---

## 1. Decision summary

| ID | Decision | Recommended direction | Human approval | Owner |
|---|---|---|---|---|
| D-01 | Document ownership | Customer-global vault with tenant/shop/application contexts | Yes | Architecture + Product + Security |
| D-02 / U-07 | Retention, legal hold, deletion, backups | Tiered policy; no automatic active-document deletion in MVP; 7-day customer deletion; legal hold blocks purge | Yes | Legal + Product |
| D-03 / U-19 | File types, MIME, size | PDF/JPEG/PNG; 20 MB/file; 100 docs/customer; magic-byte checks | Yes | Security + Product |
| D-04 / U-26 | Malware scanning | Self-hosted ClamAV in isolated worker for MVP; managed scanner upgrade path | Yes | Security |
| D-05 / U-28 | Customer self-upload | Allowed for own vault, always unverified until scan + review | Yes | Product |
| D-06 / U-29 | Audit integrity | Append-only audit + SHA-256 hash chain in MVP; WORM later | Yes | Security + Legal |
| D-07 | Staff authorization | Tenant role + assignment + purpose-specific grant + document context | Yes | Security + Architecture |
| D-08 | Storage architecture | Private bucket; API-issued upload URL; API-mediated short-lived download URLs | Yes | Security + Architecture |
| D-09 | Category vs type vs status | Separate `category`, `doc_type`, processing, review, verification, retention | No (architecture consistency) | Architecture + Product |
| D-10 | Duplicate/concurrency/integrity | SHA-256 flagging, immutable versions, unique version numbers, advisory lock | No (security baseline) | Architecture + Security |
| D-11 | Storage/database consistency | Pending-upload expiry, reconciliation job, deletion outbox, orphan detection | No (implementation prerequisite) | Architecture + Security |
| D-12 | AI/OCR boundary | No AI/OCR until consent, U-02 provider approval, and separate processing design | Yes (future decision) | Product + Security + Legal |

Rows marked “No” are engineering prerequisites, not waivers of unresolved legal/product decisions.

---

## 2. Decision matrix

> The Status column below preserves the Task 13 assessment. Section 0 records the 2026-12-14 owner decisions that supersede it. In particular, U-07/U-26/U-28/U-29 and customer-owned vault ownership are now Approved; only the U-19 size limits are approved, not the format/quota/page/pixel recommendations.

| Decision ID | Current problem | Recommended solution | Alternatives | Security impact | Cost/complexity | Dependencies | Approval owner | Status |
|---|---|---|---|---|---|---|---|---|
| D-01 ownership | Shared contract/deletion index are customer-global; logical ERD is tenant-owned | Customer-global `customer_documents`; contexts for tenant/shop/application; grants for staff | Tenant-owned docs; hybrid vault/temporary ownership | Global reuse needs strict contexts/grants; tenant-owned risks duplicate uploads and inconsistent isolation | Global requires context/grant queries; tenant-owned duplicates storage and deletion | Shared contract, deletion index, tenant/staff tables | Architecture + Product + Security | Proposed |
| D-02 U-07 | No retention periods, legal hold, or document purge policy | Tiered policy; active docs not auto-deleted in MVP; superseded versions 180 days; customer deletion existing 7 days; legal hold blocks purge; backups documented provider-limited | 30/90/365-day auto-delete; per-customer only; indefinite retention | Longer retention raises exposure/cost; shorter risks legal/dispute needs; legal hold required | Retention jobs, legal-hold UI/RPC, backup evidence | Legal hold table, deletion worker, audit | Legal + Product | Unresolved |
| D-03 U-19 | No approved file types/sizes; lifecycle defaults are proposals only | PDF/JPEG/PNG; 20 MB/file; 100 docs/customer; 50 PDF pages; 25 MP image; reject archives/SVG/HTML/executables | 10/50 MB; WebP; broader formats | Narrow allowlist reduces parser risk; larger files increase scan/storage cost | Quota/validation/scanner operations | Scanner, validation worker, storage limits | Security + Product | Unresolved |
| D-04 U-26 | No scanner selected; no quarantine implementation | Isolated self-hosted ClamAV for MVP with signature updates and retry; managed scanner as production upgrade | Cloud scanning vendor; no scanner (rejected) | Scanner sees sensitive files; outage must quarantine; vendor retention/DPA matters | Self-hosted has patching/availability cost; managed has data-transfer/DPA cost | Worker isolation, quarantine bucket, audit | Security | Unresolved |
| D-05 U-28 | Customer self-upload undecided; UI is currently read-only | Allow authenticated own-customer upload; always `unverified` until clean scan and staff review; rate limits/quotas | Staff-only upload; assisted upload | Self-upload expands attack surface and review load; staff-only is safer but slower | Upload UI/API, quotas, scan, review queue | Auth, scanner, storage, review model | Product | Unresolved |
| D-06 U-29 | Audit is logical only; no integrity requirement | Append-only audit with SHA-256 `prev_hash`/`event_hash`; periodic verification; WORM later | WORM from MVP; ordinary append-only only | Hash chain detects tampering but is not tamper-proof against DB administrators | Hashing/verification jobs, key/ops discipline | Audit table, actor model, retention | Security + Legal | Unresolved |
| D-07 staff auth | Staff/tenant/member/assignment tables absent; document access unclear | Owner/Admin tenant-wide; Operator assigned write; Reviewer assigned read/review; Customer own; Worker job-scoped; System service role; all staff require purpose grant + context | Tenant-wide staff access; assignment-only; Customer ID-only (rejected) | Over-broad staff access risks cross-customer exposure; purpose grants limit scope | New tables/RPCs/RLS tests | organizations, members, assignments, grants, contexts | Security + Architecture | Proposed |
| D-08 storage | Only deletion index exists; no vault bucket or signed URL route | Private bucket, API-issued upload URL, API-mediated 60–300s download URL, service-only quarantine, no client listing | Direct Storage RLS; public bucket (rejected); unauthenticated signed URLs (rejected) | API mediation centralizes auth but needs rate limits/audit; direct RLS is harder to keep consistent | Bucket, signing service, reconciliation | Auth, RLS, deletion index, scanner | Security + Architecture | Proposed |
| D-09 vocabulary | Category/type/status overloaded and inconsistent | Broad category + specific doc_type; separate processing/scan/review/verification/retention; expiry derived from `valid_until` | Single status enum; category as doc_type | Ambiguity can cause wrong access/status display | Shared-contract/schema updates | Ownership decision, UI vocabulary | Architecture + Product | Proposed |
| D-10 integrity | No checksum/duplicate/concurrency design | SHA-256 per version; flag duplicates; unique version numbers; advisory-lock RPC; immutable content | Silent dedupe; mutable versions | Silent dedupe can lose evidence; mutable versions undermine audit | Hash/index/locking | Version schema | Architecture + Security | Proposed |
| D-11 consistency | Deletion index and future metadata can diverge | Pending-upload TTL; metadata/object reconciliation; deletion outbox; orphan report; no completion until verified | Best-effort dual write | Orphans can leak storage or leave metadata exposing deleted content | Worker/reconciliation jobs | Deletion lifecycle, storage, audit | Architecture + Security | Proposed |
| D-12 AI/OCR | AI extraction scope unresolved | No AI/OCR in vault MVP; future only with U-02 consent/provider/region approval and separate design | Immediate extraction; automatic verification | PII transfer, prompt injection, false verification | Provider/DPA/worker cost | U-02, consent, review UI | Product + Security + Legal | Unresolved |

---

## 3. Detailed decisions

### D-01 — Document ownership — **Approved 2026-12-14 as A-27**

**Current contradiction:** `packages/shared/src/document-vault.ts` and `customer_document_objects` are customer-global. `docs/phase-0/database-erd.md` models `documents` with `tenant_id`. The customer identity is permanent and shop-independent.

**Recommendation (not approved):** customer-global vault.

- `customer_documents.customer_id` is the owner.
- Tenant/shop/application use is recorded in `customer_document_contexts`.
- Staff access requires tenant/shop context + assignment + active `ShopAccessGrant` purpose.
- A `CustomerId` alone never authorizes staff access.
- Reusable vault documents may be linked to multiple application contexts; application-temporary documents are separate, non-reusable, and tenant/application-scoped.
- Deletion is customer-centric; organization deletion removes contexts/grants, not customer-owned documents, unless the customer also requests deletion or legal policy requires it.

**Alternatives:**

- Tenant-owned: simpler tenant RLS, but duplicates documents across shops, complicates cross-shop reuse, and makes the customer-global deletion index inconsistent.
- Hybrid: vault docs global; application-temporary docs tenant-owned. This is essentially the recommended model with a strict scope boundary, not two independent owners.

**Security consequences:** global ownership requires robust context/grant checks; mistakes could expose a document to a shop that never had a grant. Context rows must be server-created and audited.

**Approval question:** Do you approve customer-global vault ownership with tenant/shop/application contexts and grant-based staff access, or require tenant-owned documents?

### D-02 / U-07 — Retention, legal hold, deletion, and backups — **Approved (deletion requirement) 2026-12-14**

**Recommendation (not approved):**

- **Active vault documents:** no automatic time-based deletion in MVP; retain until customer deletion or an approved retention policy exists.
- **Expired documents:** mark `expired` from `valid_until`; do not auto-purge without U-07 approval. Show replacement prompt.
- **Superseded versions:** retain 180 days after supersession as a default proposal, then eligible for reviewed purge; exact period requires legal approval.
- **Customer account deletion:** existing seven-day access-revocation/deletion lifecycle; include new document metadata/versions/objects; access blocked immediately.
- **Organization deletion:** 30-day grace proposal; remove tenant contexts/grants; customer-owned vault documents remain with the customer unless the customer requests deletion or a legal hold/policy directs otherwise.
- **Pending applications:** block purge while an application/approval is active or a snapshot references the version; resolve before retention action.
- **Legal hold:** indefinite until released by authorized Owner/Admin/Legal; hold blocks soft/hard delete and purge.
- **Failed deletion jobs:** retry with backoff, alert, never mark complete; keep access blocked.
- **Permanent purge:** Storage object deletion + metadata removal + minimal hash-only tombstone/audit; no content retained.
- **Backups:** provider-controlled; managed backup deletion is **not guaranteed**; document the actual window and do not claim seven-day backup erasure.
- **Defaults are not legal advice.** Jurisdiction-specific legal review is required.

**Alternatives:** fixed 30/90/365-day retention; per-customer only; indefinite retention. Shorter periods reduce exposure but may destroy dispute/legal evidence; longer periods increase cost and breach impact.

**Approval question:** Approve the proposed tiered retention/legal-hold/purge defaults (including 180-day superseded-version and seven-day customer-deletion targets), or specify different periods and backup expectations.

### D-03 / U-19 — File types, MIME, and size limits — **Partially approved 2026-12-14**

**Recommendation (not approved):**

- Allow **PDF, JPEG, PNG** in MVP. Do not allow WebP, SVG, HTML, executables, ZIP/RAR, or unknown formats without a separate decision.
- Max **20 MB per file**; max **100 documents per customer** as a starting quota.
- Max **50 PDF pages** and **25 megapixels** per image (server-enforced; exact bounds need security review).
- Validate declared MIME, extension, magic bytes/file signature, and parser output; never trust browser MIME.
- Normalize filename: strip path components/control characters, limit to 255 characters, preserve a display-safe value; do not use filename as a storage key.
- Reject PDF active content (JavaScript/embedded files) or strip it in a sandbox; reject malformed files and move them to quarantine.
- Apply decompression/parser time and memory limits; run parsing in an isolated worker.
- ZIP/RAR and other archives are rejected in MVP.

**Approval question:** Approve PDF/JPEG/PNG with the proposed size/page/dimension/quota defaults, or specify different formats and limits.

### D-04 / U-26 — Malware scanning and quarantine — **Approved 2026-12-14**

**Recommendation (not approved):**

- MVP: isolated self-hosted ClamAV scanner with current signatures, bounded CPU/memory/time, retry/backoff, and a private quarantine location.
- No document becomes `available` or downloadable until a clean scan is recorded.
- Scanner error/outage leaves the version `scanning` or `quarantined`; never fail open.
- Quarantine is service/security-only; customers see “scan pending/failed,” not scanner internals.
- Production upgrade: reviewed managed scanner if DPA, region, retention, and cost are approved.

**Alternatives:** managed cloud scanner (less operational burden, more data transfer/DPA risk); no scanner (not acceptable).

**Approval question:** Approve self-hosted ClamAV for MVP with a managed-scanner upgrade path, or select a specific approved vendor.

### D-05 / U-28 — Customer self-upload — **Approved 2026-12-14 (expanded to registration/assisted upload)**

**Recommendation (not approved):**

- Allow authenticated customers to upload to their own vault.
- New uploads start `unverified`, `not_reviewed`, and are not reusable in applications until scan clean and staff review/verification.
- Enforce per-customer quotas, rate limits, file limits, and abuse monitoring.
- Customers cannot upload into another customer’s context or select tenant/shop/application IDs.
- Staff-only upload remains the fallback if product/security rejects self-upload.

**Approval question:** Approve authenticated own-customer self-upload with mandatory scan + staff review, or require staff-only upload in MVP.

### D-06 / U-29 — Audit integrity — **Approved 2026-12-14**

**Recommendation (not approved):**

- MVP: append-only `audit_events` with SHA-256 `prev_hash` and `event_hash`; periodic integrity verification; no update/delete grants.
- Include actor type/id, tenant/customer context where applicable, action, target, outcome, request/job ID, redacted metadata, before/after state hashes, timestamp.
- Do not claim tamper-proofing: DB administrators can still alter data; hash chain detects alteration if verification is trustworthy.
- WORM is a future production upgrade after legal/security approval.
- Critical upload/download/review/retention audit failures fail closed or alert and block the action, depending on severity.

**Approval question:** Approve append-only audit + hash chain for MVP, with WORM deferred, or require WORM from the start.

### D-07 — Staff authorization

**Recommended model (not approved):**

| Actor | Access |
|---|---|
| Owner/Admin | Tenant-wide customer/document metadata and review, within active organization membership |
| Operator | Assigned customers; upload/read/write where purpose grant permits; no unrelated customers |
| Reviewer | Assigned customers; read/review only; cannot edit document content or bypass consent |
| Customer | Own documents only; no staff notes/internal metadata |
| Worker | Job-scoped version/object only; no broad service-role credentials |
| System | Service-role/deletion/scanner processes with audit; never browser-exposed |

All staff document access requires tenant/shop context, active assignment where applicable, and active purpose-specific `ShopAccessGrant` (`documents.read`/`documents.write`). A Customer ID alone is never sufficient. Revocation is immediate and audited. Cross-tenant/cross-shop access fails closed.

**Prerequisite finding:** the current local migration set does not contain `organizations`, `organization_members`, `customer_assignments`, `legal_holds`, or `audit_events` tables. The model cannot be implemented until those prerequisites exist.

**Approval question:** Approve the tenant + assignment + purpose-grant + document-context model, or specify a different staff authorization model.

### D-08 — Storage architecture

**Recommendation (not approved):**

- Private bucket only; no public bucket or bucket listing.
- Path: `customers/{customer_id}/documents/{document_id}/v{version_no}/{random}.{ext}`; no tenant, name, email, or original filename.
- Upload: API authorizes, creates pending version, and issues a short-lived signed upload URL; server confirms object metadata, validates, scans, then makes available.
- Download: API authorizes and returns a 60–300 second signed URL; no client Storage SELECT; no path/URL logging.
- Quarantine: separate service-only prefix/bucket.
- No overwrite: new version/new object key; client UPDATE/DELETE denied.
- Deletion: service/retention process removes objects, updates/creates tombstones, and reconciles metadata/index.
- Direct Storage RLS is an alternative but cannot easily evaluate assignment/grant context for a customer-global document; API mediation is safer.
- Add a reconciliation job for orphaned objects and metadata, pending-upload expiry, and deletion outbox.

**Approval question:** Approve private API-mediated upload/download with service-only quarantine and short-lived signed URLs, or require direct Storage RLS.

### D-09 — Category, type, and status separation

**Recommendation (not approved):**

- `category`: broad, customer-facing organizational value (identity, education, employment, address, other).
- `doc_type`: specific type (passport, id_card, proof_of_address, etc.).
- Processing/scan/review/verification/retention/expiry are separate dimensions.
- `valid_until` derives expiry; `current_version_id` represents supersession; `revoked_at` represents revocation.
- Do not overload one status enum or use category as a security decision.

**Approval question:** Approve separate category/type/status dimensions and the broad category vocabulary.

### D-10 — Integrity, duplicates, and concurrency

**Recommendation (not approved):**

- SHA-256 on every immutable version; duplicate hash is flagged for review, not silently deduplicated.
- Unique `(document_id, version_no)`; server RPC/transaction with advisory lock prevents concurrent version collisions.
- Client upload idempotency key per attempt; retries return the same pending version, not duplicates.
- Content and storage key immutable; metadata transitions auditable.
- Malformed/hash-mismatched objects quarantine.

**Approval question:** Approve SHA-256 duplicate flagging and immutable version/idempotency rules (engineering baseline).

### D-11 — Storage/database consistency, deletion, and recovery

**Recommendation (not approved):**

- Pending uploads expire and become cleanup candidates; no orphan `pending_upload` rows beyond TTL.
- Deletion uses an outbox/work queue; object deletion verified through the Storage API; metadata/audit only after verification.
- Reconciliation job compares index, metadata, and bucket objects; reports/repairs orphaned metadata/objects.
- Deletion completion is impossible while any target is pending/failed.
- Backup restore re-blocks deleted customers via the existing external deletion ledger.
- RPO/RTO and managed backup behavior remain U-07.

**Approval question:** Approve reconciliation/outbox/TTL requirements and backup limitation wording (engineering/security).

### D-12 — AI/OCR boundary

**Recommendation (not approved):**

- No AI/OCR in the Document Vault MVP.
- Future AI extraction requires U-02 provider/region approval, consent (`ai_extraction`), document minimization, prompt-injection controls, and review.
- AI output never becomes verified or approved automatically.
- No document content is sent to a provider without an explicit consent and data-processing decision.

**Approval question:** Confirm AI/OCR remains out of the vault MVP and requires separate approval later.

---

## 4. Owner approval summary

Please answer explicitly; none of these is approved by this document:

1. **Ownership:** Approve customer-global vault + tenant/shop/application contexts? (Architecture/Product/Security)
2. **U-07:** Approve the tiered retention/legal-hold/purge defaults, including 180-day superseded versions and seven-day customer deletion, with backup limitations? (Legal/Product)
3. **U-19:** Approve PDF/JPEG/PNG, 20 MB/file, 100 docs/customer, 50 PDF pages, 25 MP images? (Security/Product)
4. **U-26:** Approve self-hosted ClamAV for MVP and managed-scanner upgrade path? (Security)
5. **U-28:** Approve own-customer self-upload with mandatory scan and staff review? (Product)
6. **U-29:** Approve append-only audit + SHA-256 hash chain for MVP, WORM later? (Security/Legal)
7. **Staff authorization:** Approve tenant + assignment + purpose-grant + context access? (Security/Architecture)
8. **Storage:** Approve private API-mediated upload/download and service-only quarantine? (Security/Architecture)

Until these are recorded, the Document Vault stays implementation-blocked.
