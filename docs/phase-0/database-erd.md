# FormPilot AI — Database ERD

**Status:** Proposed logical model
**Version:** 1.0
**Last updated:** 2026-12-12
**Related:** `database-data-dictionary.md`, `rls-policy-matrix.md`, `tenant-model.md`
**Implementation state:** No schema or SQL exists. This is a logical design only.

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
    ORGANIZATIONS ||--o{ FORM_TEMPLATES : owns
    ORGANIZATIONS ||--o{ JOBS : queues
    ORGANIZATIONS ||--o{ AI_RUNS : runs
    ORGANIZATIONS ||--o{ AUDIT_EVENTS : records
    ORGANIZATIONS ||--o{ ORGANIZATION_SITE_ACCESS : enables

    ORGANIZATION_MEMBERS ||--o{ CUSTOMER_ASSIGNMENTS : handles

    CUSTOMERS ||--o{ CUSTOMER_PORTAL_USERS : authorizes
    CUSTOMERS ||--o{ CUSTOMER_ASSIGNMENTS : assigned
    CUSTOMERS ||--o{ CUSTOMER_PROFILE_FIELDS : has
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

    JOBS ||--o{ JOB_ATTEMPTS : retries
    JOBS ||--o{ SUBMISSION_ATTEMPTS : executes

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
| `organizations` | `form_templates` | 1:N | Soft delete | `tenant_id` |
| `organizations` | `jobs` | 1:N | Retain per audit policy | `tenant_id` |
| `organizations` | `ai_runs` | 1:N | Retain metadata; minimize PII | `tenant_id` |
| `organizations` | `audit_events` | 1:N | Append-only; retain per policy | `tenant_id` |
| `customers` | `customer_portal_users` | 1:N (1 primary MVP) | Revoke on customer deletion | `(tenant_id, customer_id)` |
| `customers` | `customer_assignments` | 1:N | Cascade on customer hard delete | `(tenant_id, customer_id)` |
| `customers` | `customer_profile_fields` | 1:N | Cascade on hard delete | `(tenant_id, customer_id)` |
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
| `applications` | `application_snapshots` | 1:N | Immutable; retain | `(tenant_id, application_id)` |
| `applications` | `application_status_history` | 1:N | Append-only | `(tenant_id, application_id)` |
| `applications` | `ai_runs` | 1:N | Retain metadata | `(tenant_id, application_id)` |
| `applications` | `submission_attempts` | 1:N | Retain evidence | `(tenant_id, application_id)` |
| `application_snapshots` | `approval_requests` | 1:N | Retain; expire/consume | `(tenant_id, snapshot_id)` |
| `application_snapshots` | `approvals` | 1:N | Immutable once recorded | `(tenant_id, snapshot_id)` |
| `jobs` | `job_attempts` | 1:N | Retain for diagnostics | `(tenant_id, job_id)` |
| `jobs` | `submission_attempts` | 1:N | Retain evidence | `(tenant_id, job_id)` |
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
| `documents` | Logical document |
| `document_versions` | Immutable file version |
| `document_scans` | Malware/scan result |
| `legal_holds` | Retention override |
| `consent_policies` | Immutable purpose/policy versions |
| `consents` | Customer consent grants/revocations |
| `form_templates` | Tenant form definition |
| `form_template_versions` | Immutable published schema |
| `form_fields` | Field definitions |
| `applications` | Application instance |
| `application_annotations` | Internal review notes (field-scoped or application-scoped) |
| `application_values` | Field values with provenance |
| `application_annotations` | Internal review comments/notes, field-scoped or application-scoped |
| `application_snapshots` | Immutable approval candidate |
| `approval_requests` | Single-use approval invitations |
| `approvals` | Internal/customer approval records |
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
draft → in_preparation → awaiting_internal_review → changes_requested
      → awaiting_customer_approval → approved → submission_queued
      → submitting → submitted → failed | cancelled
```

Rules:
- `approved` requires both active approvals and a current snapshot.
- Any value change returns the application to `in_preparation` and revokes approvals.
- `submitted` requires a submission receipt.
- `failed` may return to `approved` only with a new attempt and revalidation.

### 5.2 Job

```text
queued → running → succeeded
                 → failed → retry_queued | dead
queued/running → cancelled
```

### 5.3 Consent

```text
granted → revoked | expired
revoked/expired → granted (new record, new policy version)
```

### 5.4 Approval request

```text
pending → approved | declined | expired | revoked
```

## 6. Immutability and audit

- `document_versions`: no updates after insert; new file = new version.
- `form_template_versions`: immutable after publish; draft edits create a new version.
- `application_snapshots`: immutable; hash stored; no updates.
- `approvals`: append-only; revocation is a new status record/event, not an overwrite of evidence.
- `audit_events`: insert-only; no update/delete grants.
- `application_status_history`: append-only.

## 7. Index summary

| Table | Index |
|---|---|
| `customers` | `(tenant_id, created_at desc)`, `(tenant_id, status)` |
| `documents` | `(tenant_id, customer_id, created_at desc)` |
| `document_versions` | `(tenant_id, document_id, version_no desc)` |
| `consents` | `(tenant_id, customer_id, purpose, status)` |
| `applications` | `(tenant_id, customer_id, status)`, `(tenant_id, assigned_operator_id)` |
| `application_values` | `(tenant_id, application_id, field_key)` unique |
| `approval_requests` | `(tenant_id, snapshot_id, type)`, `token_hash` unique |
| `approvals` | partial unique `(snapshot_id, approval_type) WHERE status='active'` |
| `jobs` | `(status, available_at)` partial, `(tenant_id, idempotency_key)` unique |
| `audit_events` | `(tenant_id, created_at desc)`, `(tenant_id, target_type, target_id)` |

## 8. Cross-check with data dictionary

Every entity and relationship in this ERD appears in `database-data-dictionary.md`. Any future schema change must update both documents and the RLS matrix.

## 9. No implementation claim

No tables, constraints, indexes, migrations, or generated types exist. This document must not be read as evidence of a working database.
