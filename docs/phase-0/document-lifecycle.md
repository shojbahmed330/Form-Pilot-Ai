# FormPilot AI — Document Lifecycle

**Status:** Proposed
**Version:** 1.0
**Last updated:** 2026-12-12
**Related:** ADR-006, `consent-and-privacy.md`, `threat-model.md`
**Implementation state:** Not implemented.

---

## 1. Scope

This document covers customer documents stored in the Document Vault: identity documents, proofs, supporting evidence, consent evidence, and submission evidence. It does not cover application exports (separate format decision).

## 2. Lifecycle states

```text
requested_upload → uploaded → validating → scanning
      → available
      → quarantined (validation/scan failure)
      → archived (retention)
      → deletion_requested → deleted (soft) → purged (hard)
```

| State | Meaning | Access |
|---|---|---|
| `requested_upload` | Signed upload path issued | Uploader only |
| `uploaded` | Object received, metadata pending | Owner/Admin/assigned staff; customer owns |
| `validating` | MIME/size/magic-byte checks | Same |
| `scanning` | Malware scan running | Metadata only; download blocked |
| `available` | Scan clean; usable | Authorized users |
| `quarantined` | Failed validation/scan | Owner/Admin + security only |
| `archived` | Retention/archival | Read-only authorized |
| `deletion_requested` | Deletion pending | Owner/Admin |
| `deleted` | Soft-deleted; hidden | Owner/Admin; audit retained |
| `purged` | Object removed; metadata tombstone | Audit reference only |

## 3. Upload pipeline

1. **Authorize request:** API checks tenant, role, assignment, customer, and storage quota.
2. **Issue signed upload:** server generates path `tenants/{tenant}/customers/{customer}/documents/{document}/v{n}/{random}.{ext}`; short TTL.
3. **Receive object:** client uploads directly to the private bucket; API is notified.
4. **Validate metadata:** expected size, MIME allowlist, extension, magic bytes; reject mismatches.
5. **Scan:** malware/AV; PDFs checked for active content where feasible; parsing in a sandbox.
6. **Hash:** compute SHA-256; store immutable version row.
7. **Publish:** set `available` only after clean scan.
8. **Audit:** upload, scan result, download, delete.

No document is used by AI or submission while `scanning` or `quarantined`.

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

1. Request deletion (Owner/Admin for staff; customer request via portal).
2. Check legal hold and retention obligations.
3. Soft delete: `deleted_at`, hide from normal lists, block downloads.
4. Retain metadata/audit for the required period.
5. Hard delete: remove storage object, purge sensitive metadata, retain minimal tombstone/audit.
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

No bucket, upload endpoint, scanner, retention job, or signed URL exists. This is a design specification only.
