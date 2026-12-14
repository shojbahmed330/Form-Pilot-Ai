# Customer Document Vault — Decision Readiness Assessment

**Status:** Decision-support documentation. No decision is approved by this document itself; owner approvals are recorded in [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md).
**Date:** 2026-12-14
**Task:** Phase 3 — Task 12; updated by Task 13 and Task 14
**Verified remote HEAD at Task 14 start:** `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`
**Related:** [`customer-document-vault-metadata.md`](customer-document-vault-metadata.md), [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md), [`customer-document-vault-decision-proposals.md`](customer-document-vault-decision-proposals.md), [`customer-document-vault-security-model.md`](customer-document-vault-security-model.md), [`customer-document-vault-product-requirements.md`](customer-document-vault-product-requirements.md), [`customer-document-vault-implementation-impact.md`](customer-document-vault-implementation-impact.md), [`customer-identity-vault-reconciliation.md`](customer-identity-vault-reconciliation.md), [`../phase-0/document-lifecycle.md`](../phase-0/document-lifecycle.md), [`../phase-0/unresolved-decisions.md`](../phase-0/unresolved-decisions.md)

> **Task 14 update:** the owner approved global customer-owned vault ownership, U-07 deletion, U-19 size limits (PDF ≤ 50 MB, images ≤ 30 MB), U-26, U-28, and U-29. D-07/D-08 and the remaining U-19 details are still open. See section 9.

> Recommendations below are architectural input. As of 2026-12-14, U-07 (deletion requirement), U-19 (size limits only), U-26, U-28, U-29, and customer-owned vault ownership are approved; D-07/D-08 and remaining U-19 details are not. Implementation remains gated until all open decisions and prerequisites are complete.

---

## 1. Purpose

This assessment determines whether the Customer Document Vault is ready for implementation. It does not implement the vault. It:

- reconciles the Task 11 report with verified Git history;
- re-audits remaining architecture conflicts;
- records a decision-readiness matrix;
- defines safe implementation gates and blocked work.

---

## 2. Current implementation status

| Area | Current state |
|---|---|
| Document metadata | `public.customer_document_objects` only: `id`, `customer_id`, `bucket`, `object_path`, `created_at` |
| Document name/category/MIME/status | Not implemented |
| Versions/scans/reviews | Not implemented |
| Customer document read | Task 10 read-only metadata API; no Storage path exposure |
| Upload/download/signed URLs | Not implemented |
| Vault Storage bucket | Not provisioned; existing `customer-avatars` bucket is unrelated |
| Customer RLS | Own document-index rows only; pending deletion hides rows |
| Staff document RLS | Logical design only; staff/tenant prerequisite tables are not present in the current local migration set |
| Legal holds/audit events | Logical design only |
| Retention/purge | Customer deletion lifecycle exists; document retention policy is unresolved |
| Scanner | Not selected, not installed |
| Shared contract | Customer-global `VaultDocument`/`VaultDocumentVersion` with conflicting category/status vocabulary |

---

## 3. Remaining architecture conflicts

### 3.1 Ownership: customer-global vs tenant-owned

- **Shared contract + implemented deletion index:** customer-global.
- **Logical ERD/data dictionary:** tenant-owned `documents.tenant_id`.
- **Consequence:** a tenant-owned model either duplicates a reusable document per shop or makes cross-shop reuse ambiguous. A customer-global model requires tenant/shop/application context and grant checks for staff access.
- **No final ownership model is chosen by this document.** Human architecture/product/security approval is required.

### 3.2 Category and document-type vocabulary

- Shared contract categories are specific types: `passport`, `id_card`, `proof_of_address`, `other`.
- Task 04 UI categories are broad: identity, education, employment, address, other.
- Logical `documents` has `doc_type`.
- **Consequence:** `category` and `doc_type` need separate meanings, or the shared contract/UI must be reconciled. A single overloaded enum would be ambiguous.
- Requires product/architecture approval before schema work.

### 3.3 Processing, review, verification, and retention states

- Lifecycle has `processing_status` per version and `retention_status` per document.
- Shared contract has `active/expired/superseded/revoked/purged` on the document.
- No review/verification state exists in the schema.
- **Consequence:** one status enum cannot represent malware processing, business review, verification, retention, and expiry. The proposed model separates them.
- Requires status-ownership decision and later shared-contract update.

### 3.4 Customer, staff, and tenant authorization

- Approved direction: tenant is the organization boundary; customer identity is permanent; staff access is assignment/role scoped; Customer ID alone never authorizes.
- Existing staff/tenant tables and assignment policies are not present in the current local migration set.
- Customer-global documents need document contexts plus active purpose-specific grants for staff.
- **Consequence:** staff RLS/storage authorization cannot be implemented safely until the tenant/staff prerequisite schema exists.
- Requires security/architecture approval and implementation of prerequisites.

### 3.5 Storage ownership and deletion indexing

- Implemented deletion index uses `bucket` + `object_path`, with no document/version ID.
- Logical RLS path is `tenants/{tenant}/customers/{customer}/...`.
- Proposed customer-global path is `customers/{customer}/documents/{document}/...`.
- Deletion lifecycle must delete every indexed object and reconcile with future version metadata.
- **Consequence:** path migration and deletion-index synchronization are required; otherwise objects or metadata can be orphaned.
- Requires storage/security/retention decisions and migration design.

### 3.6 Legal holds and audit

- `legal_holds` and `audit_events` are logical, not implemented locally.
- U-07 deletion is approved; legal-hold override remains unresolved. U-29 is approved; anchor/WORM implementation remains future work.
- **Consequence:** no deletion/purge or tamper-evidence claim can be made until these are approved and implemented.
- Requires legal/security approval.

---

## 4. Decision-readiness matrix

> This matrix preserves the Task 12 readiness assessment. The 2026-12-14 owner decisions in section 9 supersede the status column for U-07, U-26, U-28, U-29, U-19 (size limits only), and ownership. D-07/D-08 remain unapproved.

| Decision | Current status | Options | Security implications | Dependencies | Owner | Human approval required | Blocked until approval |
|---|---|---|---|---|---|---|---|
| **Ownership model** | Conflicting: customer-global contract/index vs tenant-owned logical ERD | A. Customer-global with tenant/shop/application contexts; B. Tenant-owned documents; C. Hybrid with separate vault/temporary scopes | Global reuse requires strict contexts/grants; tenant-owned simplifies isolation but risks duplication and cross-shop reuse ambiguity | Shared contract, deletion index, staff/tenant tables, grant model | Architecture + Product + Security | Yes | Schema, RLS, storage paths, migration, UI categories |
| **U-07** retention, legal hold, deletion, backup | Approved (deletion requirement) | Per-document/per-customer retention still open; 7-day account deletion approved; no silent legal-hold override | Longer retention raises exposure/cost; shorter risks legal/dispute needs; backup deletion provider-limited | Legal-hold model, deletion worker, audit | Legal + Product | Legal-hold/backup limits still require review | Retention fields, legal-hold RLS, purge jobs, backup claims |
| **U-19** file types/MIME/size | Partially approved | PDF ≤ 50 MB; images ≤ 30 MB; formats/quotas/page/pixel limits unresolved | Narrow allowlist reduces parser risk; larger files increase scan/storage cost; weak MIME validation enables malicious content | Validation pipeline, scanner, quota, storage policy | Security + Product | Formats/quotas still require approval | Upload validation, bucket limits, UI guidance |
| **U-26** scanner/quarantine | Approved | Self-hosted ClamAV; managed scanner future | Scanner sees sensitive documents; outage must quarantine, not publish | Quarantine storage, worker, audit | Security | No (MVP choice approved) | Scan-before-available implementation |
| **U-28** customer self-upload | Approved | Self-registration, assisted registration, customer/staff upload with consent | Self-upload expands attack surface; consent and review required | Customer auth, scan, consent, quotas | Product | Consent evidence (U-05/U-31) still open | Upload API/UI, storage policy, audit |
| **U-29** audit integrity/WORM | Approved | Append-only + SHA-256 chain + separate anchors; WORM later | Hash chain detects tampering; WORM adds cost/complexity | Audit schema, anchor component | Security + Legal | No (MVP approved) | Audit schema, download/upload audit, anchoring |
| **Staff authorization** | Logical only; prerequisite tables absent | Tenant role + assignment + purpose grant; broader tenant access | A Customer ID alone or tenant-only predicate risks cross-customer/cross-shop exposure | organizations, members, assignments, shop links/grants, document contexts | Security + Architecture | Yes | Staff document RLS, storage authorization, review RPCs |
| **Storage model** | Index exists; no vault bucket; no signed URL route | API-mediated signed URLs; direct Storage RLS; hybrid upload URL | Public bucket/path leakage is critical; API signing centralizes authorization but needs rate limits/audit | Bucket policy, path convention, deletion indexing, session/auth | Security + Architecture | Yes | Bucket creation, storage policies, upload/download/signed URLs |

**Recommendations are not approvals.** No row changes any unresolved decision to Approved.

---

## 5. Safe implementation gates

### Gate 0 — Human decisions

Required before any implementation:

- Ownership model (customer-global vs tenant-owned vs hybrid).
- Ownership and U-07/U-19 limits/U-26/U-28/U-29 (owner-approved 2026-12-14); D-07 and D-08 still require approval.
- Staff document authorization model.
- Storage access model.

Exit: named decision, owner, date, rationale, affected documents.

### Gate 1 — Architecture and contract reconciliation

- Reconcile shared `VaultDocument`/version contract with chosen ownership/status/category model.
- Update ERD/data dictionary/lifecycle/RLS/Storage matrices.
- Define document/version/review/scan/context tables and status enums.
- No schema change before approval.

### Gate 2 — Missing prerequisites

- Implement or confirm organizations, members, assignments, shop links/grants.
- Implement legal holds and audit events.
- Confirm customer identity/Auth mapping and deletion index behavior.
- Confirm staff/customer authorization boundaries.

### Gate 3 — Migration and backward compatibility

- Additive migration design only after Gates 0–2.
- Preserve `customer_document_objects`; backfill only provable fields.
- Define path convention and deletion-index synchronization.
- Define rollback and hosted-migration approval.
- No destructive rename/drop.

### Gate 4 — Security and authorization

- RLS for customer/staff document/version/context/review tables.
- Staff tenant/shop/assignment/grant predicates.
- Service-only storage quarantine and no public bucket.
- Storage path/object deletion consistency.
- Pending-deletion and legal-hold tests.

### Gate 5 — Upload and scan pipeline

- Signed upload issuance; MIME/size/magic-byte checks.
- Malware scanner/quarantine; no publish before clean scan.
- Immutable version creation and hash.
- No OCR/AI in this gate.

### Gate 6 — Read/download and review

- API-mediated short-lived signed URLs only after authorization.
- Customer-safe metadata/status and reviewer feedback.
- No Storage path exposure, no direct object listing.
- Download/denial audit events.

### Gate 7 — Retention, deletion, and production verification

- Retention jobs and deletion per approved seven-day requirement; any legal-hold policy must be approved without silently overriding it.
- Customer deletion includes new metadata/version/object cleanup.
- Restore/backup behavior documented.
- Pen test/RLS test/monitoring/production approval per project gates.

No gate is started by Task 12.

---

## 6. Task 11 report correction note

The Task 11 report was accurate as a **point-in-time pre-commit working-tree report**, but its final Git status is now historical. Verified correction:

- Initial Task 11 state: HEAD `e4d503f58d480e38186d95434c96b58637745a93`; modified `answer.md` and `docs/phase-0/document-lifecycle.md`; untracked `docs/architecture/customer-document-vault-metadata.md`; no commit/push at that moment.
- Later commit `66d0baee29573c6358c61768f7b20c6fcfaa3de9` (parent `e4d503f...`, 2026-12-14T13:47:43+06:00): add architecture document.
- Later commit `0b8bfe0cf70a732c59ff250584839571e710c050` (parent `66d0bae...`, 2026-12-14T13:47:44+06:00): append Task 11 report.
- Verified remote `origin/main`: `0b8bfe0...`; both commits are on remote main; no additional commits after Task 11 at verification time.
- `answer.md` at Task 11 HEAD: Git blob `d3d8d8c1db7daf1877c4ddfc1c67fdb669c33430`; local SHA-256 `1EA3E0DED4BD1171DF9BC87F35C5E4AC8E19C335E57A73C76209B51133CA8A31`; remote and local content matched at verification.
- Task 12 documentation edits change the working-tree `answer.md` after this verification.

---

## 7. Recommendation

Do not implement the Document Vault yet. First obtain explicit human decisions and complete Gates 0–3. The smallest safe next step is an ownership/status/category decision workshop followed by prerequisite tenant/staff/legal-hold/audit schema planning.

---

## 8. Task 13 resolution status (historical)

Task 13 prepared decision-ready recommendations but did **not** approve any unresolved decision. This table is retained for history; section 9 records the 2026-12-14 approvals.

| Decision | Task 13 recommendation | Status then | Approval owner | Detailed proposal |
|---|---|---|---|---|
| Ownership | Customer-global vault + tenant/shop/application contexts | Proposed; not approved | Architecture + Product + Security | `customer-document-vault-decision-proposals.md` D-01 |
| U-07 | Tiered retention/legal hold; no active auto-delete in MVP; 7-day customer deletion; backups documented | Unresolved | Legal + Product | D-02 |
| U-19 | PDF/JPEG/PNG, 20 MB/file, 100 docs/customer, 50 pages, 25 MP | Unresolved | Security + Product | D-03 |
| U-26 | Self-hosted ClamAV MVP; managed scanner upgrade | Unresolved | Security | D-04 |
| U-28 | Own-customer self-upload with scan + review | Unresolved | Product | D-05 |
| U-29 | Append-only audit + SHA-256 hash chain MVP; WORM later | Unresolved | Security + Legal | D-06 |
| Staff authorization | Tenant + assignment + purpose grant + document context | Proposed; not approved | Security + Architecture | D-07 |
| Storage | Private bucket; API-issued upload; API-mediated short-lived download | Proposed; not approved | Security + Architecture | D-08 |

---

## 9. Task 14 owner approvals and readiness status

Authoritative record: [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md). Impact assessment: [`customer-document-vault-implementation-impact.md`](customer-document-vault-implementation-impact.md). Identity reconciliation: [`customer-identity-vault-reconciliation.md`](customer-identity-vault-reconciliation.md).

| Decision | 2026-12-14 status | Approved scope | Remaining limitation | Gate effect |
|---|---|---|---|---|
| A-27 ownership / global identity | **Approved** | One persistent global Customer ID; customer-owned profile and vault; tenant/shop/application contexts; per-application, expiring, revocable authorization; Customer ID alone never authorizes | Schema/RLS still depend on D-07/D-08 | Gate 1 ownership question resolved; schema work still blocked by D-07/D-08 |
| U-07 | **Approved** (deletion requirement) | ≤ 7 days maximum, earlier when possible; immediate access revocation; retries/monitoring; verified completion; honest backup wording; no silent legal-hold override | Legal-hold exception, backup erasure guarantee, organization deletion policy | Gate 7 deletion requirement resolved; legal-hold conflict still requires escalation |
| U-19 | **Partially approved** | PDF ≤ 50 MB; images ≤ 30 MB; MIME/magic bytes; filename normalization; structure/dimension checks; dangerous formats blocked | Exact image formats, quota, PDF page limit, pixel limit (U-19R) | Gate 5 size/validation partially unblocked; upload still blocked by U-19R and D-08 |
| U-26 | **Approved** | Self-hosted ClamAV; isolated worker; private quarantine; updated signatures; bounded resources; retries; fail closed | Managed scanner future; operational sizing | Gate 5 scanner design unblocked; implementation not authorized |
| U-28 | **Approved** | Self-registration; assisted registration with verification/consent; customer/staff-consented upload; customer ownership; provenance; audit; no blanket access; per-application authorization | Consent evidence (U-05/U-31), D-07 staff design | Gate 5/6 customer capability unblocked; assisted onboarding still blocked by consent/D-07 |
| U-29 | **Approved** | Append-only; SHA-256 chain; separate-boundary anchors; regular verification; no ordinary update/delete; WORM later | Anchor infrastructure, WORM, schema change for nullable tenant | Gate 7 audit requirement unblocked; implementation not authorized |
| D-07 staff authorization | **Proposed — not approved** | Tenant/assignment/application grant model | Approval + organization/member/assignment tables | Gate 2/4 remain blocked |
| D-08 storage | **Proposed — not approved** | Private bucket/API-mediated upload/download/quarantine | Approval + bucket/path/signing design | Gate 3/4/5 remain blocked |
| D-09 vocabulary | **Proposed** | Separate category/type/status dimensions | Approval | UI/status work blocked |
| D-10/D-11 | **Engineering prerequisites** | Immutable versions, hashes, concurrency, reconciliation | Review/acceptance | Implementation design required |
| D-12 AI/OCR | **Unresolved / future** | Excluded from vault MVP | U-02/consent approval | No AI work authorized |
| Legal-hold override | **Unresolved — legal review** | No override approved | Owner/legal decision | Deletion implementation must not add one |

### Current implementation blockers

1. D-07 staff authorization and organization/member/assignment schema.
2. D-08 storage architecture (bucket, paths, signing, quarantine).
3. U-19R remaining format/quota/page/pixel decisions.
4. D-09 category/type/status vocabulary.
5. U-33/U-08 legal basis and DPA for document storage.
6. Legal-hold conflict review.
7. Audit schema revision for customer-only events and separate-boundary anchors.

### Safe next sequence

1. Approve D-07, D-08, D-09, U-19R, and legal basis.
2. Implement organization/shop/member/assignment prerequisites and per-application authorization schema.
3. Reconcile logical docs/contracts to customer-owned documents.
4. Add vault tables, RLS, storage, scan pipeline, audit chain, and deletion integration.
5. Build customer/staff UI and run RLS/security/integration verification.

No gate is started by Task 14. All implementation remains blocked until the remaining approvals and prerequisites are complete.
