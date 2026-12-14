# FormPilot AI — RLS Policy Matrix

**Status:** Local RLS implemented and tested against a disposable Supabase/PostgreSQL 17.12 stack; hosted RLS not applied
**Version:** 1.3
**Last updated:** 2026-12-13
**Related:** `role-permission-matrix.md`, `database-erd.md`, `api-contract.md`, `customer-identity-profile-schema.md`, `customer-account-deletion.md`
**Implementation state:** RLS policies for the identity/profile slice and the customer deletion lifecycle are applied locally. Both disposable-database test plans passed. The rest of this matrix remains a design target.

> **RLS status:** `customer_identity_profile_rls.sql` and `customer_deletion_lifecycle_rls.sql` both passed against local PostgreSQL 17.12. No hosted Supabase RLS was applied.
>
> **Deletion block:** `20261213130100_customer_deletion_rls.sql` adds `not public.customer_deletion_is_pending(customer_id)` to every authenticated customer/profile select policy. Deletion tables have no authenticated policies; they are service-role/trusted-worker only.

---

## 1. Principles

1. RLS is **defense-in-depth**, not the primary authorization layer. The trusted API enforces business rules (consent, approval, state machine).
2. Every tenant-owned table has RLS enabled and forced.
3. Policies are deny-by-default: no policy means no access.
4. Staff and customer access are separate predicates.
5. Assignment scope applies to Operators and Reviewers.
6. `service_role` bypasses RLS by design and is restricted to trusted server operations.
7. No client can set `tenant_id` authoritatively; the API derives it.
8. Storage policies scope bucket, path, tenant, customer, and operation.

## 2. Helper functions

All helpers should be `STABLE`, use `auth.uid()`, and run with a safe `search_path`. `SECURITY DEFINER` helpers require restricted execute grants.

| Helper | Returns | Meaning |
|---|---|---|
| `current_user_id()` | uuid | `auth.uid()` |
| `is_staff_member(p_tenant uuid)` | boolean | Active membership in tenant |
| `has_staff_role(p_tenant uuid, p_roles staff_role[])` | boolean | Active membership with one of the roles |
| `current_member_id(p_tenant uuid)` | uuid | Active membership ID |
| `is_owner_or_admin(p_tenant uuid)` | boolean | Owner or Admin |
| `is_assigned(p_tenant uuid, p_customer uuid, p_roles assignment_role[])` | boolean | Active assignment to customer in role |
| `is_customer_user(p_tenant uuid, p_customer uuid)` | boolean | Auth user is linked primary/active portal user |
| `can_access_customer(p_tenant uuid, p_customer uuid)` | boolean | Owner/Admin OR assigned staff OR customer user |
| `can_manage_customer(p_tenant uuid, p_customer uuid)` | boolean | Owner/Admin OR assigned Operator |
| `can_review_customer(p_tenant uuid, p_customer uuid)` | boolean | Assigned Reviewer |
| `has_active_consent(p_tenant uuid, p_customer uuid, p_purpose consent_purpose)` | boolean | Granted, unexpired, current policy |
| `is_current_snapshot(p_application uuid, p_snapshot uuid)` | boolean | Snapshot is application's current snapshot |
| `is_reviewer_for(p_application uuid)` | boolean | Assigned Reviewer and not preparer |

Helper functions must not leak row existence; callers should return 404 for unauthorized resource IDs.

## 3. Table policy matrix

Legend: **S** select, **I** insert, **U** update, **D** delete; `—` no client policy (service only); `own` customer-owned row; `assigned` assignment scope.

### 3.1 Identity and tenancy

| Table | Operation | Policy predicate |
|---|---|---|
| `organizations` | S | `is_staff_member(id)` only. Customers receive minimal organization name/logo through a restricted `organization_public_view` or RPC, not the base table. |
| | U | `is_owner_or_admin(id)`; ownership transfer/deletion via dedicated Owner-only RPC |
| | I/D | — (server/service only) |
| `profiles` | S | `user_id = auth.uid()` OR `EXISTS (organization_members m1 JOIN organization_members m2 ON m1.tenant_id=m2.tenant_id WHERE m1.user_id=auth.uid() AND m2.user_id=profiles.user_id AND m1.status='active' AND m2.status='active')` |
| | U | `user_id = auth.uid()` |
| | I/D | — |
| `organization_members` | S | `is_staff_member(tenant_id)` |
| | I | `is_owner_or_admin(tenant_id)`; Admin cannot insert owner |
| | U | `is_owner_or_admin(tenant_id)`; Admin cannot modify owner; owner demotion blocked if last |
| | D | `is_owner_or_admin(tenant_id)`; Admin cannot delete owner; last owner blocked |
| `invitations` | S | `is_owner_or_admin(tenant_id)` |
| | I | `is_owner_or_admin(tenant_id)`; Admin cannot invite owner |
| | U/D | — (accept/revoke via server RPC) |

### 3.2 Customers

| Table | Operation | Policy predicate |
|---|---|---|
| `customers` | S | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, id, ARRAY['operator','reviewer'])` OR `is_customer_user(tenant_id, id)` |
| | I | — direct client insert denied. Creation goes through `create_customer` RPC, which checks Owner/Admin/Operator and auto-assigns the creator as Operator in the same transaction. |
| | U | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, id, ARRAY['operator'])`; customer updates only via RPC |
| | D | — (soft delete via Owner/Admin RPC) |
| `customer_portal_users` | S | `is_owner_or_admin(tenant_id)` OR `auth_user_id = auth.uid()` |
| | I/U/D | — (server invite/revoke only) |
| `customer_profile_fields` | S | `can_access_customer(tenant_id, customer_id)` |
| | I/U | `can_manage_customer(tenant_id, customer_id)`; customer own via RPC only |
| | D | — (retention/server only) |
| `customer_assignments` | S | `is_owner_or_admin(tenant_id)` OR `member_id = current_member_id(tenant_id)` |
| | I/U/D | `is_owner_or_admin(tenant_id)` |
| `service_agreements` | S | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator','reviewer'])` OR `is_customer_user(tenant_id, customer_id)` |
| | I | `is_customer_user(tenant_id, customer_id)` via portal RPC; assisted acceptance via audited RPC only |
| | U | Status transitions only via RPC; no reconstructing acceptance |
| | D | — (retain evidence) |

### 3.3 Documents

> **Approved ownership overlay (2026-12-14, A-27):** vault documents are customer-owned. Tenant-wide predicates below (`is_owner_or_admin(tenant_id)`) are **not sufficient** for customer-owned documents. Staff access must require tenant/shop context + assignment + active shop grant + an active per-application customer authorization. Customer access is by authenticated ownership; a Customer ID never authorizes staff. This matrix is retained as historical design pending D-07/D-08.

| Table | Operation | Policy predicate |
|---|---|---|
| `documents` | S | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator','reviewer'])` OR `is_customer_user(tenant_id, customer_id)` |
| | I | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator'])`; customer own via upload RPC |
| | U | `is_owner_or_admin(tenant_id)`; metadata only; no version overwrite |
| | D | — (soft delete via Owner/Admin RPC) |
| `document_versions` | S | Same as `documents` via `EXISTS` parent |
| | I | Via server upload completion only; no direct client insert |
| | U/D | — (immutable) |
| `document_scans` | S | Same as parent document |
| | I/U/D | — (scanner/service only) |
| `legal_holds` | S/I/U | `is_owner_or_admin(tenant_id)` |
| | D | — (release via RPC; retained) |

### 3.4 Consent

| Table | Operation | Policy predicate |
|---|---|---|
| `consent_policies` | S | `auth.uid() IS NOT NULL` (global policy text; no PII) |
| | I/U/D | — (service only; immutable) |
| `consents` | S | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator','reviewer'])` OR `is_customer_user(tenant_id, customer_id)` |
| | I | `is_customer_user(tenant_id, customer_id)` only; assisted capture via `SECURITY DEFINER` RPC |
| | U | `is_customer_user(tenant_id, customer_id)` and status transition to revoked only; prefer RPC |
| | D | — (evidence retained) |

### 3.5 Forms

| Table | Operation | Policy predicate |
|---|---|---|
| `form_templates` | S | `is_staff_member(tenant_id)` |
| | I/U | `is_owner_or_admin(tenant_id)` |
| | D | — (archive via update) |
| `form_template_versions` | S | `is_staff_member(tenant_id)` |
| | I | `is_owner_or_admin(tenant_id)` |
| | U | `is_owner_or_admin(tenant_id)` and status draft only; published immutable |
| | D | — |
| `form_fields` | S | `is_staff_member(tenant_id)` |
| | I/U | `is_owner_or_admin(tenant_id)` and parent version draft |
| | D | — |

### 3.6 Applications

| Table | Operation | Policy predicate |
|---|---|---|
| `applications` | S | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator','reviewer'])` OR `is_customer_user(tenant_id, customer_id)` |
| | I | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator'])` |
| | U | API state machine only; staff assigned/owner/admin; customer no direct update |
| | D | — |
| `application_values` | S | Same as parent application |
| | I/U | `can_manage_customer(tenant_id, customer_id)`; Reviewer annotate only via separate table/RPC; customer no direct edit |
| | D | — |
| `application_annotations` | S | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator','reviewer'])` via application; customer denied |
| | I/U | Assigned Reviewer or Owner/Admin; author = current member; no customer writes |
| | D | — (append-only in MVP) |
| `application_snapshots` | S | Same as parent application |
| | I | Server snapshot function only; must bind tenant, customer, application, integration, and immutable payload/hash |
| | U/D | — (immutable) |
| `approval_requests` | S | Staff assigned/owner/admin OR `is_customer_user` for customer requests |
| | I | Server RPC only; binds snapshot, customer, application, integration, type, approver, expiry, and token hash |
| | U | Server consume/expire only; single-use |
| | D | — |
| `approvals` | S | Staff assigned/owner/admin OR customer own |
| | I | Server RPC only; must reference consumed `approval_request_id`, current snapshot, matching customer/application/integration; internal: assigned Reviewer and not preparer; customer: own link + active `external_submission` consent |
| | U | Server event function only; updates status cache/revoked_at, never evidence fields |
| | D | — (never delete evidence) |
| `approval_events` | S | Staff assigned/owner/admin OR customer own via approval ownership |
| | I | `SECURITY DEFINER` event function only; locks approval row, allocates `sequence_no`, inserts event and updates status cache in one transaction; worker events require authenticated job-token `job_id`/`actor_worker_id` matching the job lease; client actor input is not trusted |
| | U/D | — (append-only; unique `(approval_id, sequence_no)` and `(approval_id, event_type)`) |
| `application_status_history` | S | Same as parent application |
| | I | API/server only |
| | U/D | — (append-only) |

### 3.7 Integrations and submission

| Table | Operation | Policy predicate |
|---|---|---|
| `site_integrations` | S/I/U/D | — (API/service only; clients receive allowlisted metadata via API) |
| `organization_site_access` | S | `is_staff_member(tenant_id)` |
| | I/U/D | `is_owner_or_admin(tenant_id)` |
| `submission_attempts` | S | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator'])` via application; customer sees limited status via view |
| | I/U | `SECURITY DEFINER` serialized authorization/submission function or service only; no client writes; `authorized` requires revalidated approvals/consent/snapshot/integration |
| | D | — |

### 3.8 Jobs, AI, audit

| Table | Operation | Policy predicate |
|---|---|---|
| `jobs` | S/I/U/D | — (service/worker via scoped function only) |
| `job_attempts` | S/I/U/D | — (service only) |
| `ai_runs` | S | `is_owner_or_admin(tenant_id)` OR `is_assigned(tenant_id, customer_id, ARRAY['operator'])` via application; no raw output to customer |
| | I/U/D | — (service only) |
| `audit_events` | S | `is_owner_or_admin(tenant_id)` OR (`is_staff_member` and actor_member_id = current_member_id) OR (`is_assigned` and target application belongs to assigned customer) OR (`is_customer_user` and actor_customer_user_id = own portal user) |
| | I | `SECURITY DEFINER` audit function only |
| | U/D | — (append-only) |

## 4. Write-path rules

- Direct client writes are minimized. Use RPCs for:
  - customer profile updates,
  - service agreement acceptance,
  - consent grant/revoke,
  - assisted consent,
  - document registration completion,
  - snapshot creation (server-only),
  - approval request/consume,
  - approval record,
  - approval event emit (revoke/expire),
  - submission enqueue,
  - customer deletion request.
- RPCs must re-check API-level authorization, not merely rely on RLS.
- All RPCs validate tenant/customer/application IDs against the session.
- `SECURITY DEFINER` functions: `SET search_path = ''`, `REVOKE ALL FROM PUBLIC`, grant only to `authenticated` or `service_role` as needed, and authorize the caller explicitly.

## 5. Storage policies

Bucket: `documents` (private). Path convention (pre-approval design; D-08 not approved):

```text
tenants/{tenant_id}/customers/{customer_id}/documents/{document_id}/v{version_no}/{random}.{ext}
```

> The tenant prefix contradicts approved customer ownership (A-27). A customer-scoped path is recommended in `../architecture/customer-identity-vault-reconciliation.md`; the final path requires D-08 approval. No bucket or path is created by documentation tasks.

| Operation | Policy |
|---|---|
| SELECT (download) | Authenticated staff with `can_access_customer` OR customer `is_customer_user`; path tenant/customer must match |
| INSERT (upload) | Owner/Admin/assigned Operator or customer own, via signed upload path; validate path prefix |
| UPDATE | Deny; no overwrite |
| DELETE | Deny to clients; server retention process only |

Additional:
- No public bucket.
- Signed URL TTL short (proposed 60–300 seconds).
- Quarantine bucket for failed scans; only service role.
- `storage.objects` policies must parse `storage.foldername(name)` and compare to tenant/customer.
- Downloads emit audit events.

## 6. Customer portal restrictions

- Customer session can select only own `customers` row, own documents/versions, own applications (read-only), own consents, own approvals, own status history.
- Customer cannot read staff notes, internal audit details, AI raw output, job internals, other customers, or organization-wide lists.
- Organization name/logo exposed through a restricted view/RPC, not the full `organizations` row.
- Customer approval writes go through a server RPC that validates snapshot hash and consent.

## 7. Required RLS tests

| Test | Expected |
|---|---|
| Anonymous select on every tenant table | Denied |
| Org A staff select Org B customer | Denied/zero rows |
| Operator select unassigned customer | Denied/404 |
| Reviewer select assigned customer | Allowed |
| Reviewer select unassigned customer | Denied |
| Customer select another customer | Denied |
| Customer select own application | Allowed read-only |
| Customer update application value | Denied |
| Staff insert consent | Denied (except assisted RPC) |
| Staff approve as customer | Denied |
| Reviewer approve own prepared application | Denied |
| Approval on stale snapshot | Denied |
| Submission without active consent | Denied |
| Expired approval | Denied |
| Revoked approval authorizes submission | Denied |
| Revocation committed before submission authorization | Denied; no `authorized` attempt |
| Submission authorization after revocation | Denied by serialized transaction |
| Revocation after external start | No rollback claim; attempt marked `needs_review` |
| Blind retry of uncertain outcome | Denied; reconciliation required |
| Direct client insert submission_attempts | Denied (server only) |
| Revocation leaves pending job runnable | Denied; job cancelled/blocked |
| Direct insert into approval_events | Denied (event function only) |
| Update/delete approval event | Denied |
| Duplicate created/revoked/expired event | Denied by unique constraint |
| Concurrent revoke/expire | First wins; second returns conflict, no event |
| Revoked then expired (or reverse) | Denied as contradictory lifecycle |
| Event sequence gap/duplicate | Denied by unique `(approval_id, sequence_no)` |
| Worker event without authenticated job token | Denied |
| Client-supplied actor_worker_id spoof | Denied |
| System event without request/job correlation | Denied |
| Update/delete audit event | Denied |
| Storage path cross-tenant | Denied |
| Storage overwrite | Denied |
| Service role use from client | Impossible by configuration |

## 8. Cross-check with role matrix

The RLS predicates mirror `role-permission-matrix.md`:

- Owner/Admin: tenant-wide.
- Operator: assigned customers, preparation writes, no approval.
- Reviewer: assigned customers, read + internal approval, no silent value edits.
- Customer: own record, consent, approval, read-only application.
- Worker/system: service/job scope only.

Any divergence is a defect in either this matrix or the role matrix and must be corrected before Phase 2.

## 9. Implementation status

Local Task 2.1 identity/profile, deletion, and portal RLS policies and helper functions exist and passed disposable-database tests. A private customer-avatar bucket and Storage policies exist. The rest of this matrix remains a design specification. Hosted Supabase RLS is not applied or verified.
