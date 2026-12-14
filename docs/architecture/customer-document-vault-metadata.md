# Customer Document Vault — Metadata Architecture and Security Design

**Status:** Proposed architecture. Not approved. Not implemented.
**Date:** 2026-12-14
**Task:** Phase 3 — Task 11
**Baseline:** `e4d503f58d480e38186d95434c96b58637745a93`

> This document is a design proposal only. It does not create tables, migrations, buckets, RLS policies, APIs, scanners, signed URLs, or upload/download behavior. It does not approve any unresolved decision.

**Related documents**

- [`customer-document-vault-readiness.md`](customer-document-vault-readiness.md)
- [`../phase-0/database-erd.md`](../phase-0/database-erd.md)
- [`../phase-0/database-data-dictionary.md`](../phase-0/database-data-dictionary.md)
- [`../phase-0/document-lifecycle.md`](../phase-0/document-lifecycle.md)
- [`../phase-0/threat-model.md`](../phase-0/threat-model.md)
- [`../phase-0/rls-policy-matrix.md`](../phase-0/rls-policy-matrix.md)
- [`../phase-0/customer-account-deletion.md`](../phase-0/customer-account-deletion.md)
- [`../phase-0/unresolved-decisions.md`](../phase-0/unresolved-decisions.md)
- `packages/shared/src/document-vault.ts`

---

## 1. Existing implemented state and design sources

### Implemented locally

`public.customer_document_objects` currently exists as a minimal deletion index:

| Column | Notes |
|---|---|
| `id` | UUID primary key |
| `customer_id` | FK to `customer_identities` |
| `bucket` | Storage bucket name |
| `object_path` | Private Storage object path |
| `created_at` | Row creation timestamp |

It has no document name, category, MIME type, size, version, review status, verification status, tenant ID, or uploaded-by identity. It is used to enumerate Storage objects for customer deletion. It is **not** a complete Document Vault schema.

The Task 10 read-only API deliberately reads only `id` and `created_at` from this table. The customer portal does not expose `bucket` or `object_path`.

### Existing contracts and logical design

- `packages/shared/src/document-vault.ts` defines a customer-global `VaultDocument` and `VaultDocumentVersion` contract with `customerId`, category, scope, reusable flag, status, current version, hash, MIME, size, opaque storage key, scan status, source, and timestamps.
- `docs/phase-0/document-lifecycle.md` defines separate processing and retention dimensions and a private-bucket upload pipeline.
- `docs/phase-0/database-data-dictionary.md` defines logical `documents`, `document_versions`, and `document_scans` with `tenant_id`, `label`, `doc_type`, retention, storage path, hash, MIME, size, and scan verdict.
- `docs/phase-0/database-erd.md` treats `documents` as customer/tenant-owned, with immutable versions.
- `docs/phase-0/rls-policy-matrix.md` proposes a private `documents` bucket with tenant/customer path checks.
- `docs/phase-0/threat-model.md` covers malicious uploads, parser exploits, public bucket/path exposure, signed URL leakage, SSRF, and cross-tenant access.
- `docs/phase-0/customer-account-deletion.md` requires Storage objects to be deleted through the Storage API, with a durable per-customer deletion index and a seven-day deadline.

### Important incompatibilities found

1. **Ownership model.** The shared vault contract is customer-global, and the implemented deletion index is customer-only. The older logical ERD/data dictionary puts `tenant_id` on `documents`. These are not the same ownership model.
2. **Category vocabulary.** The shared contract uses `passport`, `id_card`, `proof_of_address`, `other`; the Task 04 UI uses broader organizational categories (`identity`, `education`, `employment`, `address`, `other`).
3. **Status vocabulary.** The lifecycle document uses processing and retention states; the shared contract uses `active`, `expired`, `superseded`, `revoked`, `purged`; the current UI has no status field.
4. **Business review and verification** are not modeled in the current schema or shared contract.
5. **Document name/label** exists as logical `documents.label` but not in the shared contract or implemented index.
6. **Tenant ID** is absent from the customer-global contract and deletion index but present in the older logical tenant-owned model.

The proposed model below resolves these by making the vault customer-global and treating tenant/shop/application associations as contexts, not ownership. This is a proposal requiring explicit architecture approval.

---

## 2. Proposed ownership and isolation model

### Canonical rule

- A **Customer Document Vault document belongs to the permanent Customer ID**, not to one organization.
- A document can be reused across shops only through explicit, active, purpose-specific `ShopAccessGrant` authorization.
- Staff access additionally requires an authorized tenant/shop context, assignment where applicable, and the document being in an allowed processing/retention state.
- A tenant/shop/application context records why and where a document is used; it does not transfer ownership.
- Customer portal identity remains separate from staff identity.
- No browser-supplied customer ID or tenant ID is trusted.

### Why customer-global

- The customer identity is permanent and shop-independent.
- The vault is described as reusable customer-owned metadata.
- A tenant-owned document would either be duplicated per shop or become inaccessible when the customer moves between shops.
- The current deletion implementation already indexes documents by customer, not tenant.

### Tenant applicability

`tenant_id` and `shop_id` belong on **document contexts** and **staff reviews**, not on the document identity. Application-temporary documents require a tenant/application context and must never be reusable.

---

## 3. Proposed tables

### 3.1 `customer_documents` — logical document container

| Column | Type | Null | Purpose | Sensitivity | Immutable |
|---|---|---|---|---|---|
| `id` | uuid | no | Document ID | Low | Yes |
| `customer_id` | uuid | no | Permanent customer owner | High | Yes |
| `category` | enum | no | Broad organizational category: `identity`, `education`, `employment`, `address`, `other` | Low | No; audited change |
| `doc_type` | text/enum | yes | Specific type: `passport`, `id_card`, `proof_of_address`, etc. | Medium | No; audited change |
| `label` | text | yes | Customer-visible document name/label; max 160 chars, plain text | Medium (may contain PII) | No; audited change |
| `scope` | enum | no | `vault` or `application_temporary` | Medium | Yes |
| `reusable` | boolean | no | Whether the document may be reused; must be false for temporary | Medium | Yes |
| `current_version_id` | uuid | yes | Current usable version; same document/customer | Low | No; transactional server update |
| `retention_status` | enum | no | `active`, `archived`, `deletion_requested`, `deleted`, `purged` | Medium | No; server transition |
| `retention_until` | timestamptz | yes | Policy-derived retention boundary; U-07 | Medium | No; policy-controlled |
| `retention_policy_version` | text | yes | Version of policy applied; U-07 | Medium | No; audited |
| `valid_until` | timestamptz | yes | Document/evidence expiry; not a review status | Medium | No; audited |
| `revoked_at` | timestamptz | yes | Explicit revocation timestamp | High | No; server-only |
| `created_at` | timestamptz | no | Creation timestamp | Low | Yes |
| `updated_at` | timestamptz | no | Metadata update timestamp | Low | No |
| `deleted_at` | timestamptz | yes | Soft-delete timestamp | Medium | No; server-only |

Constraints to propose:

- `unique (id)`; composite `unique (customer_id, id)` for child FKs.
- `scope = 'application_temporary'` requires `reusable = false`.
- `current_version_id` must reference a version belonging to the same customer and document.
- `retention_status` transitions are server/RPC only.
- No direct client insert/update/delete.

### 3.2 `customer_document_versions` — immutable content version

| Column | Type | Null | Purpose | Sensitivity | Immutable |
|---|---|---|---|---|---|
| `id` | uuid | no | Version ID | Low | Yes |
| `document_id` | uuid | no | Parent document | Low | Yes |
| `customer_id` | uuid | no | Owner; denormalized for RLS/composite FK | High | Yes |
| `version_no` | integer | no | Starts at 1; increments | Low | Yes |
| `processing_status` | enum | no | `pending_upload`, `uploaded`, `validating`, `scanning`, `available`, `quarantined` | Medium | No; forward-only server transitions |
| `storage_bucket` | text | no | Private bucket identifier | High (internal) | Yes |
| `storage_key` | text | no | Opaque private object path | High (internal) | Yes |
| `original_filename` | text | yes | Original display filename; sanitized, max 255; no path | Medium | Yes |
| `mime_type` | text | no | Validated MIME type | Low | Yes |
| `size_bytes` | bigint | no | Validated object size | Low | Yes |
| `sha256` | char(64) | no | Content hash; duplicate detection/audit | Medium | Yes |
| `page_count` | integer | yes | If parser provides; no OCR claim | Low | Yes |
| `upload_source` | enum | no | `customer_upload`, `staff_upload`, `qr_upload`, `import` | Low | Yes |
| `uploaded_by_actor_type` | enum | no | `customer`, `staff`, `worker`, `import` | Medium | Yes |
| `uploaded_by_customer_user_id` | uuid | yes | Auth subject/customer portal user; null for staff | High | Yes |
| `uploaded_by_member_id` | uuid | yes | Staff member; null for customer | High | Yes |
| `scan_status` | enum | no | Current cache: `pending`, `clean`, `suspicious`, `malicious`, `error` | Medium | No; derived from scans |
| `review_status` | enum | no | Current cache: `not_reviewed`, `under_review`, `approved`, `rejected`, `changes_requested` | Medium | No; derived from reviews |
| `verification_status` | enum | no | Current cache: `unverified`, `verified`, `rejected` | Medium | No; derived from reviews |
| `uploaded_at` | timestamptz | no | Upload completion time | Low | Yes |
| `available_at` | timestamptz | yes | Time validation + clean scan completed | Low | No; server-only |
| `expires_at` | timestamptz | yes | Optional document/evidence expiry | Medium | No; server-only |
| `created_at` | timestamptz | no | Row creation | Low | Yes |

Notes:

- **No separate `extension` column.** Extension is derived from the validated MIME type/original filename for storage/display; it is never trusted as a security control.
- `storage_bucket` and `storage_key` are internal and never returned to the browser.
- `sha256` is immutable for the object; duplicate hashes may be flagged, not silently deduplicated.
- Status caches are maintained transactionally from authoritative scan/review rows; they are not independent sources of truth.

### 3.3 `customer_document_scans` — malware/security scan history

| Column | Type | Null | Purpose | Sensitivity | Immutable |
|---|---|---|---|---|---|
| `id` | uuid | no | Scan ID | Low | Yes |
| `version_id` | uuid | no | Scanned version | Low | Yes |
| `document_id` | uuid | no | Parent document; denormalized | Low | Yes |
| `customer_id` | uuid | no | Owner; denormalized | High | Yes |
| `scanner` | text | no | Scanner/engine identifier | Medium (internal) | Yes |
| `verdict` | enum | no | `clean`, `suspicious`, `malicious`, `error` | High | Yes |
| `details_json` | jsonb | yes | Redacted scan details; no malicious payloads | High | Yes |
| `started_at` | timestamptz | yes | Scan start | Low | Yes |
| `finished_at` | timestamptz | yes | Scan completion | Low | Yes |
| `created_at` | timestamptz | no | Record creation | Low | Yes |

No customer-visible details beyond a safe status. Scanner vendor/engine details are staff/security-only.

### 3.4 `customer_document_reviews` — business review and verification history

| Column | Type | Null | Purpose | Sensitivity | Immutable |
|---|---|---|---|---|---|
| `id` | uuid | no | Review event ID | Low | Yes |
| `version_id` | uuid | no | Reviewed version | Low | Yes |
| `document_id` | uuid | no | Parent document | Low | Yes |
| `customer_id` | uuid | no | Owner; denormalized | High | Yes |
| `tenant_id` | uuid | yes | Staff tenant context; null for customer/system event | High | Yes |
| `shop_id` | uuid | yes | Staff shop context | High | Yes |
| `reviewer_member_id` | uuid | yes | Staff reviewer; null for system | High | Yes |
| `review_type` | enum | no | `verification` or `application_review` | Low | Yes |
| `status` | enum | no | `under_review`, `approved`, `rejected`, `changes_requested` | Medium | Yes |
| `customer_feedback` | text | yes | Safe customer-visible feedback | Medium | Yes |
| `internal_notes` | text | yes | Staff-only notes; never customer-visible | High | Yes |
| `created_at` | timestamptz | no | Event time | Low | Yes |

A review/verification does not edit document content. The current `review_status`/`verification_status` caches on the version are updated transactionally after the append-only event.

### 3.5 `customer_document_contexts` — tenant/shop/application use

| Column | Type | Null | Purpose | Sensitivity | Immutable |
|---|---|---|---|---|---|
| `id` | uuid | no | Context ID | Low | Yes |
| `document_id` | uuid | no | Document | Low | Yes |
| `customer_id` | uuid | no | Owner; denormalized | High | Yes |
| `tenant_id` | uuid | no | Tenant context | High | Yes |
| `shop_id` | uuid | yes | Shop context | High | Yes |
| `shop_customer_link_id` | uuid | yes | Tenant-scoped customer relationship | High | Yes |
| `application_id` | uuid | yes | Application use/origin; required for temporary docs | High | Yes |
| `context_type` | enum | no | `origin`, `application_use`, `granted_access` | Low | Yes |
| `created_at` | timestamptz | no | Context creation | Low | Yes |

This table is how tenant ID applies without making the customer-owned document tenant-owned. Staff access checks both context and grant/assignment.

### 3.6 Reused existing logical tables

- `legal_holds` (logical, not implemented): document or customer hold; blocks retention/purge; staff-only visibility.
- `audit_events` (logical, not implemented): append-only events for upload, scan, review, download, retention, deletion, and access denials. Do **not** create a duplicate document-event table unless the existing audit design cannot represent document targets.
- `customer_document_objects` (implemented): keep as the deletion/storage index until a replacement is reviewed; synchronize with new metadata.

---

## 4. Proposed ERD

```text
customer_identities 1 ─── * customer_documents
customer_documents 1 ─── * customer_document_versions
customer_document_versions 1 ─── * customer_document_scans
customer_document_versions 1 ─── * customer_document_reviews
customer_documents 1 ─── * customer_document_contexts
customer_document_contexts * ─── 1 organizations (tenant)
customer_document_contexts * ─── 1 shop_customer_links
customer_documents 1 ─── * legal_holds (existing logical)
audit_events (existing logical) ─── targets documents/versions

customer_document_objects (implemented)
  └── storage deletion projection; reconcile with customer_document_versions
```

The document and version records are customer-global. Tenant isolation is enforced through contexts and grants, not by copying documents per tenant.

---

## 5. Proposed lifecycle state machine

### 5.1 Security processing state (per version)

```text
pending_upload → uploaded → validating → scanning → available
                                             ↘ quarantined
```

- Only trusted API/worker transitions.
- No download or AI use before `available`.
- Rejected validation/scan → `quarantined`; a new upload is required.
- A quarantined version never becomes available without security review and a new version.

### 5.2 Business review state (per version)

```text
not_reviewed → under_review → approved
                         ↘ rejected
                         ↘ changes_requested → new version / re-review
```

- Business review and verification are separate from malware scanning.
- Only assigned/authorized staff can review; customer feedback is a separate safe field.
- Review does not prove malware safety and scan does not prove business approval.

### 5.3 Retention state (per document)

```text
active → archived → deletion_requested → deleted → purged
```

- Legal hold blocks deletion/purge.
- Only Owner/Admin/system retention jobs perform trusted transitions.
- Customer requests deletion through the existing customer deletion lifecycle.
- `archived → active` requires authorized restoration and audit.
- `deleted → purged` requires object cleanup and policy approval (U-07).

### 5.4 Access rule

A customer/staff download is allowed only when:

- the version `processing_status = 'available'`;
- latest scan verdict is clean;
- document retention is `active` or `archived`;
- the document is not revoked/deleted/purged;
- the caller passes customer-ownership or staff tenant/context/assignment/grant authorization;
- any legal-hold/download policy allows access.

---

## 6. Storage security proposal

### Bucket and path

- Private bucket only; no public bucket.
- Proposed path:

```text
customers/{customer_id}/documents/{document_id}/v{version_no}/{random}.{ext}
```

- No tenant, shop, application, email, name, or original filename in the path.
- The random suffix is opaque and generated server-side.
- The path is stored only in `storage_key` and never returned to the browser.
- Temporary application documents use a separate scope/bucket prefix and are never reusable.

### Access model

Recommended for the vault: **API-mediated signed URLs** after authorization. Do not grant direct browser Storage SELECT/INSERT for vault objects. The API:

1. validates the authenticated customer or staff assignment/grant;
2. validates version status and scan/review/retention;
3. issues a short-lived signed URL (recommended 60–300 seconds, U-19/U-07 dependent);
4. emits an audit event without logging the full URL or path.

Direct client upload can use a pre-authorized short-lived upload URL, but object confirmation and metadata creation remain server-controlled. Storage UPDATE/DELETE is denied to clients; server retention/deletion uses the Storage API.

### Validation and malware controls

- Size and MIME allowlists remain unresolved (U-19); proposed defaults must not be treated as approved.
- Validate magic bytes/signature, not just extension or declared Content-Type.
- Reject executable/HTML/SVG/archive/active-content formats unless separately approved.
- Bound PDF page counts and image dimensions to reduce parser/decompression bombs.
- Scan before `available`; scanner vendor unresolved (U-26).
- Quarantine failed objects in a service-only location; never serve quarantined objects.
- No overwrite: each upload gets a new version and random object key.
- No public URLs, no bucket listing, no storage-path disclosure.
- Import-by-URL (if ever added) requires SSRF allowlists, DNS/IP revalidation, redirect checks, egress firewall, and metadata endpoint blocking.
- Audit download/denial events; rate-limit signed URL issuance.

---

## 7. Proposed RLS policy matrix

| Table | SELECT | INSERT/UPDATE/DELETE |
|---|---|---|
| `customer_documents` | Customer own via `app.current_customer_id()`; staff via tenant/context assignment + active `ShopAccessGrant` purpose | None direct; creation/correction/retention through trusted RPC |
| `customer_document_versions` | Customer own via parent; staff via parent + context/grant; quarantine/scanning restricted | None direct; upload pipeline RPC/service only; status transitions server-only |
| `customer_document_scans` | Staff with grant/security need; customer sees only safe version scan status | None direct; scanner service only |
| `customer_document_reviews` | Staff assigned/authorized; customer sees only safe feedback/status via view/RPC | None direct; review RPC only |
| `customer_document_contexts` | Staff tenant/shop/assignment + grant; customer can see own document without internal context | None direct; server/RPC |
| `customer_document_objects` | Existing customer-own/select + service deletion | Existing service/deletion path only; no client mutation |
| `legal_holds` | Staff Owner/Admin; customer visibility unresolved | RPC only |
| Storage vault objects | No direct client SELECT; API signed URL | Signed upload initiation only; no client overwrite/delete |

All staff predicates must require tenant/shop context, active assignment/role, and active purpose-specific grant. A `customer_id` alone never authorizes. Cross-tenant/cross-shop access must fail closed and be audited.

### Storage policy matrix (proposal)

| Operation | Policy |
|---|---|
| SELECT/download | No direct client policy; API authorization + short-lived signed URL |
| INSERT/upload | Server-issued upload URL only; path prefix `customers/{current_customer}/documents/{document}/` for customer uploads; staff via API |
| UPDATE | Deny; new version required |
| DELETE | Deny to clients; retention/deletion service only |
| LIST | Deny; no bucket enumeration |
| Quarantine | Service/security only; no customer access |

---

## 8. Data dictionary changes

The proposed tables above are additive. Existing `customer_document_objects` remains a deletion projection, not the canonical metadata model.

Key vocabulary reconciliation:

| Existing vocabulary | Proposed treatment |
|---|---|
| `VaultDocument.status` `active/expired/superseded/revoked/purged` | Split: retention status on document, `valid_until` for expiry, `current_version_id` for supersession, `revoked_at` for revocation, `purged` retention state |
| `documents.retention_status` | Retain as document retention state |
| `document_versions.processing_status` | Retain per version |
| `scan_status` / `document_scans.verdict` | Keep scan history; keep current scan cache on version |
| `review_status` / `verification_status` | Current cache on version; history in `customer_document_reviews` |
| `documents.tenant_id` | Replace with `customer_document_contexts.tenant_id`; document remains customer-owned |
| Shared contract categories (`passport`, `id_card`, `proof_of_address`, `other`) | Treat as `doc_type`; add broad `category` for UI organization |
| UI categories (`identity`, `education`, etc.) | Broad `category`; not proof of review or validity |

This requires an explicit architecture decision before migration; it is not approved by this document.

---

## 9. Migration dependency map and compatibility plan

### Dependencies

1. Existing `customer_identities`, `customer_auth_identities`, `shop_customer_links`, `shop_access_grants`.
2. Existing `customer_document_objects` deletion index and deletion worker.
3. Staff/organization/member/assignment tables must exist before staff RLS contexts/reviews can be enforced.
4. `legal_holds` and `audit_events` logical tables must be implemented before retention/audit claims.
5. Scanner vendor (U-26), file limits (U-19), retention (U-07), customer upload permission (U-28), and audit integrity (U-29) must be decided before production execution.

### Proposed additive migration order (not created)

1. Customer-global document, version, context tables.
2. Scan and review history tables.
3. Safe customer/staff RPCs for creation, upload completion, review, retention.
4. RLS policies and composite FKs.
5. Private bucket and service-only Storage policies.
6. Deletion-index synchronization/reconciliation.
7. Backfill/mapping from existing `customer_document_objects` for provable fields only.

### Backward compatibility

- Do not drop or rename `customer_document_objects`.
- Keep Task 10 read-only API as a fallback while new metadata is unavailable.
- Backfill only `customer_id`, bucket, storage key, and creation date where provable. Do not invent name, category, MIME, status, or review state.
- Unmapped legacy rows must show “metadata unavailable,” not fabricated values.
- Deletion worker must remove both old index rows and new metadata/version objects; reconcile counts.
- Rollback: new tables/policies can be disabled without deleting the existing deletion index; no destructive migration is proposed.

### Migration risks

- The logical tenant-owned `documents` model conflicts with the customer-global shared contract/deletion index.
- Organizations, members, assignments, legal holds, and audit tables are not all implemented locally; staff RLS cannot be safely completed until they are.
- Existing index rows cannot supply names/categories/statuses; a migration must leave them unknown.
- Storage paths in the existing index may not match the proposed path convention; reconciliation is required before any policy change.
- No migration should be applied to hosted Supabase without separate approval.

---

## 10. Unresolved decisions (not approved)

| ID | Decision | Options | Advantages / disadvantages | Security and operational implications | Recommendation | Owner |
|---|---|---|---|---|---|---|
| U-07 | Retention, legal hold, deletion, backup windows | Per-document/per-customer; 30/90/365 days; legal hold | Per-document is precise but complex; per-customer is simpler but may over-retain; legal hold is necessary but operationally heavy | Longer retention increases exposure/cost; shorter retention risks legal/dispute needs; backup deletion is provider-limited | Tiered configurable policy with legal hold, explicit periods, and documented backup limits (recommendation only) | Legal + product |
| U-19 | Allowed file types and max sizes | PDF/JPEG/PNG; 10/20/50 MB; WebP? | Narrow allowlist reduces parser attack surface; larger files improve UX but cost/scan time; WebP support adds decoder risk | MIME/signature validation, decompression bombs, storage cost, signed URL abuse | PDF/JPEG/PNG, conservative per-file limit, per-customer quota, magic-byte checks; exact values need approval | Security + product |
| U-26 | Malware scanner vendor | Cloud scanner vs self-hosted | Cloud reduces operations but adds data transfer/DPA; self-hosted controls data but adds patching/availability burden | Scan-before-available is mandatory; scanner outage must quarantine, not publish | Prefer a reviewed scanner with private processing, quarantine, retry, and no document retention by vendor (recommendation only) | Security |
| U-28 | Customer self-upload permission | Allowed vs staff-only | Self-upload improves UX but expands attack surface and consent/completeness risk; staff-only is safer but operationally slower | Requires auth, consent, scanning, quotas, rate limits, and customer-visible status | Allow only authenticated own-customer uploads with scan/review gates if approved; default deny until approved | Product |
| U-29 | Audit hash chain/WORM | Hash chain, WORM, neither | Hash chain detects tampering; WORM adds cost/complexity; neither is weaker | Audit integrity evidence, retention, legal discovery | Append-only DB plus optional hash chain first; WORM only after legal/security review | Security + legal |

No row in this table changes the status of any unresolved decision.

---

## 11. Security analysis summary

- **Cross-customer/cross-tenant leakage:** prevented by customer-derived identity, context/grant checks, no client-supplied IDs, no public storage, and API-only signed URLs.
- **Malicious uploads:** private quarantine, magic-byte/MIME/size checks, parser sandboxing, scan-before-available, no active-content formats unless approved.
- **Path disclosure:** storage keys never returned; random opaque paths; no bucket listing/public URLs.
- **Signed URL leakage:** short TTL, no logging of full URLs, rate limits, audit, session binding where possible.
- **Overwrite/tampering:** immutable versions, unique paths, no client update/delete.
- **Deletion:** existing seven-day customer deletion lifecycle and storage cleanup must include new metadata/version objects; legal hold blocks purge.
- **SSRF/import:** no URL ingestion is authorized in this task; future import requires allowlists and egress controls.
- **Staff access:** tenant + shop + assignment + purpose-specific grant; no Customer ID-only authorization.
- **Audit:** every upload, scan, review, download, denial, retention, and deletion event is append-only.

---

## 12. Design verification against current repository

- The current implemented table cannot populate the proposed fields; no UI may claim names/categories/statuses from it.
- The existing Task 10 API correctly selects only `id` and `created_at`; it remains read-only.
- Existing RLS tests verify customer-owned profile/document-index isolation and pending-deletion blocking; they do not verify the proposed tables because those tables do not exist.
- The shared document contract and logical tenant-owned ERD conflict; the migration requires an explicit architecture decision.
- Customer deletion must be updated to include new version/object metadata before any production migration.
- No upload, download, signed URL, scanner, retention job, or new API is implemented.

---

## 13. Recommended next task

Before Task 12 implementation, obtain human decisions for U-07, U-19, U-26, U-28, and U-29, approve or reject the customer-global vs tenant-owned document model, and implement the missing staff/tenant/legal-hold/audit prerequisites. Then create the additive metadata migration and its RLS/storage tests. Do not implement uploads/downloads before those approvals.
