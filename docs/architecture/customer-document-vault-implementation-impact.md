# Customer Document Vault — Implementation Impact Assessment

**Status:** Architecture impact assessment after owner approvals of 2026-12-14. No implementation is authorized or performed.
**Task:** Phase 3 — Task 14
**Baseline:** `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`
**Approval source:** [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md)
**Model reconciliation:** [`customer-identity-vault-reconciliation.md`](customer-identity-vault-reconciliation.md)

Classification key:

1. **Required architectural change** — design/docs/contract must change before implementation.
2. **Required implementation change** — code/schema/API must be built later.
3. **Existing implementation compatible** — no correction needed for the approved decision.
4. **Unresolved owner decision** — blocked until explicitly approved.
5. **Future enhancement** — outside MVP or separately approved later.

---

## 1. Database tables

| Table / area | Classification | Impact |
|---|---|---|
| `customer_identities` | 3 | Global identity already implemented; matches A-27. |
| `customer_auth_identities` | 3 | Auth mapping already implemented; supports self-registration. |
| `customer_profile_versions` / `customer_profile_fields` | 3 | Customer-global profile already implemented; `source_document_id` remains unlinked. |
| `shop_customer_links` | 3 | Tenant/shop relationship exists; organization/shop FKs still missing. |
| `shop_access_grants` | 3 + 1 | Purpose-specific grant exists, but cannot represent per-application/selected-document authorization. Extend or pair with a new authorization table. |
| Logical `documents` (`tenant_id`) | 1 | Ownership contradiction; must become customer-owned `customer_documents` or be explicitly retired. |
| Logical `document_versions` | 1 | Must carry `customer_id` ownership; tenant belongs to context/usage. |
| Logical `document_scans` | 1 | Keep scan verdicts; align status vocabulary with U-26. |
| Logical `legal_holds` | 4 | No approved override of the seven-day deletion; legal review required before use. |
| `customer_document_objects` | 3 | Customer-global deletion index remains compatible; extend reconciliation later. |
| `customer_deletion_requests/jobs/steps/storage_targets/tombstones/audit` | 3 | Seven-day maximum, retries, verification, and immediate access blocking already implemented. |
| Logical `audit_events` | 1 | Needs nullable tenant, customer/context columns, and chain/anchor fields per U-29. |
| Proposed `customer_access_authorizations` | 1 + 2 | New per-application, selected-scope, expiring, revocable authorization is required by A-27. |
| Proposed `customer_document_contexts` | 1 + 2 | Tenant/shop/application context table needed; ownership stays customer. |
| Proposed `application_document_contexts` | 1 + 2 | Links an application to exact document versions used. |
| Organization/shop tables | 2 | Still missing; required for real tenant/shop FKs and staff RLS. |

### Keys and indexes

- `customer_documents`: PK `id`; `customer_id` FK; unique `(customer_id, id)`; index `(customer_id, created_at desc)`; optional `current_version_id`.
- `customer_document_versions`: unique `(document_id, version_no)`; unique opaque `storage_key`; `customer_id` denormalized with composite FK to prevent cross-customer references; index `(customer_id, created_at)`.
- `customer_document_scans`: index `(version_id, scanned_at desc)`; append-only.
- `customer_document_contexts`: unique `(document_id, tenant_id, shop_id, application_id)` with nullable application; indexes for staff lookup and deletion.
- `customer_access_authorizations`: `customer_id`, `application_id`, `tenant_id`, selected document/version scope, purposes, `expires_at`, `revoked_at`, status; index `(application_id, status, expires_at)` and `(customer_id, status)`.
- Audit: index `(customer_id, created_at)`, `(tenant_id, created_at)`, and `event_hash` verification support.

All composite FKs must include the customer/tenant owner column to prevent cross-owner references.

---

## 2. RLS policies

| Policy area | Classification | Impact |
|---|---|---|
| Customer own documents | 2 | New `customer_documents`/versions policies via `app.current_customer_id()`; pending deletion blocks access. |
| Staff document access | 4 | Blocked by D-07; must require membership + link + shop grant + assignment + per-application authorization + state checks. |
| Existing `customer_document_objects` select | 3 | Owner-only read already tested; remains metadata-only. |
| `shop_access_grants` read | 3 | Existing customer/staff scoped reads remain; do not treat as document access. |
| Audit events | 1 + 2 | Append-only; no update/delete policies; restricted read; customer-safe view separate from internal notes. |
| Deletion tables | 3 | Existing pending-deletion blocking and service-only access remain. |
| Storage policies | 4 | Blocked by D-08; no vault bucket exists; quarantine must be service-only. |

RLS must be deny-by-default. A tenant-only predicate must never be sufficient for customer-owned documents.

---

## 3. API authorization

| Change | Classification | Impact |
|---|---|---|
| Self-registration | 3 | Auth trigger already creates global identity; add verification/consent state later. |
| Shop-assisted registration | 2 + 4 | Needs staff authorization (D-07), consent evidence (U-05/U-31), and activation controls. Not approved in detail. |
| Customer upload initiation | 2 + 4 | Requires U-19 details, D-08 storage, U-26 scan pipeline, quota, idempotency. |
| Staff upload on behalf | 2 + 4 | Requires customer consent, actor provenance, and D-07 grants. |
| Per-application authorization | 2 | New API to create/revoke time-limited, scoped grants; customer-only issuance. |
| Document download | 2 + 4 | API-mediated short-lived signed URL; blocked until D-08 approval. |
| Audit write | 2 | Every approved event type; never log secrets/content. |
| Deletion endpoints | 3 | Existing lifecycle remains; extend targets when vault exists. |

Authorization must be server-derived. Browser-supplied customer/tenant/shop/application IDs are never trusted.

---

## 4. Storage

| Change | Classification | Impact |
|---|---|---|
| Private vault bucket | 4 | D-08 not approved; no bucket created. |
| Object path convention | 4 | Current tenant-based lifecycle path conflicts with customer ownership; customer-scoped path recommended but unapproved. |
| Upload signing | 2 + 4 | Server-issued upload authorization; no client paths. |
| Download signing | 2 + 4 | 60–300 s URLs proposed; no public URLs or path exposure. |
| Quarantine area | 2 + 4 | Private, service/security-only; fail closed on scanner error. |
| Immutable version objects | 1 | No overwrite; new key per version. |
| Deletion consistency | 2 | Outbox/reconciliation; Storage API deletion; verify before completion. |
| Orphan detection | 2 | Compare index/metadata/bucket objects; report and repair. |

No raw Storage path or service-role credential may reach a customer. The existing `customer-avatars` bucket is unrelated and must not be reused for vault documents.

---

## 5. Customer registration and onboarding

| Change | Classification | Impact |
|---|---|---|
| Self-registration | 3 | Implemented via `on_auth_user_created_customer_portal`. |
| Customer verification status | 4 | Verification level remains U-04; current field is local-only. |
| Shop-assisted registration | 2 + 4 | Must require verification + consent before activation; staff cannot assert either. |
| Account creator provenance | 2 | Record customer vs staff creator and shop context. |
| Assisted-onboarding consent evidence | 4 | U-05/U-31 unresolved. |
| Shop access grant issuance | 2 | Customer-issued; staff cannot self-grant. |

---

## 6. Upload and scanning

| Change | Classification | Impact |
|---|---|---|
| 50 MB PDF / 30 MB image limits | 2 + 3 | Approved; server-side enforcement required when upload exists. |
| MIME + magic-byte validation | 2 | Approved requirement; browser MIME/extension untrusted. |
| Filename normalization | 2 | Approved; never use filename as storage key. |
| PDF structure/page checks | 2 + 4 | Structure checks approved; page limit value unresolved. |
| Image dimension checks | 2 + 4 | Dimension validation approved; pixel limit value unresolved. |
| ClamAV isolated worker | 2 | Approved MVP; install/build later only after gate approval. |
| Quarantine and fail-closed | 2 | Approved; no availability before clean scan. |
| Retry/monitoring | 2 | Approved; dead-letter/alerting required. |
| Malware signature updates | 2 | Approved operational requirement. |
| Dangerous format blocking | 2 + 4 | Archives/SVG/HTML/executables blocked by default; exact allowlist unresolved. |

---

## 7. Audit

| Change | Classification | Impact |
|---|---|---|
| Append-only + SHA-256 chain | 1 + 2 | Schema and write path need revision; hash chain columns already sketched logically. |
| Separate-boundary anchors/checkpoints | 1 + 2 | New operational component outside the primary DB boundary; not implemented. |
| No ordinary update/delete | 2 | Grants/RLS must enforce; administrators remain a residual risk. |
| Integrity verification job | 2 | Scheduled chain verification and alerting. |
| Event coverage | 2 | Registration, verification, profile, upload, view/download, replacement, deletion, application changes, access grants/revocations, denied staff attempts, deletion failures. |
| Data minimization | 2 | No passwords/OTP/tokens/content/sensitive PII. |
| Customer-safe audit view | 2 | Customers see their own safe history, not internal notes. |

Do not claim absolute tamper-proofing. Anchors and verification processes are required for meaningful assurance.

---

## 8. Account deletion and backups

| Change | Classification | Impact |
|---|---|---|
| 7-day maximum deletion | 3 | Already enforced by `deadline_at <= requested_at + 7 days`. |
| Immediate access revocation | 3 | Already enforced through pending-deletion RLS. |
| Retry/monitoring | 3 | Jobs/steps/audit exist; extend to vault metadata. |
| Verified completion | 3 | Finalization guard exists; extend to new tables/objects. |
| Vault metadata/version deletion | 2 | Not implemented; must be added to deletion steps. |
| Backup honesty | 3 | Existing docs already avoid claiming guaranteed physical backup erasure. |
| Legal-hold override | 4 | Not approved; escalation required if conflict arises. |
| Organization deletion | 1 + 4 | Must remove contexts/grants/applications, not customer vault; exact policy unapproved. |

---

## 9. Customer Portal UI

| Change | Classification | Impact |
|---|---|---|
| Read-only document list | 3 | Task 10 metadata UI remains valid and intentionally generic. |
| Upload UI | 2 + 4 | Blocked by U-19 details, D-08, scan pipeline. |
| Scan/processing status | 2 | Safe statuses only; no scanner internals. |
| Review/verification status | 1 + 2 | Requires D-09 vocabulary; do not invent labels. |
| Application usage display | 2 | Show which authorized application uses a document, without exposing staff context. |
| Consent/access grant management | 2 | New screen/flow; customer-only issuance and revocation. |
| Replace expired document | 2 | New version flow; old versions immutable. |
| Deletion request | 3 | Existing lifecycle entry point; no UI change required for this task. |
| Never show staff notes/paths/other customers | 3 | Existing no-path design remains required. |

---

## 10. Business Dashboard UI

| Change | Classification | Impact |
|---|---|---|
| Staff document review | 4 | Blocked by D-07; must not be built as tenant-wide access. |
| Upload on behalf | 2 + 4 | Requires consent evidence and provenance. |
| Scan status display | 2 | Safe operational status only. |
| Request replacement | 2 | Audit and notification design required. |
| Record review outcome | 1 + 2 | D-09 vocabulary unresolved. |
| Access-denied visibility | 2 | Denied staff attempts must be audited and visible to security/admin. |
| Bulk download/export | 5 | Excluded from MVP; separate approval. |

---

## 11. Contract and documentation updates

| Item | Classification | Impact |
|---|---|---|
| `packages/shared/src/document-vault.ts` category enum | 4 | D-09 unresolved; no change approved. |
| `VaultDocument.status` | 1 | Must be split into retention/processing/review/verification dimensions. |
| `VaultDocumentVersion.scanStatus` | 3 | Aligns with U-26 states; `error` must fail closed. |
| `shop-authorization.ts` purposes | 3 | Shop-level grants remain valid prerequisites; per-application authorization is separate. |
| ERD/data dictionary | 1 | Must reflect customer-owned documents and contexts; historical tenant-owned text marked superseded. |
| RLS matrix | 1 | Must require per-application authorization for staff document access. |
| Lifecycle document | 1 | Path/ownership and U-19 statements must not contradict approvals. |
| Threat model | 3 | Existing upload/Storage/SSRF/cross-tenant threats remain applicable. |

---

## 12. Unresolved owner decisions and blockers

1. **D-07 staff authorization** — role, assignment, application context, and grant design.
2. **D-08 storage architecture** — bucket, path, signing, quarantine.
3. **U-19 details** — image formats, quotas, PDF page and image pixel limits.
4. **D-09 vocabulary** — category/type/status taxonomy.
5. **Legal basis** — U-33/U-08 for document storage/processing.
6. **Legal-hold conflict** — no override approved.
7. **Organization/shop prerequisites** — tables and FKs absent.
8. **AI/OCR** — excluded; D-12/U-02 unresolved.

---

## 13. Safe implementation sequence (not started)

1. Approve D-07, D-08, D-09, U-19 details, and legal basis.
2. Implement organization/shop prerequisites and per-application authorization schema.
3. Reconcile ERD/data dictionary/contracts to customer-owned documents.
4. Add customer-owned vault metadata/version/scan/context tables and RLS.
5. Add private bucket, quarantine, upload/download signing, validation pipeline.
6. Add ClamAV worker, retries, monitoring, fail-closed behavior.
7. Add audit chain/anchors and customer-safe audit views.
8. Extend deletion lifecycle to vault metadata/versions; verify reconciliation.
9. Build customer and staff UI within authorization boundaries.
10. Run RLS/security/integration tests and hosted production verification separately.

No step above is authorized by Task 14.
