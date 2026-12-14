# FormPilot AI — Database ERD

**Status:** Proposed logical model; Phase 2 Task 2.1 and deletion lifecycle applied to a disposable local Supabase/PostgreSQL stack
**Version:** 1.4
**Last updated:** 2026-12-14
**Related:** `database-data-dictionary.md`, `rls-policy-matrix.md`, `tenant-model.md`, `customer-identity-profile-schema.md`, `customer-account-deletion.md`
**Implementation state:** Local migrations for the Task 2.1 identity/profile slice and the customer deletion lifecycle (`customer_deletion_requests`, `customer_deletion_jobs`, `customer_deletion_steps`, `customer_deletion_storage_targets`, `customer_deletion_tombstones`, `customer_deletion_audit`, `customer_document_objects`, `customer_auth_identities`) applied successfully to local PostgreSQL 17.12. Hosted Supabase remains untouched. The rest of this ERD remains logical design only.

> **Permanent-identity overlay:** a global `customer_identities` row is shop-independent; `shop_customer_links` remains the tenant/shop-scoped relationship. A Customer ID is never authorization. See `customer-identity-profile-schema.md`.
>
> **Approved ownership overlay (2026-12-14):** the owner approved one global customer identity that owns the personal profile and the global document vault (A-27). Tenant/shop/application associations are **contexts**, not document ownership. The rows below for tenant-owned `documents` (and the `customers` ownership model) are the pre-approval logical design and are superseded for vault documents by customer-owned `customer_documents`/versions plus contexts. See `../architecture/customer-identity-vault-reconciliation.md` and `../architecture/customer-document-vault-owner-decisions.md`. Staff authorization (D-07) and storage (D-08) remain unapproved.
>
> **Deletion overlay:** a deletion request immediately blocks all authenticated customer/profile access through RLS. Finalization clears the raw Customer ID from the request, removes job/step/target rows, and stores only a keyed hash in the tombstone. See `customer-account-deletion.md`.
>
> **Product scope correction:** `form_*` entities represent captured field mappings for existing external websites, not a user-facing form builder. Every external application snapshot requires an enabled integration. See `product-scope-correction.md`.

---

## 1. Conventions

- UUID primary keys; `timestamptz`; `created_at` and `updated_at`.
- `tenant_id` on every tenant-owned table, referencing `organizations(id)`.
- Composite foreign keys include `tenant_id` to prevent cross-tenant references.
- Immutable tables: `document_versions`, `application_snapshots`, `audit_events`, published `form_template_versions`.
- Status transitions are explicit and audited.
- No raw PII in queue payloads; jobs reference rows by ID.
- Soft delete with `deleted_at` where retention requires it.
- “Tenant” and “organization” are the same boundary; `tenant_id` is the canonical column.

## 2. Logical ERD

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : has
    ORGANIZATIONS ||--o{ INVITATIONS : issues
    ORGANIZATIONS ||--o{ CUSTOMERS : owns
    ORGANIZATIONS ||--o{ SERVICE_AGREEMENTS : contracts
    ORGANIZATIONS ||--o{ FORM_TEMPLATES : owns
    ORGANIZATIONS ||--o{ JOBS : queues
    ORGANIZATIONS ||--o{ AI_RUNS : runs
    ORGANIZATIONS ||--o{ AUDIT_EVENTS : records
    ORGANIZATIONS ||--o{ ORGANIZATION_SITE_ACCESS : enables

    ORGANIZATION_MEMBERS ||--o{ CUSTOMER_ASSIGNMENTS : handles

    CUSTOMERS ||--o{ CUSTOMER_PORTAL_USERS : authorizes
    CUSTOMERS ||--o{ CUSTOMER_ASSIGNMENTS : assigned
    CUSTOMERS ||--o{ CUSTOMER_PROFILE_FIELDS : has
    CUSTOMERS ||--o{ SERVICE_AGREEMENTS : accepts
    CUSTOMERS ||--o{ DOCUMENTS : owns
    CUSTOMERS ||--o{ CONSENTS : grants
    CUSTOMERS ||--o{ LEGAL_HOLDS : protected_by
    CUSTOMERS ||--o{ APPLICATIONS : has

    DOCUMENTS ||--o{ DOCUMENT_VERSIONS : versions
    DOCUMENT_VERSIONS ||--o{ DOCUMENT_SCANS : scanned

    CONSENT_POLICIES ||--o{ CONSENTS : versions

    FORM_TEMPLATES ||--o{ FORM_TEMPLATE_VERSIONS : versions
    FORM_TEMPLATE_VERSIONS ||--o{ FORM_FIELDS : defines
    FORM_TEMPLATE_VERSIONS ||--o{ APPLICATIONS : instantiates

    APPLICATIONS ||--o{ APPLICATION_VALUES : contains
    APPLICATIONS ||--o{ APPLICATION_ANNOTATIONS : annotated
    APPLICATIONS ||--o{ APPLICATION_SNAPSHOTS : freezes
    APPLICATIONS ||--o{ APPLICATION_STATUS_HISTORY : transitions
    APPLICATIONS ||--o{ AI_RUNS : assisted
    APPLICATIONS ||--o{ SUBMISSION_ATTEMPTS : submits

    APPLICATION_SNAPSHOTS ||--o{ APPROVAL_REQUESTS : requests
    APPLICATION_SNAPSHOTS ||--o{ APPROVALS : requires
    APPROVAL_REQUESTS ||--o| APPROVALS : creates
    APPROVALS ||--o{ APPROVAL_EVENTS : emits
    ORGANIZATIONS ||--o{ APPROVAL_EVENTS : records
    JOBS ||--o{ APPROVAL_EVENTS : authenticates
    ORGANIZATION_SITE_ACCESS ||--o{ APPLICATIONS : enables
    ORGANIZATION_SITE_ACCESS ||--o{ APPLICATION_SNAPSHOTS : targets
    ORGANIZATION_SITE_ACCESS ||--o{ APPROVAL_REQUESTS : targets
    ORGANIZATION_SITE_ACCESS ||--o{ APPROVALS : bound

    JOBS ||--o{ JOB_ATTEMPTS : retries
    JOBS ||--o{ SUBMISSION_ATTEMPTS : executes
    APPROVALS ||--o{ SUBMISSION_ATTEMPTS : authorizes

    SITE_INTEGRATIONS ||--o{ ORGANIZATION_SITE_ACCESS : granted
    SITE_INTEGRATIONS ||--o{ SUBMISSION_ATTEMPTS : targets
```

> `profiles` is linked to `auth.users` and is not shown to keep the tenant diagram readable. `customer_portal_users` also references `auth.users`.

## 3. Relationship catalog

| Parent | Child | Cardinality | Delete behavior | Tenant-consistent FK |
|---|---|---|---|---|
| `organizations` | `organization_members` | 1:N | Restrict while members exist | `tenant_id` |
| `organizations` | `invitations` | 1:N | Cascade after expiry/acceptance retention | `tenant_id` |
| `organizations` | `customers` | 1:N | Soft delete; hard delete only after retention | `tenant_id` |
| `organizations` | `service_agreements` | 1:N | Retain contract evidence; revoke on termination | `tenant_id` |
| `organizations` | `form_templates` | 1:N | Soft delete | `tenant_id` |
| `organizations` | `jobs` | 1:N | Retain per audit policy | `tenant_id` |
| `organizations` | `ai_runs` | 1:N | Retain metadata; minimize PII | `tenant_id` |
| `organizations` | `audit_events` | 1:N | Append-only; retain per policy | `tenant_id` |
| `organizations` | `organization_site_access` | 1:N | Revoke on tenant disable | `tenant_id` |
| `organization_members` | `customer_assignments` | 1:N | Cascade on member removal | `(tenant_id, member_id)` |
| `customers` | `customer_portal_users` | 1:N (1 primary MVP) | Revoke on customer deletion | `(tenant_id, customer_id)` |
| `customers` | `customer_assignments` | 1:N | Cascade on customer hard delete | `(tenant_id, customer_id)` |
| `customers` | `customer_profile_fields` | 1:N | Cascade on hard delete | `(tenant_id, customer_id)` |
| `customers` | `service_agreements` | 1:N | Retain acceptance evidence | `(tenant_id, customer_id)` |
| `customers` | `documents` | 1:N | Soft delete, retain versions | `(tenant_id, customer_id)` |
| `customers` | `consents` | 1:N | Retain evidence | `(tenant_id, customer_id)` |
| `customers` | `legal_holds` | 1:N | Retain until released + policy | `(tenant_id, customer_id)` |
| `customers` | `applications` | 1:N | Soft delete, retain audit | `(tenant_id, customer_id)` |
| `documents` | `document_versions` | 1:N | Immutable; no overwrite | `(tenant_id, document_id)` |
| `document_versions` | `document_scans` | 1:N | Retain scan result | `(tenant_id, version_id)` |
| `consent_policies` | `consents` | 1:N | Restrict; policies immutable | global reference |
| `form_templates` | `form_template_versions` | 1:N | Immutable published versions | `(tenant_id, template_id)` |
| `form_template_versions` | `form_fields` | 1:N | Immutable after publish | `(tenant_id, template_version_id)` |
| `form_template_versions` | `applications` | 1:N | Restrict; applications reference a version | `(tenant_id, template_version_id)` |
| `applications` | `application_values` | 1:N | Cascade on hard delete | `(tenant_id, application_id)` |
| `applications` | `application_annotations` | 1:N | Cascade on hard delete; audit retained | `(tenant_id, application_id)` |
| `applications` | `application_snapshots` | 1:N | Immutable; retain | `(tenant_id, application_id, customer_id)` |
| `applications` | `application_status_history` | 1:N | Append-only | `(tenant_id, application_id)` |
| `applications` | `ai_runs` | 1:N | Retain metadata | `(tenant_id, application_id)` |
| `applications` | `submission_attempts` | 1:N | Retain evidence | `(tenant_id, application_id)` |
| `application_snapshots` | `approval_requests` | 1:N | Retain; expire/consume | `(tenant_id, snapshot_id, customer_id, application_id)` |
| `application_snapshots` | `approvals` | 1:N | Immutable once recorded | `(tenant_id, snapshot_id, customer_id, application_id)` |
| `approval_requests` | `approvals` | 1:0..1 | Restrict; preserve approval evidence | `(tenant_id, approval_request_id)` |
| `approvals` | `approval_events` | 1:N | Restrict; append-only history | `(tenant_id, approval_id)` |
| `organizations` | `approval_events` | 1:N | Retain per audit policy | `tenant_id` |
| `jobs` | `approval_events` | 1:N | Restrict; worker event identity | `(tenant_id, job_id)` |
| `organization_site_access` | `applications` | 1:N | Restrict; external applications require an integration | `(tenant_id, integration_id)` |
| `organization_site_access` | `application_snapshots` | 1:N | Restrict; integration must stay enabled | `(tenant_id, integration_id)` |
| `organization_site_access` | `approval_requests` | 1:N | Restrict | `(tenant_id, integration_id)` |
| `organization_site_access` | `approvals` | 1:N | Restrict | `(tenant_id, integration_id)` |
| `jobs` | `job_attempts` | 1:N | Retain for diagnostics | `(tenant_id, job_id)` |
| `jobs` | `submission_attempts` | 1:N | Retain evidence | `(tenant_id, job_id)` |
| `approvals` | `submission_attempts` | 1:N | Retain; references exact internal/customer approvals | `(tenant_id, internal_approval_id)`, `(tenant_id, customer_approval_id)` |
| `site_integrations` | `organization_site_access` | 1:N | Revoke on tenant disable | `(tenant_id, integration_id)` |
| `site_integrations` | `submission_attempts` | 1:N | Restrict | `(tenant_id, integration_id)` |

## 4. Entity catalog

| Entity | Purpose |
|---|---|
| `organizations` | Tenant root and business profile |
| `profiles` | Auth user display data |
| `organization_members` | Staff membership + role |
| `invitations` | Staff/customer invitation tokens and state |
| `customers` | End-client record |
| `customer_portal_users` | Customer identity link |
| `customer_profile_fields` | Structured profile values with provenance |
| `customer_assignments` | Operator/Reviewer scope |
| `service_agreements` | Contract/service-delivery acceptance evidence (not consent) |
| `documents` | Legacy tenant-owned logical document; superseded for vault ownership by customer-owned `customer_documents` + contexts (A-27) |
| `document_versions` | Immutable file version; ownership follows customer-owned document under A-27 |
| `document_scans` | Malware/scan result (self-hosted ClamAV approved for MVP) |
| `legal_holds` | Retention override |
| `consent_policies` | Immutable purpose/policy versions |
| `consents` | Customer consent grants/revocations |
| `form_templates` | Captured external-site field profile (legacy name; not a form builder) |
| `form_template_versions` | Immutable captured external field schema version |
| `form_fields` | External field mapping definitions |
| `applications` | Application instance |
| `application_annotations` | Internal review notes (field-scoped or application-scoped) |
| `application_values` | Field values with provenance |
| `application_snapshots` | Immutable approval candidate; binds application, customer, and target integration |
| `approval_requests` | Single-use approval invitations; binds snapshot, customer, application, integration |
| `approvals` | Immutable approval grant evidence; references the originating approval request |
| `approval_events` | Append-only created/revoked/expired history; current status is transactionally maintained; worker events bind `job_id` |
| `application_status_history` | Append-only status transitions |
| `site_integrations` | Global allowlisted site specification |
| `organization_site_access` | Tenant enablement of an integration |
| `submission_attempts` | External submission attempts and receipts |
| `jobs` | Durable job state |
| `job_attempts` | Retry/lease history |
| `ai_runs` | AI invocation metadata |
| `audit_events` | Append-only audit |

## 5. Key state machines

### 5.1 Application

```text
draft → in_preparation → awaiting_internal_review
      → changes_requested → in_preparation
      → awaiting_customer_approval
      → approved → submission_queued → submitting → submitted
      → failed → needs_review
      → cancelled
```

Rules:
- `approved` requires both active approvals, a current snapshot, and active submission consent.
- Any value or integration change returns the application to `in_preparation` and revokes approvals.
- `submitted` requires a submission receipt.
- `failed` may return to `approved` only with a new attempt and revalidation.
- `needs_review` is a terminal/manual-inspection state until resolved; it is distinct from `failed` submission attempts.

### 5.2 Job

```text
queued → running → succeeded
                 → failed → queued (retry) | dead
queued/running → cancelled
```

Retry is allowed only for failures before `submission_attempts.status='external_started'`. After an external request starts, an uncertain outcome is recorded on the submission attempt as `needs_review`; the job is not retried until reconciliation and a new authorization. `succeeded`, `cancelled`, and `dead` are terminal.

### 5.3 Consent

```text
granted → revoked | expired
revoked/expired → granted (new record, new policy version)
```

### 5.4 Approval request

```text
pending → approved | declined | expired | revoked
```

### 5.5 Approval evidence and validity

```text
approval created → active → revoked | expired
```

Rules:
- The `approvals` row is immutable grant evidence.
- `approvals.status` is a transactionally maintained current-validity cache.
- Event allocation locks the approval row, increments `last_event_sequence`, inserts the event, and updates the cache in one transaction.
- Every transition appends an `approval_events` row (`created`, `revoked`, `expired`).
- `created` must exist before `revoked`/`expired`; terminal states are mutually exclusive (revoked cannot expire; expired cannot be revoked).
- Revoked/expired approvals never authorize submission.
- Revocation cancels dependent pending jobs; workers revalidate immediately before action.

### 5.6 Submission attempt and authorization

```text
pending_authorization → authorized → external_started → submitted
                                  ↘ cancelled          ↘ failed | needs_review
```

Rules:
- `authorized` is written in a serialized transaction that locks affected applications, then approvals in ascending `id` order, and rechecks consent/approvals/snapshot/integration.
- `external_started_at` is dispatch intent; `external_request_issued_at` is best-effort actual initiation; `submitted` requires receipt/reference evidence.
- The authorization row binds job, attempt, snapshot hash, integration, internal approval, and customer approval.
- The external request starts only after the authorization transaction commits.
- Revocation committed before authorization blocks `authorized`.
- Revocation after `external_started` cannot roll back the external action; stop further actions, record outcome, and use `needs_review` when uncertain.
- `needs_review` is not retryable without reconciliation.

## 6. Immutability and audit

- `document_versions`: no updates after insert; new file = new version.
- `form_template_versions`: immutable per captured external field schema version; changes create a new mapping version.
- `application_snapshots`: immutable; hash stored; no updates.
- `approvals`: immutable grant evidence; `status`/`revoked_at` are current-validity caches, not history. Revocation appends `approval_events`; evidence fields are never overwritten.
- `approval_events`: append-only; no update/delete grants.
- `audit_events`: insert-only; no update/delete grants.
- `application_status_history`: append-only.

## 7. Index summary

| Table | Index |
|---|---|
| `customers` | `(tenant_id, created_at desc)`, `(tenant_id, status)` |
| `service_agreements` | `(tenant_id, customer_id, status)`, unique `(tenant_id, customer_id, agreement_version)` |
| `documents` | `(tenant_id, customer_id, created_at desc)` |
| `document_versions` | `(tenant_id, document_id, version_no desc)` |
| `consents` | `(tenant_id, customer_id, purpose, status)` |
| `applications` | `(tenant_id, customer_id, status)`, `(tenant_id, assigned_operator_id)` |
| `application_values` | `(tenant_id, application_id, field_key)` unique |
| `application_snapshots` | unique `(tenant_id, id, customer_id, application_id)` |
| `approval_requests` | `(tenant_id, snapshot_id, approval_type, status)`, `token_hash` unique, partial unique pending request |
| `approvals` | unique `approval_request_id`; partial unique `(snapshot_id, approval_type) WHERE status='active'` |
| `approval_events` | unique `(approval_id, sequence_no)`, unique `(approval_id, event_type)`, index `(tenant_id, created_at desc)` |
| `submission_attempts` | unique `(tenant_id, job_id)`; partial unique active attempt per application/snapshot |
| `jobs` | `(status, available_at)` partial, `(tenant_id, idempotency_key)` unique |
| `audit_events` | `(tenant_id, created_at desc)`, `(tenant_id, target_type, target_id)` |

## 8. Cross-check with data dictionary

Every entity and relationship in this ERD appears in `database-data-dictionary.md`. Any future schema change must update both documents and the RLS matrix.

## 9. No implementation claim

No tables, constraints, indexes, migrations, or generated types exist. This document must not be read as evidence of a working database.
