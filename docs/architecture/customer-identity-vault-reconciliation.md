# Customer Identity and Document Vault — Architecture Reconciliation

**Status:** Proposed canonical model reconciled against the owner-approved global identity and customer-owned vault requirement (2026-12-14). Not an implementation authorization.
**Task:** Phase 3 — Task 14
**Baseline:** `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`
**Related:** [`customer-document-vault-owner-decisions.md`](customer-document-vault-owner-decisions.md), [`customer-document-vault-implementation-impact.md`](customer-document-vault-implementation-impact.md), [`../phase-0/customer-identity-profile-schema.md`](../phase-0/customer-identity-profile-schema.md), [`../phase-0/database-erd.md`](../phase-0/database-erd.md)

> This document resolves the **ownership contradiction** in favor of the approved product model: one global customer identity owns the profile and vault; tenants/shops/applications are contexts and authorized consumers. It does not approve staff-authorization or storage mechanics (D-07/D-08).

---

## 1. Confirmed ownership rule

| Asset | Owner | Not owner |
|---|---|---|
| Customer identity | The customer (global, persistent) | Shop, tenant, organization |
| Personal profile | The customer | Shop that assisted registration |
| Global document vault and versions | The customer | Shop that uploaded or reviews them |
| Application record | The tenant/organization running the application | Customer (customer authorizes use) |
| Staff access rights | Tenant/shop grant + assignment + customer authorization | Customer ID alone |
| Audit events | Platform record, append-only | Any party that can edit them |

A shop may upload on the customer's behalf and may be recorded as the uploader, but ownership never transfers. A tenant may own the application and its internal review data; it does not own the customer's profile or vault.

---

## 2. Canonical conceptual model

```text
auth.users
   │ 1:1 mapping
   ▼
customer_auth_identities ──────────────► customer_identities (global Customer ID)
                                              │
                        ┌─────────────────────┼──────────────────────────┐
                        ▼                     ▼                          ▼
             customer_profile_versions   customer_documents      shop_customer_links
                        │                     │                    │            │
                        ▼                     ▼                    ▼            ▼
             customer_profile_fields   customer_document_versions   tenant/shop   shop_access_grants
                                              │
                                              ├── customer_document_scans
                                              ├── customer_document_objects (deletion index)
                                              └── customer_document_contexts
                                                          │
                                                          ▼
                                                   applications (tenant-owned)
                                                          │
                                                          ▼
                                           customer_access_authorizations
                                          (application + selected scope + expiry)
```

Entities:

- **Global Customer Identity** — `customer_identities`. Implemented locally. One row per person, shop-independent. Identifier only, never authorization.
- **Customer Auth Mapping** — `customer_auth_identities`. Implemented locally. Maps Supabase Auth subject to one customer.
- **Customer Profile** — `customer_profile_versions` + `customer_profile_fields`. Implemented locally. Customer-global, append-only versions.
- **Shop Customer Link** — `shop_customer_links`. Implemented locally. Tenant/shop-scoped relationship; not an authorization.
- **Shop Access Grant** — `shop_access_grants`. Implemented locally. Purpose-specific shop-level grant (`profile.read`, `documents.read`, etc.). It is necessary but **not sufficient** for per-application document access.
- **Global Document Vault** — proposed `customer_documents`; `customer_id` only, no `tenant_id`. Replaces the logical tenant-owned `documents` ownership.
- **Document Version** — proposed `customer_document_versions`; immutable; `customer_id` + `document_id`; SHA-256, MIME, size, storage key, uploader provenance, processing/scan state.
- **Document Scan** — proposed `customer_document_scans`; append-only verdicts.
- **Deletion Index** — existing `customer_document_objects`; remains the storage-object deletion index and must stay consistent with versions.
- **Document Context** — proposed `customer_document_contexts`; links a document/version to a tenant, shop, and/or application. Context never transfers ownership.
- **Application** — tenant-owned application record (logical today).
- **Application Document Context** — proposed link from an application to the exact document version used, with purpose and snapshot reference.
- **Customer Access Authorization** — proposed `customer_access_authorizations`; customer-issued, per-application, selected-scope, purpose-limited, expiring, revocable. This is the missing piece between a shop grant and actual document access.
- **Audit Event** — append-only, hash-chained; actor + tenant/shop where applicable + customer + action + outcome.

---

## 3. Authorization chain

Staff access to a vault document requires **all** of:

1. Authenticated staff identity and active organization membership.
2. Active `shop_customer_links` row for the customer in the staff's tenant/shop.
3. Active `shop_access_grants` purpose covering the operation (`documents.read` / `documents.write`).
4. Active assignment or role permission for that customer/application.
5. An active `customer_access_authorizations` grant for the specific application, purpose, and document scope.
6. The document/version in an allowed state (not deleted, not quarantined, clean scan).
7. No revocation, expiry, or pending-deletion block.

A Customer ID alone fails at step 2. Tenant membership alone fails at step 3/4. A shop-level grant alone fails at step 5. This is the concrete meaning of “Customer ID alone must never authorize.”

Customer access requires only authenticated ownership (`customer_auth_identities` → `customer_identities`) and a non-deleted, non-purged document state.

---

## 4. Application access versus vault ownership

- Applications are tenant-owned work products. They reference customer profile/document data through explicit links.
- The vault is customer-owned and persists across shops. A new application creates new contexts and new authorization.
- An application may use a selected profile subset and selected document versions; it does not receive the whole vault.
- Document versions referenced by an application snapshot are immutable; later vault replacements create new versions.
- Revoking an authorization blocks future staff access and new application use; it does not rewrite already-submitted application evidence, which must be handled by retention/audit policy.
- Organization deletion removes the organization's applications, contexts, and grants. It does not delete the customer-owned vault unless the customer also requests deletion or a verified legal requirement exists.

---

## 5. Conflicts identified in current architecture

| Conflict | Where | Current state | Reconciliation |
|---|---|---|---|
| Global vs tenant-owned customer | `docs/phase-0/database-erd.md` `customers.tenant_id` | Logical `customers` is tenant-owned, while `customer_identities` is global | Keep `shop_customer_links` as the tenant/shop relationship; treat `customers` as superseded or redefine it as the shop-local link |
| Tenant-owned documents | ERD/data dictionary `documents.tenant_id`, `(tenant_id, customer_id)` | Contradicts customer-owned vault | Replace ownership with `customer_documents.customer_id`; tenant belongs on contexts, not document identity |
| Tenant-scoped version paths | `document_versions.storage_path`, lifecycle `tenants/{tenant}/...` | Bakes tenant ownership into storage | Defer path to D-08; recommended customer-scoped path, no tenant in object identity |
| Broad tenant access | `rls-policy-matrix.md` `documents` policy allows `is_owner_or_admin(tenant_id)` tenant-wide | Contradicts per-application authorization | Require context + assignment + shop grant + per-application authorization |
| Shop grant as access | `shop_access_grants` purposes include `documents.read/write` | Grant is shop-level and has no application/document scope | Keep as prerequisite; add per-application authorization with selected documents and expiry |
| Deletion scope | `customer_document_objects` indexes objects only | No metadata/version rows yet | Extend deletion steps/targets when vault tables exist; verify before completion |
| Audit tenant requirement | logical `audit_events.tenant_id NOT NULL` | Customer-only events have no tenant | Allow nullable tenant, require `customer_id` and actor; keep hash-chain integrity |
| Category/type vocabulary | shared contract categories vs UI broad categories vs logical `doc_type` | Three vocabularies | D-09 remains proposed; record as blocker, not silently unified |
| Status vocabulary | shared document status vs processing/scan/review/verification/retention | Overloaded | Separate dimensions per D-09; U-26 scan states are approved inputs |
| Profile document provenance | `customer_profile_fields.source_document_id` has no FK | No vault to reference | Add composite FK to customer-owned document/version after vault schema approval |

---

## 6. Migration implications (no migration performed)

Because the tenant-owned document schema is **logical only** (no `documents` table exists in the local migration set), the ownership correction does not require a data migration today. Implications:

- New vault tables should use the customer-owned model from the start; do not create tenant-owned `documents` first and migrate later.
- Existing `customer_document_objects` is compatible and should be retained; it may later gain a nullable `document_version_id` or be reconciled by storage key.
- `shop_access_grants` remains valid but must not be treated as the per-application authorization.
- `customer_profile_fields.source_document_id` should receive a composite FK only after the vault table is approved.
- `audit_events` needs a schema revision for nullable tenant and mandatory customer/context fields before customer-only audit events are reliable.
- Organization/shop tables and FKs (`shop_customer_links.tenant_id/shop_id`) are still missing; staff authorization cannot be implemented without them.
- Any future hosted migration requires separate approval; no hosted resource is touched.

---

## 7. Required decisions before implementation

1. **D-07** — approve the staff authorization model, including assignment and per-application authorization.
2. **D-08** — approve the storage model, path convention, and signing approach.
3. **D-09** — approve category/type/status vocabulary (or accept a documented implementation taxonomy).
4. **U-19 details** — approve image formats, quotas, page/pixel limits.
5. **U-33/U-08** — legal basis/DPA for storing and processing customer documents.
6. **Legal-hold conflict** — decide whether any legal hold can ever delay the approved seven-day deletion; the current answer is no override without explicit legal review.

Until these are recorded, implementation of vault tables, staff document RLS, storage, and upload/download remains blocked.
