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
| Legal hold during deletion | Stays `deletion_requested` pending decision | A legal hold must not override the approved seven-day deletion without explicit legal review and owner approval |

Every transition is audited with actor, before/after state, and reason.

## 3. Upload pipeline

1. **Authorize request:** API checks authenticated owner, tenant/shop context, role/assignment, customer grant, and storage quota. Vault documents are customer-owned (A-27).
2. **Create document/version:** `customer_documents.retention_status='active'`, `customer_document_versions.processing_status='pending_upload'`; generate a customer-scoped path (final path requires D-08 approval; the old tenant-prefixed path reflects pre-approval tenant ownership); short TTL.
3. **Receive object:** client uploads directly to the private bucket; API is notified and sets `uploaded`.
4. **Validate metadata:** set `validating`; check size, MIME allowlist, extension, magic bytes; reject mismatches → `quarantined`.
5. **Scan:** set `scanning`; malware/AV; PDFs checked for active content where feasible; parsing in a sandbox; failure → `quarantined`.
6. **Hash:** compute SHA-256; store immutable version row.
7. **Publish:** set `available` only after clean validation and scan.
8. **Audit:** upload, state transitions, scan result, download, delete.

No document is used by AI or submission while `pending_upload`, `uploaded`, `validating`, `scanning`, or `quarantined`.

## 4. Validation rules (approved limits and remaining details)

| Rule | Value | Status |
|---|---|---|
| Max PDF size | 50 MB | **Approved 2026-12-14** |
| Max image size | 30 MB | **Approved 2026-12-14** |
| Allowed image formats | JPEG/PNG/WebP/other | Unresolved (U-19R) |
| Max files per customer | 100 (proposal) | Unresolved (U-19R) |
| PDF page limit | 50 pages (proposal) | Unresolved (U-19R) |
| Image pixel limit | 25 MP (proposal) | Unresolved (U-19R) |
| PDF active content | Reject or strip JavaScript/embedded files | Approved requirement; mechanics pending |
| Archive files | Reject ZIP/RAR in MVP | Approved direction; exact allowlist unresolved |
| Magic-byte check | Required; never trust browser MIME/extension | **Approved 2026-12-14** |
| Filename normalization | Required; never use as storage key | **Approved 2026-12-14** |
| Malware scan | Required before availability; fail closed | **Approved 2026-12-14** |
| Image dimensions / PDF structure | Server-side secure processing | **Approved 2026-12-14** |
| OCR | Only after `ai_extraction` consent | Proposed/future (D-12) |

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

- Customer account deletion: all account-associated personal data, profile, document metadata, versions, and stored objects deleted within a **maximum of 7 days**, earlier when possible (approved 2026-12-14). Access is revoked immediately.
- Active-document retention beyond deletion is not automatically approved; organization default/per-document retention remains a policy decision.
- Retention countdown begins at upload or customer closure, depending on policy.
- Archived documents remain readable only to authorized roles.
- Retention jobs are idempotent and audited; failed jobs retry and never report completion.
- A legal hold must not silently override the approved seven-day deletion; any conflict requires legal review and owner approval.
- Backup retention may outlive primary deletion; this must be disclosed honestly. Physical backup erasure is provider-controlled and not guaranteed.

## 8. Legal hold

- Owner/Admin can place a hold with a reason once a legal-hold policy is approved.
- Hold applies to a customer or a specific document.
- While active, normal retention jobs must not purge content.
- **Conflict rule:** the owner-approved seven-day account deletion requirement has no legal-hold override. A hold that would prevent required deletion must be escalated for legal/owner review; it must not be applied silently.
- Release requires Owner/Admin, reason, and audit.
- Hold status is visible to authorized staff; customer disclosure rules unresolved.

## 9. Deletion and purge

1. Request deletion (customer via portal; organization executes under policy) → access blocked immediately.
2. Begin deletion processing immediately; seven days is a maximum, not a waiting period.
3. Check for a verified legal conflict; a legal hold cannot silently override the approved deletion deadline.
4. Delete document objects, metadata, and versions; hide from normal lists and block downloads.
5. Retry failed steps and monitor; never mark complete while any target is pending.
6. Verify database and storage deletion; retain only minimal tombstone/audit evidence.
7. Backup copies expire per the provider's actual policy; do not claim immediate backup erasure.

Operators cannot delete documents. Customers can request deletion; the organization executes it under the approved seven-day requirement.

## 10. Export

- Customer data export includes document metadata and, where lawful, file copies.
- Export authorization: Owner/Admin; customer own.
- Export is audited; large exports rate-limited.
- Export format and encryption are unresolved (U-10).

## 11. Backup and recovery

- Document objects and metadata must be recoverable per an approved RPO/RTO; restore behavior is not yet approved.
- Restore tests must verify object/metadata consistency and access policies.
- Restored data must not bypass the approved deletion requirement or a properly approved legal-hold policy.
- Deletion propagation to backups must be documented honestly and is provider-controlled.

## 12. Incidents

| Incident | Response |
|---|---|
| Malware detected | Quarantine, block access, notify security, preserve evidence |
| Suspected document leak | Revoke signed URLs/sessions, audit access, notify per policy |
| Storage misconfiguration | Disable bucket access, rotate keys, audit objects |
| Accidental deletion | Restore from backup if within policy; audit |
| Cross-tenant path attempt | Deny, alert, investigate |

## 13. Unresolved

- U-10 export formats.
- U-19R remaining details: exact image formats, quota, PDF page limit, image pixel limit.
- D-07 staff authorization (roles, assignment, per-application grant).
- D-08 storage architecture (bucket, path, signed URLs, quarantine).
- D-09 category/type/status vocabulary.
- Legal-hold policy and its interaction with the approved seven-day deletion.
- Organization deletion versus customer-owned vault retention.
- OCR and document classification scope (D-12/U-02).
- Customer visibility of legal holds.

Approved decisions are recorded in `../architecture/customer-document-vault-owner-decisions.md`; this list must not be read as reopening them.

## 14. No implementation claim

No customer Document Vault bucket, document upload endpoint, malware scanner, retention job, or production signed-URL route exists. A separate private `customer-avatars` bucket and a signed-URL **authorization service** exist for the WIP customer portal; they do not implement the Document Vault. This document remains a design specification for the Vault.
