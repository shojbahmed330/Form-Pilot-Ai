# Customer Document Vault — Security Model

**Status:** Proposed security model. No control in this document is implemented by Task 13.
**Date:** 2026-12-14
**Baseline:** `892e8f0eabe94c61a77553004447e6bda418a248`
**Related:** [`customer-document-vault-decision-proposals.md`](customer-document-vault-decision-proposals.md), [`customer-document-vault-metadata.md`](customer-document-vault-metadata.md), [`../phase-0/threat-model.md`](../phase-0/threat-model.md)

> Customer-global ownership was **approved as A-27 on 2026-12-14**; the tenant/shop/application context and per-application authorization rules in this model follow that approval. Staff-authorization (D-07) and storage (D-08) mechanics remain proposed and unapproved.

---

## 1. Assets and trust boundaries

Critical assets:

- Customer identity and profile data.
- Document content (identity documents, proofs, evidence).
- Document metadata (names, categories, statuses, review feedback).
- Tenant/shop/application associations and grants.
- Scan verdicts and quarantine evidence.
- Audit records.
- Signed URLs and upload authorizations.

Trust boundaries:

1. Customer browser → API.
2. Staff browser → API.
3. API → PostgreSQL/RLS.
4. API → private Storage.
5. API/worker → scanner/quarantine.
6. Worker → API/job state (job-token scoped).
7. Support/operators → audit/security tooling.

No browser is trusted to supply a customer ID, tenant ID, role, grant, storage path, scan verdict, or review status.

---

## 2. Identity and authorization

### Actors

| Actor | Identity | Allowed scope |
|---|---|---|
| Customer | Authenticated Supabase Auth subject mapped to permanent customer | Own profile/documents/contexts; no staff notes or other customers |
| Owner/Admin | Organization member | Tenant-wide staff operations within membership and policy |
| Operator | Organization member + assignment | Assigned customers; document read/write per purpose grant |
| Reviewer | Organization member + assignment | Assigned customers; read/review; no content edit |
| Worker | Job token/lease | Job-scoped version/object only; no broad DB credential |
| System | Service role/retention/scanner | Explicit server process; audited; never browser-exposed |

### Authorization rule

Staff document access requires **all** of:

1. authenticated staff identity and active organization membership;
2. tenant/shop context matching the document context;
3. active assignment where the role requires it;
4. active purpose-specific `ShopAccessGrant` (`documents.read` or `documents.write`);
5. document/version in an allowed processing/retention state;
6. no revocation/legal restriction.

Customer document access requires:

1. authenticated customer identity;
2. `customer_documents.customer_id = app.current_customer_id()`;
3. no pending deletion restriction;
4. document/version not deleted/purged;
5. allowed state for the requested operation.

A Customer ID alone must never authorize staff access. Tenant membership alone must never authorize cross-customer document access.

### Prerequisite finding

The current local migration set does **not** contain organization/member/assignment/legal-hold/audit tables. The full staff authorization model is therefore not implementable yet. Customer-owned document-index RLS exists and has been tested; staff document RLS remains logical.

---

## 3. Proposed RLS matrix

| Table | Customer SELECT | Staff SELECT | Client writes |
|---|---|---|---|
| `customer_documents` | Own via `app.current_customer_id()` | Context + assignment + grant | None; trusted RPC only |
| `customer_document_versions` | Own via parent | Parent + context + grant | None; upload/scan/review pipeline only |
| `customer_document_scans` | No direct table read; safe `scan_status` on version | Security/authorized staff with grant | None; scanner service only |
| `customer_document_reviews` | Safe status/feedback via view/RPC; no internal notes | Assigned reviewer + grant | None; review RPC only |
| `customer_document_contexts` | Own document association may be resolved via safe API | Tenant/shop/assignment + grant | None; server/RPC only |
| `customer_document_objects` | Existing own-row select | Existing deletion/admin policy | None; deletion service only |
| `legal_holds` | Visibility unresolved | Owner/Admin/legal only | RPC only |
| `audit_events` | No direct read | Restricted security/audit roles | Append-only server; no client updates/deletes |

RLS rules must use `EXISTS`/security-definer helpers with fixed `search_path`; no user-controlled tenant/customer parameters. Composite FKs must include customer/tenant IDs to prevent cross-owner references.

---

## 4. Storage security

### Bucket model

- Private bucket only; no public bucket.
- No client bucket listing.
- No raw Storage path returned to customers.
- Quarantine area is service/security-only.
- No overwrite; every upload creates a new immutable version and object key.

### Path convention

```text
customers/{customer_id}/documents/{document_id}/v{version_no}/{random}.{ext}
```

No tenant, shop, application, email, name, or original filename in the path. The random suffix is server-generated and opaque.

### Upload flow

1. Authenticated customer/staff calls API.
2. API checks ownership/context/grant, quota, file policy, and pending-deletion state.
3. API creates a pending document/version and issues a short-lived signed upload URL.
4. Client uploads directly to the private bucket.
5. API/service confirms object existence and validates size/MIME/magic bytes.
6. Scanner scans; clean versions become available; failures quarantine.
7. Version metadata, hash, actor, and audit event are committed transactionally where possible.

No client-selected bucket, path, MIME, scan status, or actor identity is trusted.

### Download flow

- No direct client Storage SELECT for vault objects.
- API checks customer ownership or staff context + grant, version `available`, clean scan, retention, legal hold, and rate limit.
- API returns a 60–300 second signed URL.
- URL/path is not logged in full; issuance and denial are audited.
- Signed URLs are not permanent and are not placed in notifications/emails unless separately approved.

### Deletion consistency

- Deletion service uses Storage API, not direct `storage.objects` writes.
- Deletion outbox/work items track each object; completion requires all targets deleted and verified.
- New metadata/version rows must be included in customer deletion cleanup.
- Reconciliation detects orphan objects (in bucket, no metadata) and orphan metadata (row, no object).
- Backup deletion remains provider-controlled and unguaranteed unless verified.

---

## 5. Upload validation pipeline

All validation happens server-side before availability:

1. **Policy gate:** owner/staff context, quota, allowed scope, rate limit.
2. **Size gate:** PDF ≤ 50 MB and images ≤ 30 MB (approved 2026-12-14); enforce server-side.
3. **Filename normalization:** remove path separators/control characters; limit 255 chars; display-safe; never use as storage key.
4. **MIME/extension gate:** exact format allowlist remains unresolved (U-19R); declared MIME/extension must be consistent and verified by magic bytes.
5. **Magic-byte gate:** detect actual file signature; reject mismatch.
6. **Parser gate:** isolated worker with time/memory limits; PDF page count; active-content rejection; image dimensions; decompression-bomb limits.
7. **Archive/executable rejection:** ZIP/RAR/HTML/SVG/executables rejected in MVP.
8. **Malware scan:** no `available` status before clean verdict.
9. **Hash:** SHA-256; duplicate flag; no silent dedupe.
10. **Quarantine:** malformed/malicious/error results never served.

Failures are audited with safe reasons. Customers see status, not scanner details.

---

## 6. Malware scanning and quarantine

- Scanner must not share the application database/service-role key.
- Scanner worker has bounded resources and no external egress unless required by approved signature updates.
- Clean verdict → available only after all validation; suspicious/malicious/error → quarantined.
- Scanner outage blocks availability; never fail open.
- Quarantine access is service/security-only; evidence retention per U-07/U-26.
- False-positive handling requires an authorized review path; no customer self-release.
- Vendor choice is approved: self-hosted ClamAV for MVP with a managed-scanner upgrade path requiring separate approval.

---

## 7. Audit model

### Proposed event schema

| Field | Purpose |
|---|---|
| `id` | Event ID |
| `tenant_id` | Staff/system tenant context; nullable for customer-only events |
| `customer_id` | Customer context; never used alone for authorization |
| `actor_type` | customer/staff/worker/system |
| `actor_id` | Auth subject/member/worker ID; never a raw secret |
| `action` | Stable action key (upload, scan, review, download, delete) |
| `target_type` / `target_id` | Document/version/scan/review/context |
| `outcome` | allowed/denied/error |
| `metadata_json` | Redacted context; no content/paths/secrets |
| `before_state_hash` / `after_state_hash` | Optional state integrity |
| `prev_hash` / `event_hash` | SHA-256 hash chain for MVP |
| `created_at` | Server timestamp |

- Append-only; no update/delete grants.
- Integrity verification job checks the chain and alerts on breaks.
- Hash chain is **not** tamper-proof against DB administrators; do not claim WORM.
- Critical action audit failure should block or alert based on action severity.
- Audit read access is restricted; customers see only safe status history, not internal notes.

---

## 8. Deletion, retention, and legal hold

- Customer deletion immediately blocks access through existing RLS/deletion policy.
- Document metadata, versions, and Storage objects are deletion targets; existing seven-day deadline applies.
- Legal hold blocks soft/hard delete and purge until released by authorized owner/legal.
- Organization deletion removes contexts/grants; customer-owned documents remain with the customer unless policy/customer deletion says otherwise.
- Failed jobs retry and remain incomplete; no false completion.
- Tombstone/audit retains only minimal hash/evidence after purge.
- Backup expiry is provider-controlled and must be documented honestly.

---

## 9. Threat mapping

| Threat | Control |
|---|---|
| Cross-customer/cross-tenant document read | Customer-derived RLS, contexts, grants, composite FKs |
| Public bucket/guessable path | Private bucket, opaque paths, no listing, API signing |
| Signed URL leakage | Short TTL, no full URL logs, rate limits, audit |
| Malicious upload/parser exploit | Size/MIME/magic-byte/parser limits, isolated worker, scanner, quarantine |
| Malware scanner outage | Fail closed, retry, quarantine |
| Overwrite/tampering | Immutable versions, unique keys, deny client update/delete |
| Deletion inconsistency | Outbox, Storage API cleanup, reconciliation, verification |
| SSRF via import | No URL import authorized; future allowlist/DNS/egress controls |
| Insider bulk export | Permissions, rate limits, audit, DLP/alerting proposal |
| Audit tampering | Append-only + hash chain; WORM future |
| AI prompt injection/exfiltration | No AI/OCR in MVP; future consent/provider/review boundary |

---

## 10. Non-implementation statement

No control described here is implemented by Task 13. No bucket, RLS policy, scanner, upload/download route, signed URL, retention job, or legal-hold workflow was created or modified. Existing customer document-index RLS remains the only implemented document access control.
