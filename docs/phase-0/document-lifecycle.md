# FormPilot AI — Document Lifecycle

**Status:** Proposed; Gate 5A document contracts implemented locally
**Version:** 1.1
**Last updated:** 2026-12-13
**Related:** ADR-006, `consent-and-privacy.md`, `threat-model.md`, [`../architecture/customer-document-vault-metadata.md`](../architecture/customer-document-vault-metadata.md)
**Implementation state:** Domain contracts implemented locally; customer avatar bucket and signed-URL authorization service exist for the WIP portal. Customer Document Vault storage, scanning, retention jobs, and database persistence are not implemented.

---

## 1. Scope

This document covers customer documents stored in the Document Vault: identity documents, proofs, supporting evidence, consent evidence, and submission evidence. It does not cover application exports (separate format decision).

> **Gate 5A vault overlay:** Vault documents are customer-owned reusable metadata. Application-temporary files are a separate scope and are never reusable. A shop can see or reuse a vault document only through an active, purpose-specific `ShopAccessGrant`; a `CustomerId` alone is not authorization. Shared contracts: `packages/shared/src/document-vault.ts`, `packages/shared/src/document-reuse.ts`, and `packages/shared/src/shop-authorization.ts`.

## 2. Lifecycle states

The lifecycle has **two independent dimensions**. Do not collapse them into one enum.

### 2.1 Version processing state

Every uploaded object is a `document_versions` row with `processing_status`:

```text
pending_upload → uploaded → validating → scanning → available
                                                   ↘ quarantined
```

| State | Meaning | Download allowed? |
|---|---|---|
| `pending_upload` | Signed upload path issued; no object confirmed | No |
| `uploaded` | Object received; metadata not yet validated | No |
| `validating` | MIME/size/magic-byte checks | No |
| `scanning` | Malware scan running | No |
| `available` | Validation and scan clean; usable | Yes |
| `quarantined` | Validation or scan failed | No; security review only |

Allowed transitions: `pending_upload → uploaded → validating → scanning → available | quarantined`. A failed validation moves to `quarantined`; a failed scan moves to `quarantined`. No transition from `quarantined` to `available` without a new upload/version and security approval. `available` is terminal for that version.

### 2.2 Document retention state

The logical `documents` row has `retention_status`:

```text
active → archived → deletion_requested → deleted → purged
```

| State | Meaning | Notes |
|---|---|---|
| `active` | Normal use | Versions follow processing state |
| `archived` | Read-only retention | No new versions; downloads per policy |
| `deletion_requested` | Deletion approved, awaiting retention/purge | Legal hold blocks |
| `deleted` | Soft-deleted; hidden | Metadata/audit retained |
| `purged` | Object removed; tombstone retained | Irreversible |

Allowed transitions: `active → archived → deletion_requested → deleted → purged`. `archived → active` is allowed only by Owner/Admin restoration with audit. `deletion_requested → active` is allowed only if deletion is cancelled before purge. Legal hold blocks `deletion_requested → deleted` and `deleted → purged`.

### 2.3 Combined access rule

A version is downloadable only when:

- `document_versions.processing_status = 'available'`, and
- `documents.retention_status IN ('active','archived')`, and
- the caller passes per-request authorization.

A document cannot be used by AI or submission unless its selected version is `available` and the document is not `deleted`/`purged`.

### 3.1 Failure handling

| Failure | Result | Recovery |
|---|---|---|
| Signed URL expires before upload | No object confirmed | Re-request upload; no version row remains `pending_upload` beyond TTL |
| Object size/MIME/magic-byte mismatch | `quarantined` | Upload a new version; security review |
| Malware scanner error | `quarantined` | Retry scan with backoff; do not serve |
| Malware detected | `quarantined` | Preserve evidence; notify security; delete per policy |
| Scan clean but metadata inconsistent | `quarantined` | Correct metadata or re-upload |
| Duplicate hash | Version still recorded; flagged | Do not silently deduplicate |
| Legal hold during deletion | Stays `deletion_requested` | Release hold only with authorization |

Every transition is audited with actor, before/after state, and reason.

## 3. Upload pipeline

1. **Authorize request:** API checks tenant, role, assignment, customer, and storage quota.
2. **Create document/version:** `documents.retention_status='active'`, `document_versions.processing_status='pending_upload'`; generate path `tenants/{tenant}/customers/{customer}/documents/{document}/v{n}/{random}.{ext}`; short TTL.
3. **Receive object:** client uploads directly to the private bucket; API is notified and sets `uploaded`.
4. **Validate metadata:** set `validating`; check size, MIME allowlist, extension, magic bytes; reject mismatches → `quarantined`.
5. **Scan:** set `scanning`; malware/AV; PDFs checked for active content where feasible; parsing in a sandbox; failure → `quarantined`.
6. **Hash:** compute SHA-256; store immutable version row.
7. **Publish:** set `available` only after clean validation and scan.
8. **Audit:** upload, state transitions, scan result, download, delete.

No document is used by AI or submission while `pending_upload`, `uploaded`, `validating`, `scanning`, or `quarantined`.

## 4. Validation rules (values unresolved)

| Rule | Proposed default | Status |
|---|---|---|
| Allowed MIME | PDF, JPEG, PNG, WEBP; others denied | Proposed |
| Max size per file | 20 MB | Proposed |
| Max files per customer | 100 | Proposed |
| PDF active content | Reject or strip JavaScript/embedded files | Proposed |
| Archive files | Reject ZIP/RAR in MVP | Proposed |
| Magic-byte check | Required | Approved architecture |
| Malware scan | Required before availability | Approved architecture |
| Image dimensions | Bound to prevent decompression bombs | Proposed |
| OCR | Only after `ai_extraction` consent | Proposed |

## 5. Immutable versions

- A document is a logical container; each upload creates a new `document_versions` row.
- `version_no` increments; no update/overwrite.
- SHA-256 identifies content; duplicate hash may be flagged but not silently deduplicated.
- Previous versions remain accessible per retention/audit.
- Deleting a document does not erase version history until purge policy allows.
- Restoring a version creates a new version referencing the old object; it does not mutate history.

## 6. Access control

| Actor | Access |
|---|---|
| Owner/Admin | All tenant documents |
| Assigned Operator | Assigned customer's documents |
| Assigned Reviewer | Assigned customer's documents, read-only |
| Customer | Own documents; upload/read; no staff notes |
| Worker | Job-scoped document version only |
| Support/system | Explicit, audited break-glass (not MVP) |

Access rules:
- Every download requires a fresh authorization check and a short-lived signed URL.
- Signed URLs are not logged in full; referrer leakage is minimized.
- List operations never expose unassigned customers.
- Downloads and failed attempts emit audit events.

## 7. Retention

- Organization default retention and per-document overrides (U-07).
- Retention countdown begins at upload or customer closure, depending on policy.
- Archived documents remain readable only to authorized roles.
- Retention jobs are idempotent and audited.
- Legal hold overrides deletion until released by an authorized Owner/Admin.
- Backup retention may outlive primary deletion; this must be disclosed.

## 8. Legal hold

- Owner/Admin can place a hold with a reason.
- Hold applies to a customer or a specific document.
- While active: no hard delete, no purge, no retention job deletion.
- Release requires Owner/Admin, reason, and audit.
- Hold status is visible to authorized staff; customer disclosure rules unresolved.

## 9. Deletion and purge

1. Request deletion (Owner/Admin for staff; customer request via portal) → `deletion_requested`.
2. Check legal hold and retention obligations; hold blocks progress.
3. Soft delete: `retention_status='deleted'`, `deleted_at`, hide from normal lists, block downloads.
4. Retain metadata/audit for the required period.
5. Hard delete: remove storage object, purge sensitive metadata, set `purged`, retain minimal tombstone/audit.
6. Verify deletion; record evidence.
7. Backup copies expire per backup policy.

Operators cannot delete documents. Customers can request deletion; the organization executes it under policy.

## 10. Export

- Customer data export includes document metadata and, where lawful, file copies.
- Export authorization: Owner/Admin; customer own.
- Export is audited; large exports rate-limited.
- Export format and encryption are unresolved (U-10).

## 11. Backup and recovery

- Document objects and metadata must be recoverable per RPO/RTO (U-07).
- Restore tests must verify object/metadata consistency and access policies.
- Restored data must not bypass retention or legal hold.
- Deletion propagation to backups must be documented.

## 12. Incidents

| Incident | Response |
|---|---|
| Malware detected | Quarantine, block access, notify security, preserve evidence |
| Suspected document leak | Revoke signed URLs/sessions, audit access, notify per policy |
| Storage misconfiguration | Disable bucket access, rotate keys, audit objects |
| Accidental deletion | Restore from backup if within policy; audit |
| Cross-tenant path attempt | Deny, alert, investigate |

## 13. Unresolved

- U-07 retention, legal hold authority, deletion/backup windows.
- U-10 export formats.
- U-19 file types/size limits.
- Malware scanner vendor.
- OCR and document classification scope.
- Customer visibility of legal holds.

## 14. No implementation claim

No customer Document Vault bucket, document upload endpoint, malware scanner, retention job, or production signed-URL route exists. A separate private `customer-avatars` bucket and a signed-URL **authorization service** exist for the WIP customer portal; they do not implement the Document Vault. This document remains a design specification for the Vault.
