# FormPilot AI — Tenant Model

**Status:** Proposed; Gate 5A domain contracts implemented locally
**Version:** 1.1
**Last updated:** 2026-12-13
**Related:** ADR-001, ADR-002, ADR-003; `rls-policy-matrix.md`; `database-erd.md`
**Implementation state:** Domain contracts implemented locally; database/RLS not implemented.

---

## 1. Definitions

| Term | Definition |
|---|---|
| **Tenant** | An organization. The hard isolation boundary for all data and operations. |
| **Organization** | The business workspace. Owns customers, documents, forms, applications, jobs, and audit. |
| **Staff user** | An `auth.users` identity with an `organization_members` row and a staff role. |
| **Customer** | A tenant-owned record representing the end client/data subject. |
| **Customer identity** | A permanent, shop-independent `CustomerId` for the same person across participating shops. It is an identifier, never an authorization credential. |
| **Shop-customer link** | A tenant-scoped `ShopCustomerLink` connecting the permanent customer identity to one shop. |
| **Customer portal user** | An `auth.users` identity linked to one customer per organization in MVP. |
| **Assignment** | A row in `customer_assignments` linking a staff member to a customer as Operator or Reviewer. |
| **Tenant context** | The organization derived server-side for the current request, never taken from the client as authoritative. |

**Canonical key:** `tenant_id` references `organizations(id)` and is present on every tenant-owned row. This is the database isolation key even though the product calls the entity an organization.

> **Gate 5A permanent-identity overlay:** The approved business direction adds a permanent `CustomerId` that is independent of any shop. The existing tenant-owned `customers` row remains the shop-local link; it must reference the global customer identity rather than define it. A `CustomerId` alone never authorizes access. Cross-shop access requires a purpose-specific `ShopAccessGrant`; shop A must not automatically access shop B's activity or documents. Shared contracts: `packages/shared/src/customer-identity.ts`, `packages/shared/src/shop-authorization.ts`, and `packages/shared/src/domain-ids.ts`.

## 2. Hierarchy

```text
Organization (tenant)
├── organization_members
│   ├── Owner
│   ├── Admin
│   ├── Operator ── customer_assignments
│   └── Reviewer ── customer_assignments
├── customers
│   ├── customer_portal_users (0..1 primary in MVP)
│   ├── customer_profile_fields
│   ├── customer_assignments
│   ├── service_agreements (contract evidence, not consent)
│   ├── documents → document_versions → document_scans
│   ├── consents
│   ├── legal_holds
│   └── applications
│       ├── application_values
│       ├── application_snapshots
│       │   ├── approval_requests
│       │   └── approvals
│       ├── application_status_history
│       ├── ai_runs
│       └── submission_attempts
├── form_templates → form_template_versions → form_fields
├── organization_site_access → site_integrations
├── jobs → job_attempts
├── invitations
└── audit_events
```

A one-person business is an organization with one Owner. There is no separate personal-workspace tenancy model. **Status: Proposed (P-01).**

## 3. Principal separation

| Principal | Auth context | Authoritative scope |
|---|---|---|
| Staff | Staff session + active organization | `organization_members` role + `customer_assignments` |
| Customer | Portal session | Linked `customer_id` + `tenant_id` |
| Worker | Short-lived job token | One `job_id`, `tenant_id`, `application_id` |
| System | Service role in trusted runtime | Explicit operation, audited |

A customer principal cannot call staff endpoints. A staff principal cannot use customer consent/approval endpoints as the customer. The same human may hold both identities, but they are separate sessions and contexts.

## 4. Isolation invariants

These are mandatory and testable:

1. Every tenant-owned table has `tenant_id NOT NULL`.
2. `customers` has a unique constraint on `(tenant_id, id)` so child tables can use composite FKs.
3. Child tables reference parents with `(tenant_id, parent_id)`, not just `parent_id`.
4. Unique constraints include `tenant_id` where uniqueness is tenant-scoped.
5. No request body, query string, or header may select the authoritative tenant. The server derives it from the session and active membership.
6. RLS is enabled and forced on every tenant table.
7. API authorization checks tenant, role, assignment, consent, approval, and state.
8. Storage paths begin with `tenants/{tenant_id}/customers/{customer_id}/...`; policies verify both IDs.
9. Jobs carry tenant/customer/application references and a signed job token; workers cannot list or query arbitrary tenants.
10. Audit events include `tenant_id` and actor identity; cross-tenant audit reads are denied.
11. Exports, search, notifications, and error messages must not reveal cross-tenant existence.
12. Two-tenant isolation is a release gate, not a one-time review.

## 5. Membership and role rules

- A user may be a member of multiple organizations; each membership has one role.
- At least one active Owner must always remain. The last Owner cannot be removed or demoted. Whether multiple Owners are allowed is unresolved.
- Admin may invite/remove Operator/Reviewer and manage customers/settings, but cannot remove an Owner or delete the organization.
- Operator and Reviewer access is limited to assigned customers.
- A Reviewer cannot approve an application they prepared or last edited.
- Role changes and membership removals are audited with before/after values.
- Removed members lose access immediately; sessions are revalidated per request or revoked.

## 6. Customer lifecycle

### 6.1 Intake

1. Owner/Admin/assigned Operator creates a customer record under the tenant; the permanent global Customer ID is created or linked, not duplicated.
2. The system records `identity_verification_status` and method (method unresolved, U-04).
3. The customer is assigned to an Operator and optionally a Reviewer.
4. The customer may be invited to the portal (magic link + OTP proposed).

### 6.2 Portal identity

- One primary portal user per customer in MVP.
- Invitation token is single-use, expiring, and bound to the customer, tenant, and email.
- The portal user can view only their own global profile, vault documents, applications they are authorized for, consent, and approvals.
- A customer may be linked to different organizations with the same email through `shop_customer_links`; the permanent identity is shared, not duplicated.
- A Customer ID alone never authorizes staff access; tenant/shop/assignment and customer authorization are required.

### 6.3 Offboarding and deletion

- Customer account deletion begins on request; access is revoked immediately.
- All account-associated personal data, profile, document metadata, versions, and objects are deleted within a maximum of 7 days, earlier when possible (approved 2026-12-14).
- A legal hold must not silently override the seven-day requirement; any conflict requires legal/owner review.
- Documents, applications, AI runs, and audit follow separate retention rules; exact retention beyond the approved deletion requirement remains open.
- Backup copies expire according to provider backup retention; physical deletion is provider-controlled and must not be claimed as guaranteed.
- Organization deletion removes tenant contexts/grants/applications, not customer-owned vault data unless the customer requests deletion or a verified legal requirement exists.
- Customer export includes profile, documents metadata, applications, consents, and approvals.

## 7. Organization lifecycle

- Creation: creator becomes Owner.
- Deletion: Owner-only, grace period, export, membership revocation, storage cleanup, audit. Grace period unresolved (U-24).
- Ownership transfer: Owner-only, explicit confirmation, audit.
- Organization suspension: blocks new jobs and submissions; preserves data for recovery.
- No cross-tenant data movement without a dedicated portability flow (U-12).

## 8. Staff offboarding

1. Revoke membership or mark inactive.
2. Reassign customers/applications to another staff member.
3. Invalidate sessions.
4. Preserve audit history; do not delete actor identity references.
5. Audit the offboarding and reassignment.

A former staff member must not retain access through an old invite, portal link, or long-lived token.

## 9. Cross-organization users

- A user may be staff in Org A and a customer in Org B.
- The active context determines authorization; no permission or data crosses contexts.
- A user may be staff in two organizations; switching organizations requires a new tenant context and re-evaluation of role/assignment.
- Cross-organization copying is not a supported feature in MVP.

## 10. Data ownership

- The organization is the operational controller of customer records.
- The customer remains the data subject with rights of access, correction, deletion request, consent withdrawal, and complaint.
- Service delivery is documented by a `service_agreements` record; it is not AI/submission consent.
- FormPilot acts as processor/platform; legal allocation is unresolved (U-08).
- Customer documents and application data are never used for model training or cross-customer analytics without separate lawful basis.

## 11. Enforcement layers

| Layer | Enforces |
|---|---|
| API | Principal type, active tenant, role, assignment, consent, approval, state machine |
| PostgreSQL RLS | Tenant and customer row scope; assignment scope where expressible |
| Storage policies | Tenant/customer/document/version path and operation |
| Worker | Job-scoped token; revalidates tenant, consent, approval before action |
| UI | Hides unavailable actions; never authoritative |

## 12. Edge cases

| Case | Rule |
|---|---|
| Last Owner leaves | Block; require ownership transfer first |
| Admin tries to remove Owner | Deny |
| Operator accesses unassigned customer | 404/deny; audit security event |
| Customer portal link forwarded | OTP + expiry + notification; flag suspicious access |
| Reviewer prepared the application | Cannot record internal approval |
| Customer revokes consent mid-job | Cancel/block job; quarantine output |
| Staff belongs to two agencies | Separate tenant contexts; no data copy |
| Organization deleted while jobs run | Cancel jobs, revoke tokens, retain audit per policy |
| Customer requests deletion during legal hold | Escalate for legal/owner review; do not silently delay the approved seven-day deletion |

## 13. Open items

- U-04 customer identity verification level.
- U-07 deletion requirement is approved (maximum 7 days); legal-hold override and backup-erasure guarantee remain open.
- U-12 customer portability between organizations.
- U-16 solo-operator review policy.
- U-24 organization deletion grace period.
- D-07 staff authorization and D-08 storage architecture (vault).
- U-19R remaining format/quota/page/pixel limits.

See `../architecture/customer-document-vault-owner-decisions.md` for the authoritative 2026-12-14 approvals.

## 14. No implementation claim

This model is a design specification. No schema, RLS policy, or tenant-isolation test exists yet.
