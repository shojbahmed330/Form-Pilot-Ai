# FormPilot AI — Database Data Dictionary

**Status:** Proposed logical dictionary; Phase 2 Task 2.1 and deletion slices applied locally
**Version:** 1.4
**Last updated:** 2026-12-14
**Related:** `database-erd.md`, `rls-policy-matrix.md`, `customer-identity-profile-schema.md`, `customer-account-deletion.md`
**Implementation state:** The Phase 2 Task 2.1 customer identity/profile slice and the customer deletion lifecycle applied successfully to a disposable local PostgreSQL 17.12 stack. Hosted Supabase is untouched. The rest of this dictionary remains a design target.

> **Task 2.1 slice:** authoritative SQL for `customer_identities`, `shop_customer_links`, `shop_access_grants`, `customer_profile_versions`, and `customer_profile_fields` is in `supabase/migrations/`. See `customer-identity-profile-schema.md` for the current columns/constraints.
>
> **Approved ownership overlay (2026-12-14):** A-27 confirms one global customer identity that owns the profile and the global document vault. In this dictionary, the tenant-owned `documents` model in section 4.1 (and tenant-scoped document keys) is the pre-approval logical design and is superseded for vault ownership by customer-owned `customer_documents`/versions plus tenant/shop/application contexts. `legal_holds` (4.4) is not an approved override of the seven-day deletion requirement. U-07/U-19 (size limits)/U-26/U-28/U-29 are approved; D-07/D-08/D-09 remain open. See `../architecture/customer-document-vault-owner-decisions.md` and `../architecture/customer-identity-vault-reconciliation.md`.
>
> **Deletion slice:** `supabase/migrations/20261213130000_customer_deletion_lifecycle.sql` defines the request/job/step/target/tombstone/audit tables and trusted RPCs. Tombstones store a keyed customer hash, not the raw Customer ID. See `customer-account-deletion.md`.

---

## 1. Global conventions

- `id uuid primary key default gen_random_uuid()` unless stated.
- `tenant_id uuid not null references organizations(id)` on every tenant-owned table.
- `created_at timestamptz not null default now()`; `updated_at timestamptz not null default now()`.
- Soft delete uses `deleted_at timestamptz`.
- Enum values are listed in §4. Enum changes use separate migrations where required.
- All text fields have length limits; all JSONB fields have a schema version.
- Composite FKs include `tenant_id`; bare parent IDs are not sufficient.
- No table stores raw external-site passwords in MVP.

## 2. Identity and tenancy

### 2.1 `organizations`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `name` | text | no | 1–200 chars |
| `slug` | citext | no | Unique globally; lowercase |
| `status` | text | no | `active`, `suspended`, `deleting`, `deleted` |
| `region` | text | yes | Data region decision unresolved |
| `default_retention_days` | integer | yes | Policy unresolved |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |
| `deleted_at` | timestamptz | yes | Soft delete |

### 2.2 `profiles`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `user_id` | uuid | no | PK; FK `auth.users(id)` on delete restrict |
| `full_name` | text | yes | 1–200 chars |
| `locale` | text | yes | e.g. `bn`, `en` |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |

### 2.3 `organization_members`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `user_id` | uuid | no | FK auth.users |
| `role` | staff_role | no | owner/admin/operator/reviewer |
| `status` | member_status | no | invited/active/suspended/removed |
| `invited_by_member_id` | uuid | yes | FK organization_members |
| `joined_at` | timestamptz | yes | |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |

Constraints: unique `(tenant_id, user_id)`; unique `(tenant_id, id)` for composite FKs; at least one active owner per tenant (enforced by function/trigger).

### 2.4 `invitations`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `type` | invitation_type | no | staff/customer |
| `email` | citext | no | Bound to invite |
| `role` | staff_role | yes | Required for staff, null for customer |
| `customer_id` | uuid | yes | Required for customer, null for staff |
| `token_hash` | text | no | Unique; raw token never stored |
| `expires_at` | timestamptz | no | Short-lived |
| `accepted_at` | timestamptz | yes | Single-use |
| `invited_by_member_id` | uuid | yes | FK organization_members |
| `created_at` | timestamptz | no | |

Constraints: unique `token_hash`; check type/role/customer consistency; index `(tenant_id, email, created_at desc)`.

## 3. Customers and assignments

### 3.1 `customers`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `display_name` | text | no | 1–200 chars |
| `email` | citext | yes | Normalized; not unique globally |
| `phone` | text | yes | E.164 preferred |
| `status` | customer_status | no | active/archived/deletion_requested/deleted |
| `identity_verification_status` | verification_status | no | unverified/pending/verified/failed; method unresolved |
| `identity_verification_method` | text | yes | e.g. email_otp, phone_otp, document, in_person |
| `created_by_member_id` | uuid | yes | FK organization_members |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |
| `deleted_at` | timestamptz | yes | Soft delete |

Constraints: unique `(tenant_id, id)`; index `(tenant_id, created_at desc)`, `(tenant_id, status)`.

### 3.2 `customer_portal_users`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `customer_id` | uuid | no | Composite FK `(tenant_id, customer_id)` |
| `auth_user_id` | uuid | no | FK auth.users |
| `is_primary` | boolean | no | Default true; one primary per customer in MVP |
| `status` | text | no | invited/active/revoked |
| `invited_at` | timestamptz | yes | |
| `verified_at` | timestamptz | yes | |
| `created_at` | timestamptz | no | |

Constraints: unique `(tenant_id, auth_user_id)`; partial unique `(customer_id) WHERE is_primary`.

### 3.3 `customer_profile_fields`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `customer_id` | uuid | no | Composite FK |
| `field_key` | text | no | e.g. `legal_name`, `date_of_birth` |
| `value_json` | jsonb | yes | Encrypted at rest where required |
| `sensitivity` | text | no | low/medium/high/restricted |
| `source` | text | no | staff/customer/ai/import |
| `verified_at` | timestamptz | yes | |
| `verified_by_member_id` | uuid | yes | FK organization_members |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |

Constraints: unique `(tenant_id, customer_id, field_key)`; index `(tenant_id, customer_id)`.

### 3.4 `customer_assignments`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `customer_id` | uuid | no | Composite FK |
| `member_id` | uuid | no | Composite FK `(tenant_id, member_id)` |
| `assignment_role` | assignment_role | no | operator/reviewer |
| `assigned_by_member_id` | uuid | yes | FK organization_members |
| `created_at` | timestamptz | no | |

Constraints: unique `(customer_id, member_id, assignment_role)`; index `(tenant_id, member_id)`.

### 3.5 `service_agreements`

Contract/service-delivery acceptance evidence. **This is not consent** for AI processing or external submission.

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `customer_id` | uuid | no | Composite FK |
| `agreement_version` | text | no | Immutable version identifier |
| `status` | agreement_status | no | pending/accepted/revoked/expired |
| `accepted_at` | timestamptz | yes | |
| `customer_user_id` | uuid | yes | FK customer_portal_users; required for portal acceptance |
| `captured_by_member_id` | uuid | yes | FK organization_members; assisted capture |
| `capture_method` | agreement_capture_method | no | portal/assisted_signed/guardian |
| `evidence_document_id` | uuid | yes | FK documents |
| `signature_hash` | text | yes | Evidence integrity |
| `created_at` | timestamptz | no | |

Constraints: unique `(tenant_id, customer_id, agreement_version)`; check portal acceptance has `customer_user_id`; assisted acceptance has evidence + `captured_by_member_id`; index `(tenant_id, customer_id, status)`.

**Legal basis:** contract is the proposed basis for service delivery, but the agreement's legal sufficiency is unresolved (U-08/U-33). Acceptance does not authorize AI extraction, AI form filling, or external submission.

## 4. Documents

### 4.1 `documents`

> **Superseded ownership (2026-12-14):** `documents.tenant_id` is the pre-approval tenant-owned model. Approved A-27 makes vault documents customer-owned; tenant/shop/application belong on contexts. This table is retained as historical logical design, not the target vault schema.

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `customer_id` | uuid | no | Composite FK |
| `doc_type` | text | no | passport, id_card, proof_of_address, etc. |
| `label` | text | yes | Human label |
| `retention_status` | document_retention_status | no | active/archived/deletion_requested/deleted/purged |
| `retention_until` | timestamptz | yes | Policy-driven |
| `created_by_member_id` | uuid | yes | FK organization_members |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |
| `deleted_at` | timestamptz | yes | Soft delete |

Constraints: unique `(tenant_id, id)`; index `(tenant_id, customer_id, created_at desc)`. `retention_status` is independent of per-version `processing_status`; see `document-lifecycle.md`.

### 4.2 `document_versions`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `document_id` | uuid | no | Composite FK |
| `version_no` | integer | no | Starts at 1; immutable |
| `processing_status` | document_processing_status | no | pending_upload/uploaded/validating/scanning/available/quarantined |
| `storage_path` | text | no | Unique; tenant/customer/document path |
| `sha256` | text | no | 64 hex chars |
| `mime` | text | no | Validated |
| `size_bytes` | bigint | no | Limit unresolved |
| `page_count` | integer | yes | If available |
| `uploaded_by_member_id` | uuid | yes | FK organization_members |
| `uploaded_by_customer_user_id` | uuid | yes | FK customer_portal_users |
| `created_at` | timestamptz | no | |

Constraints: unique `(document_id, version_no)`; unique `storage_path`; no update after insert except `processing_status` transitions from the upload pipeline (and only forward to available/quarantined).

### 4.3 `document_scans`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `version_id` | uuid | no | Composite FK |
| `scanner` | text | no | Vendor/engine |
| `verdict` | scan_verdict | no | clean/suspicious/malicious/error |
| `details_json` | jsonb | yes | Redacted |
| `scanned_at` | timestamptz | no | |

### 4.4 `legal_holds`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `customer_id` | uuid | no | Composite FK |
| `document_id` | uuid | yes | Null = customer-wide |
| `reason` | text | no | Required |
| `status` | text | no | active/released |
| `placed_by_member_id` | uuid | no | FK organization_members |
| `placed_at` | timestamptz | no | |
| `released_by_member_id` | uuid | yes | FK organization_members |
| `released_at` | timestamptz | yes | |

## 5. Consent

### 5.1 `consent_policies`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `purpose` | consent_purpose | no | See enum |
| `version` | text | no | Semantic/date version |
| `locale` | text | no | `bn`, `en` |
| `title` | text | no | |
| `text_md` | text | no | Immutable policy text |
| `text_hash` | text | no | Hash of exact text |
| `effective_from` | timestamptz | no | |
| `retired_at` | timestamptz | yes | |

Constraints: unique `(purpose, version, locale)`. Only consent-based or authorization-based purposes appear here; service delivery is in `service_agreements`.

### 5.2 `consents`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `customer_id` | uuid | no | Composite FK |
| `purpose` | consent_purpose | no | |
| `policy_version_id` | uuid | no | FK consent_policies |
| `status` | consent_status | no | granted/revoked/expired |
| `granted_at` | timestamptz | yes | |
| `expires_at` | timestamptz | yes | Unresolved duration |
| `revoked_at` | timestamptz | yes | |
| `capture_method` | consent_capture_method | no | portal/assisted_signed/guardian |
| `customer_user_id` | uuid | yes | FK customer_portal_users |
| `captured_by_member_id` | uuid | yes | FK organization_members |
| `evidence_document_id` | uuid | yes | FK documents |
| `ip_hash` | text | yes | Minimized |
| `user_agent_hash` | text | yes | Minimized |
| `signature_hash` | text | yes | Evidence integrity |
| `policy_text_hash` | text | no | Exact text shown |
| `created_at` | timestamptz | no | |

Constraints: check portal grants have `customer_user_id`; assisted grants have evidence + captured_by; index `(tenant_id, customer_id, purpose, status)`.

## 6. External applications

> **Scope correction:** the `form_*` table names are retained for continuity, but they represent **captured field mappings for existing external websites**. They are not a user-facing form builder and do not authorize creating or publishing new forms. Every external application snapshot requires an enabled integration.

### 6.1 `form_templates` (external field profile)

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `name` | text | no | 1–200 chars |
| `description` | text | yes | |
| `status` | form_status | no | draft/active/archived |
| `created_by_member_id` | uuid | no | FK organization_members |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |

Constraints: unique `(tenant_id, name)` where not deleted.

### 6.2 `form_template_versions`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `template_id` | uuid | no | Composite FK |
| `version_no` | integer | no | |
| `schema_json` | jsonb | no | Captured external-site field schema |
| `status` | form_status | no | draft/published/archived |
| `published_at` | timestamptz | yes | |
| `created_by_member_id` | uuid | no | FK organization_members |
| `created_at` | timestamptz | no | |

Constraints: unique `(template_id, version_no)`; published version immutable.

### 6.3 `form_fields`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `template_version_id` | uuid | no | Composite FK |
| `key` | text | no | External field key |
| `label` | text | no | |
| `field_type` | field_type | no | text/number/date/email/select/checkbox/file |
| `required` | boolean | no | |
| `validation_json` | jsonb | yes | Regex/min/max/etc. |
| `conditional_json` | jsonb | yes | Visibility rules |
| `sensitive` | boolean | no | Affects display/logging |
| `mapping_hint` | text | yes | AI mapping hint |
| `position` | integer | no | Display order |

Constraints: unique `(template_version_id, key)`.

### 6.4 `applications`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `customer_id` | uuid | no | Composite FK |
| `template_version_id` | uuid | no | Composite FK |
| `integration_id` | uuid | no | Required external-site integration; composite FK `(tenant_id, integration_id)` to `organization_site_access` |
| `status` | application_status | no | See state machine |
| `assigned_operator_id` | uuid | yes | Composite FK organization_members |
| `prepared_by_member_id` | uuid | yes | Last preparer |
| `reviewed_by_member_id` | uuid | yes | Last reviewer |
| `current_snapshot_id` | uuid | yes | FK application_snapshots |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |

Constraints: unique `(tenant_id, id)`; unique `(tenant_id, id, customer_id)` for composite snapshot/approval FKs; FK `(tenant_id, integration_id)` to `organization_site_access`; index `(tenant_id, customer_id, status)`. Changing `integration_id` revokes active approvals and invalidates prior snapshots for submission.

### 6.5 `application_values`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `application_id` | uuid | no | Composite FK |
| `field_key` | text | no | Matches form field |
| `value_json` | jsonb | yes | Encrypted where required |
| `source` | value_source | no | user/ai/import |
| `confidence` | numeric(4,3) | yes | 0–1 for AI |
| `source_document_version_id` | uuid | yes | FK document_versions |
| `source_locator` | text | yes | Page/box/offset |
| `verified_by_member_id` | uuid | yes | FK organization_members |
| `verified_at` | timestamptz | yes | |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |

Constraints: unique `(application_id, field_key)`; AI values require source or confidence policy. Any insert/update triggers approval revocation and returns the application to `in_preparation`.

### 6.6 `application_snapshots`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `application_id` | uuid | no | Composite FK `(tenant_id, application_id, customer_id)` |
| `customer_id` | uuid | no | Explicit customer binding; composite FK |
| `integration_id` | uuid | no | Required external-site integration; composite FK `(tenant_id, integration_id)` to `organization_site_access` |
| `form_version_id` | uuid | no | Composite FK |
| `payload_json` | jsonb | no | Canonical submission payload |
| `payload_sha256` | text | no | 64 hex chars |
| `canonicalization_version` | text | no | e.g. `v1` |
| `created_by_member_id` | uuid | no | FK organization_members |
| `created_at` | timestamptz | no | |

Constraints: unique `(tenant_id, id)`; unique `(tenant_id, id, customer_id, application_id)` to support approval composite FKs; immutable. A trigger/transaction must enforce `integration_id = applications.integration_id`, and the integration must be present and enabled. Snapshots without a matching external integration cannot be submitted.

### 6.7 `approval_requests`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `application_id` | uuid | no | Composite FK `(tenant_id, application_id, customer_id)` |
| `customer_id` | uuid | no | Explicit customer binding |
| `snapshot_id` | uuid | no | Composite FK `(tenant_id, snapshot_id, customer_id, application_id)` |
| `integration_id` | uuid | no | Must equal snapshot/integration; required |
| `approval_type` | approval_type | no | internal_review/customer |
| `requested_by_member_id` | uuid | no | FK organization_members |
| `customer_user_id` | uuid | yes | Required for customer type; null for internal |
| `token_hash` | text | no | Unique; single-use; raw token never stored |
| `status` | approval_request_status | no | pending/approved/declined/expired/revoked |
| `expires_at` | timestamptz | no | Duration unresolved (U-17) |
| `consumed_at` | timestamptz | yes | Set when approval is recorded |
| `created_at` | timestamptz | no | |

Constraints: unique `token_hash`; unique `(tenant_id, id)`; partial unique `(snapshot_id, approval_type) WHERE status='pending'`; FK `(tenant_id, integration_id)` to `organization_site_access`; index `(tenant_id, snapshot_id, approval_type, status)`. A request is single-use: once `consumed_at` is set or status leaves `pending`, it cannot be approved again.

### 6.8 `approvals`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `approval_request_id` | uuid | no | FK approval_requests; unique; the originating request |
| `application_id` | uuid | no | Composite FK `(tenant_id, application_id, customer_id)` |
| `customer_id` | uuid | no | Explicit customer binding |
| `snapshot_id` | uuid | no | Composite FK `(tenant_id, snapshot_id, customer_id, application_id)` |
| `integration_id` | uuid | no | Must equal snapshot/integration; required |
| `approval_type` | approval_type | no | internal_review/customer |
| `status` | approval_status | no | current-validity cache: active/revoked/expired; authoritative history in approval_events |
| `last_event_sequence` | integer | no | Default 0; atomically advanced under row lock for `approval_events` |
| `approved_by_member_id` | uuid | yes | Required for internal; null for customer |
| `approved_by_customer_user_id` | uuid | yes | Required for customer; null for internal |
| `approved_at` | timestamptz | no | |
| `expires_at` | timestamptz | no | |
| `revoked_at` | timestamptz | yes | lifecycle cache; event history in approval_events |
| `evidence_json` | jsonb | yes | Redacted evidence |

Constraints:
- unique `(tenant_id, id)` (for `approval_events` composite FK);
- unique `approval_request_id` (one approval per request);
- check exactly one approver per type;
- partial unique `(snapshot_id, approval_type) WHERE status='active'`;
- `last_event_sequence >= 0` and transactionally equal to the latest `approval_events.sequence_no`;
- FK `(tenant_id, integration_id)` to `organization_site_access`;
- trigger/transaction: request snapshot/type/customer/application/integration match the approval; snapshot `integration_id` equals application `integration_id`; request is `pending`, unexpired, unconsumed.

**Binding summary:** an approval is bound to tenant, customer, application, snapshot, approval type, approver, target integration, and expiry. The snapshot hash is inside the immutable snapshot row; approvals reference the snapshot, not a mutable payload.

**Immutability model:** the approval evidence fields (requester, approver, snapshot, customer, application, integration, type, approved_at, expires_at) are immutable. `status` and `revoked_at` are current-validity caches updated transactionally with `approval_events`; they are not the historical record. Revocation/expiry never deletes or rewrites evidence.

### 6.9 `application_annotations`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `application_id` | uuid | no | Composite FK |
| `field_key` | text | yes | Null = application-level note |
| `author_member_id` | uuid | no | FK organization_members |
| `visibility` | text | no | `staff` or `reviewer` (customer never sees in MVP) |
| `body` | text | no | Length limit; no secrets |
| `created_at` | timestamptz | no | |

Constraints: index `(tenant_id, application_id, created_at)`; append-only in MVP; no customer read.

### 6.10 `application_status_history`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `application_id` | uuid | no | Composite FK |
| `from_status` | application_status | yes | Null on creation |
| `to_status` | application_status | no | |
| `actor_member_id` | uuid | yes | FK organization_members |
| `actor_customer_user_id` | uuid | yes | FK customer_portal_users |
| `reason` | text | yes | |
| `created_at` | timestamptz | no | |

Append-only.

### 6.11 `approval_events`

Append-only approval lifecycle history. The current status cache on `approvals` must be transactionally consistent with the latest event.

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `approval_id` | uuid | no | Composite FK `(tenant_id, approval_id)` to `approvals(tenant_id, id)` |
| `job_id` | uuid | yes | Composite FK `(tenant_id, job_id)` to `jobs(tenant_id, id)`; required for worker events |
| `sequence_no` | integer | no | Monotonic per approval; starts at 1 |
| `event_type` | approval_event_type | no | created/revoked/expired |
| `actor_type` | approval_actor_type | no | staff/customer/system/worker |
| `actor_user_id` | uuid | yes | Required for staff/customer; null for system/worker |
| `actor_worker_id` | text | yes | Required for worker; authenticated worker instance ID, never client input |
| `reason` | text | yes | Human-readable, non-sensitive |
| `metadata_json` | jsonb | yes | Redacted; no document contents/PII |
| `created_at` | timestamptz | no | |

Constraints: unique `(approval_id, sequence_no)`; unique `(approval_id, event_type)` to prevent duplicate created/revoked/expired events; index `(tenant_id, approval_id, created_at)`; composite FK `(tenant_id, approval_id)` to `approvals(tenant_id, id)`; composite FK `(tenant_id, job_id)` to `jobs(tenant_id, id)`; check worker events require `job_id` + `actor_worker_id` and no `actor_user_id`, staff/customer require `actor_user_id`; append-only, no update/delete grants. Event ordering is `sequence_no`, then `created_at`, then `id`.

**Concurrency and lifecycle rules:**

1. The event function locks the `approvals` row `FOR UPDATE` before allocating `sequence_no`; it uses `last_event_sequence + 1` and updates `last_event_sequence` in the same transaction.
2. The unique constraint `(approval_id, sequence_no)` is the backstop against races; a conflict aborts the transaction, not a partial write.
3. Event insert and the `approvals.status`/`revoked_at` cache update occur in the same transaction. The cache must match the latest event.
4. `created` must exist before `revoked` or `expired`; the function checks the event history.
5. Concurrent revoke/expire attempts serialize on the approval row. The first committed terminal event wins; the second returns `409 invalid_approval_transition` and writes no event.
6. Terminal states are mutually exclusive: a revoked approval cannot later receive `expired`; an expired approval cannot later receive `revoked`. Contradictory history is rejected.
7. `actor_type=staff|customer` requires `actor_user_id`; `actor_type=worker` requires `actor_worker_id` and `job_id` derived from the authenticated job token, with null `actor_user_id`; `actor_worker_id` must match the token's worker instance and current job lease owner. `actor_type=system` may have both null but must include a request/job correlation in redacted metadata. Client-supplied actor identity is never trusted.
8. Event authorization is tenant-scoped; the event function verifies tenant/approval/actor/job authority. No direct client insert/update/delete.

**Revocation semantics:** appending `revoked` sets `approvals.status='revoked'` and `revoked_at`, preserves evidence, cancels dependent pending jobs, and prevents submission. Workers re-read current validity/events immediately before execution. An `expired` event behaves the same for authorization. Already-submitted applications cannot be unsubmitted; use the incident flow.

## 7. Integrations and submission

### 7.1 `site_integrations`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `key` | text | no | Unique slug |
| `name` | text | no | |
| `base_url` | text | no | Must match allowlist |
| `version` | integer | no | Spec version |
| `status` | integration_status | no | draft/approved/disabled |
| `allowlisted` | boolean | no | Default false |
| `tos_status` | text | no | unreviewed/approved/prohibited |
| `tos_reviewed_at` | timestamptz | yes | |
| `selector_version` | text | yes | |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |

Global reference table; no customer data.

### 7.2 `organization_site_access`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `integration_id` | uuid | no | FK site_integrations |
| `enabled` | boolean | no | Default false |
| `approved_by_member_id` | uuid | no | FK organization_members |
| `approved_at` | timestamptz | no | |
| `created_at` | timestamptz | no | |

Constraints: unique `(tenant_id, integration_id)`.

### 7.3 `submission_attempts`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `application_id` | uuid | no | Composite FK |
| `snapshot_id` | uuid | no | Composite FK |
| `integration_id` | uuid | no | Composite FK `(tenant_id, integration_id)` to `organization_site_access` |
| `job_id` | uuid | no | Composite FK jobs; unique per tenant |
| `internal_approval_id` | uuid | no | FK approvals; internal approval used |
| `customer_approval_id` | uuid | no | FK approvals; customer approval used |
| `status` | submission_status | no | pending_authorization/authorized/external_started/submitted/failed/cancelled/needs_review |
| `approval_snapshot_hash` | text | no | Must equal snapshot hash |
| `authorized_at` | timestamptz | yes | Set in the serialized authorization transaction; durable start record |
| `external_started_at` | timestamptz | yes | Dispatch intent; set before issuing external request; not proof of delivery |
| `external_request_issued_at` | timestamptz | yes | Best-effort actual request initiation; may be unknown after a crash |
| `outcome_recorded_at` | timestamptz | yes | Confirmed/failed/uncertain outcome timestamp |
| `external_reference` | text | yes | Confirmation ID |
| `receipt_json` | jsonb | yes | Redacted |
| `evidence_path` | text | yes | Screenshot/receipt object |
| `started_at` | timestamptz | yes | |
| `finished_at` | timestamptz | yes | |
| `created_at` | timestamptz | no | |

Constraints: unique `(tenant_id, job_id)`; partial unique active attempt per `(tenant_id, application_id, snapshot_id)` for statuses `pending_authorization`, `authorized`, `external_started`, `submitted`, `needs_review`; `internal_approval_id` and `customer_approval_id` must reference active approvals for the same snapshot/integration at authorization time; `authorized_at` is immutable once set. Idempotency key lives on `jobs` and is unique per tenant; no second authorization for the same job.

**Authorization record:** the `submission_attempts` row transitioned to `authorized` (with `authorized_at`, both approval IDs, snapshot hash, integration, job) is the durable database record that authorizes the attempt. It does not make the external website action atomic with the database. The worker sets `external_started_at` (dispatch intent) only after the authorization transaction commits, and `external_request_issued_at` only when it initiates the request. Neither proves delivery; confirmed submission requires receipt/reference evidence. If a crash leaves `authorized` without a known external send, reconcile before resuming.

**Lock protocol:** authorization and revocation lock affected applications in ascending `id` order, then approval rows in ascending approval `id` order, then affected jobs/submission attempts in ascending `id` order. Deadlock/serialization failures retry with bounded backoff or fail closed; no partial authorization/event/cache state.

## 8. Jobs and AI

### 8.1 `jobs`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `job_type` | job_type | no | ai_extract/ai_map/submit |
| `status` | job_status | no | queued/running/succeeded/failed/cancelled/dead |
| `idempotency_key` | text | no | |
| `payload_ref` | jsonb | no | IDs only; no raw PII |
| `attempts` | integer | no | Default 0 |
| `max_attempts` | integer | no | Default 3 |
| `available_at` | timestamptz | no | |
| `locked_at` | timestamptz | yes | |
| `locked_by` | text | yes | Worker ID |
| `cancel_requested_at` | timestamptz | yes | |
| `last_error` | text | yes | Redacted |
| `created_by_member_id` | uuid | yes | FK organization_members |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |

Constraints: unique `(tenant_id, idempotency_key)`; unique `(tenant_id, id)` (for `approval_events` job FK); index partial `(status, available_at) WHERE status='queued'`.

**Cancellation/retry rules:** `queued` cancels to `cancelled`; `running` before external action aborts to `cancelled`; after `submission_attempts.status='external_started'`, do not retry blindly; record outcome and use `needs_review` on the attempt. A known pre-start failure may return to `queued`; a confirmed success is `succeeded`; `dead` is terminal. `submission_attempts` and `job_status` are distinct; do not infer one from the other.

### 8.2 `job_attempts`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `job_id` | uuid | no | Composite FK |
| `attempt_no` | integer | no | |
| `status` | job_status | no | |
| `error` | text | yes | Redacted |
| `started_at` | timestamptz | no | |
| `finished_at` | timestamptz | yes | |

### 8.3 `ai_runs`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `application_id` | uuid | yes | Composite FK |
| `purpose` | text | no | extract/map |
| `provider` | text | no | |
| `model` | text | no | |
| `prompt_version` | text | no | |
| `input_refs_json` | jsonb | no | Document/version IDs |
| `output_json` | jsonb | yes | May be redacted/encrypted |
| `output_sha256` | text | yes | |
| `status` | text | no | succeeded/failed/rejected |
| `token_count` | integer | yes | |
| `cost_cents` | integer | yes | |
| `created_by_member_id` | uuid | yes | |
| `created_at` | timestamptz | no | |

## 9. Audit

### 9.1 `audit_events`

| Column | Type | Null | Constraints / notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `tenant_id` | uuid | no | FK organizations |
| `actor_type` | text | no | staff/customer/system/worker |
| `actor_user_id` | uuid | yes | Auth user |
| `actor_member_id` | uuid | yes | FK organization_members |
| `actor_customer_user_id` | uuid | yes | FK customer_portal_users |
| `action` | text | no | Stable action key |
| `target_type` | text | no | customer/document/application/etc. |
| `target_id` | uuid | yes | |
| `outcome` | text | no | allowed/denied/error |
| `request_id` | text | yes | Correlation |
| `ip_hash` | text | yes | Minimized |
| `metadata_json` | jsonb | yes | Redacted; no document content |
| `prev_hash` | text | yes | Optional hash chain |
| `event_hash` | text | yes | Optional tamper evidence |
| `created_at` | timestamptz | no | |

Insert-only; no update/delete grants.

> **Audit impact (U-29 approved 2026-12-14):** the hash chain and append-only rule are approved. `tenant_id` must become nullable (or customer events need a separate chained stream) because customer registration/profile/vault events may have no tenant. Independent checkpoints/anchors, verification jobs, and customer-safe read views are required.

## 10. Enums

| Enum | Values |
|---|---|
| `staff_role` | owner, admin, operator, reviewer |
| `member_status` | invited, active, suspended, removed |
| `invitation_type` | staff, customer |
| `customer_status` | active, archived, deletion_requested, deleted |
| `verification_status` | unverified, pending, verified, failed |
| `assignment_role` | operator, reviewer |
| `agreement_status` | pending, accepted, revoked, expired |
| `agreement_capture_method` | portal, assisted_signed, guardian |
| `document_processing_status` | pending_upload, uploaded, validating, scanning, available, quarantined |
| `document_retention_status` | active, archived, deletion_requested, deleted, purged |
| `scan_verdict` | clean, suspicious, malicious, error |
| `consent_purpose` | document_storage, ai_extraction, ai_form_filling, external_submission, analytics, marketing |
| `consent_status` | granted, revoked, expired |
| `consent_capture_method` | portal, assisted_signed, guardian |
| `form_status` | draft, published, active, archived |
| `field_type` | text, number, date, email, select, checkbox, file |
| `application_status` | draft, in_preparation, awaiting_internal_review, changes_requested, awaiting_customer_approval, approved, submission_queued, submitting, submitted, failed, needs_review, cancelled |
| `value_source` | user, ai, import |
| `approval_type` | internal_review, customer |
| `approval_request_status` | pending, approved, declined, expired, revoked |
| `approval_status` | active, revoked, expired |
| `approval_event_type` | created, revoked, expired |
| `approval_actor_type` | staff, customer, system, worker |
| `job_type` | ai_extract, ai_map, submit |
| `job_status` | queued, running, succeeded, failed, cancelled, dead |
| `submission_status` | pending_authorization, authorized, external_started, submitted, failed, cancelled, needs_review |
| `integration_status` | draft, approved, disabled |

## 11. Cross-check requirement

Every table in `database-erd.md` appears here; every tenant-owned table has `tenant_id`; every composite relationship listed in the ERD has a corresponding constraint note. This dictionary is design-only and does not claim a schema exists.

## 12. No implementation claim

No table, column, constraint, enum, index, or migration exists. This is a data dictionary for a proposed schema, not evidence of a working database.
