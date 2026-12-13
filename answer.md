# FormPilot AI — Phase 0 v0.2
## Agency / Operator Architecture Baseline

**Status:** Proposed — supersedes v0.1 where they conflict
**Model:** B2B2C — business workspace owns customers, staff process applications on their behalf
**Scope:** Documentation only. No code, migrations, Supabase resources, or Phase 1 work.
**Related audit:** [`docs/audit/initial-static-audit-report.md`](docs/audit/initial-static-audit-report.md)

**One-sentence model:** An **organization is the tenant**; staff act inside it with role-scoped access; each **customer is a tenant-owned data subject** with a separate profile, documents, and (for consent/approval) a portal identity; AI and external submission are blocked unless the customer has granted purpose-specific consent, and submission additionally requires an internal review plus a customer approval bound to an immutable snapshot.

| Artifact | Status | Change |
|---|---|---|
| Architecture | v0.2 Proposed | Rewritten for agency/B2B2C |
| Tenant model | v0.2 Proposed | Organization tenant; customer as record + portal principal |
| Role matrix | v0.1 Proposed | New, capability-level |
| Consent model | v0.1 Proposed | Customer-granted, purpose/version scoped |
| Database ERD | v0.1 Proposed | New logical model |
| Threat model | v0.1 Proposed | New, agency-specific abuse cases |

---

# A. Architecture Update

## A.1 Principals

| Principal | Definition | Authentication | Scope |
|---|---|---|---|
| **Staff user** | Owner, Admin, Operator, or Reviewer employed/engaged by the business | Supabase Auth, staff session | One or more organizations via memberships |
| **Customer** | End client whose PII/documents/applications are managed | Supabase Auth via customer portal invitation [Proposed] | Exactly one customer record per organization in MVP |
| **Worker** | Automated Playwright/AI job runtime | Short-lived job token, no human session | Exactly one job, one tenant, one application |
| **System** | Migrations, scheduled jobs, retention | Service role in trusted server only | Explicit, audited operations |

**Key decision:** "Customer" is **not** an organization member role. It is a separate portal principal linked to a customer record. This prevents customer permissions from ever mixing with staff permissions. `[Proposed]`

## A.2 System components

| Component | Responsibility | Trust level |
|---|---|---|
| **Staff web app** | Org dashboard, customer intake, vault, forms, applications, review, audit | Untrusted browser |
| **Customer portal** | Consent, document upload, application review, approval | Untrusted browser |
| **Trusted API** | Session verification, tenant resolution, RBAC, consent/approval gates, signed URLs, job orchestration, audit emission | Trusted |
| **Supabase Auth** | Staff and customer identities, sessions, email verification | Managed identity provider |
| **Supabase PostgreSQL** | Tenant data, RLS, audit, job state | Trusted data layer |
| **Supabase Storage** | Private document objects | Trusted storage with scoped policies |
| **AI adapter** | Provider-neutral extraction/mapping, schema validation, redaction, cost control | Trusted service, untrusted output |
| **Job queue** | Durable, idempotent AI and submission jobs | Trusted infrastructure |
| **Browser worker** | Isolated Playwright execution against allowlisted integrations | Constrained, semi-trusted |
| **Integration registry** | Versioned site specifications, allowlist, ToS status, test status | Trusted configuration |
| **Audit/observability** | Append-only events, redacted logs, metrics, alerts | Trusted, restricted read |

## A.3 Primary workflows

**Staff onboarding**
1. Owner signs up → creates organization (tenant) → becomes Owner.
2. Owner/Admin invites staff; roles assigned explicitly.
3. Owner configures retention, allowed integrations, and approval policy.

**Customer intake**
1. Operator/Admin creates a customer record under the tenant.
2. Customer is invited to the portal (magic link + OTP) `[Proposed]`.
3. Customer grants service/document consent; staff or customer uploads documents.
4. Customer grants AI and submission consent separately, or those actions remain blocked.

**AI-assisted preparation**
1. Operator selects customer, documents, and form template.
2. API verifies tenant, assignment, role, and active AI consent.
3. AI job extracts/maps values; output is schema-validated with source and confidence.
4. Operator reviews; missing or low-confidence fields are highlighted; no value is invented.
5. Reviewer verifies and records internal approval.
6. Immutable application snapshot and SHA-256 hash are created.

**Customer approval and submission**
1. Customer reviews the exact snapshot in the portal.
2. Customer approves; approval binds customer, tenant, application, snapshot hash, target integration, and expiry.
3. Operator/Admin triggers submission.
4. API re-verifies consent, both approvals, snapshot hash, target allowlist, and idempotency.
5. Worker executes in an isolated browser context and records receipt/evidence.
6. Audit events are written at every transition.

**Revocation**
1. Customer revokes a purpose.
2. API blocks new jobs, cancels pending jobs, and flags generated outputs.
3. Worker re-checks consent immediately before any external action.
4. Audit records the revocation and downstream effects.

## A.4 Trust boundaries and controls

| Boundary | Controls |
|---|---|
| Staff browser → API | TLS, authenticated session, CSRF protection, rate limits, schema validation, tenant derived server-side |
| Customer browser → API | Separate portal audience/guards, magic-link/OTP, own-record authorization, consent/approval only |
| API → PostgreSQL | Parameterized queries, least-privilege DB role, RLS as defense-in-depth, explicit tenant filters |
| API → Storage | Server-generated paths, signed URLs with short TTL, no public buckets, per-operation authorization |
| API → AI provider | Server-only keys, DPA/retention review, minimization/redaction, strict output schema, timeout/cost caps |
| API → Queue | Signed job envelope, idempotency key, no raw PII in queue payload, cancellation flag |
| Worker → external site | Domain allowlist, DNS/redirect validation, egress firewall, isolated context, no CAPTCHA/OTP/payment bypass |
| Worker → API/DB | Job-scoped token only; no broad service-role key; results written through restricted endpoints |
| Org → Org | Tenant ID on every row, composite FKs, RLS, two-tenant automated tests |
| Staff → Customer | Role + assignment scope + audit; Operators/Reviewers limited to assigned customers `[Proposed]` |
| Operator ↔ Reviewer | Preparer cannot be the sole internal reviewer for external submission `[Proposed]` |
| Customer ↔ Staff | Consent is customer-granted; staff cannot silently substitute approval `[Proposed]` |

## A.5 AI boundary

- Provider-neutral adapter; one provider for MVP `[Approved]`.
- API keys only in the trusted API/worker secret store; never in `VITE_` variables.
- AI receives the minimum necessary document excerpts, not whole vaults.
- Output must validate against a strict JSON schema; invalid output is rejected, not coerced.
- Every extracted value carries `source_document_version_id`, `source_locator`, and `confidence`.
- Values without a source are marked "needs user input"; the model may not infer missing personal facts.
- Prompt injection is treated as a data-plane attack: documents are delimited as untrusted content, the model has no tools/URLs/credentials, and only allowlisted output fields are accepted.
- AI never calls browser automation and never sees site credentials.
- AI runs are logged with provider/model/prompt version/cost, but raw PII retention is minimized.

## A.6 Browser automation boundary

- API and worker are separate runtimes `[Approved]`.
- Worker consumes only signed jobs containing a target integration ID, not arbitrary URLs.
- Per-job ephemeral browser context; no shared cookies, cache, or profile.
- Domain allowlist plus DNS/IP validation and redirect re-checks; internal IPs and metadata endpoints blocked.
- No CAPTCHA, OTP, payment, or identity-verification bypass. Human handoff instead.
- No storage of external-site passwords in MVP `[Proposed]`; user-assisted login/session handoff preferred.
- Cancellation, timeouts, bounded retries, per-integration kill switch, and global kill switch.
- Submission evidence: timestamp, target URL, snapshot hash, receipt/confirmation, screenshot hash, worker/job ID.
- Duplicate-submission prevention through idempotency keys and attempt state.

## A.7 Audit and observability

Every consequential action emits an append-only event:

- Actor: staff member, customer portal user, system, or worker.
- Tenant, customer, application, document, job.
- Action and outcome (allowed/denied/error).
- Request ID, timestamp, IP hash, user-agent hash (minimized).
- Before/after hashes, not raw PII.
- Consent/approval references.

Audit logs are readable by Owner/Admin; Operators see their own actions; Reviewers see application history; Customers see their own consent/approval history only. `[Proposed]`

## A.8 Non-functional requirements

- Tenant isolation tested with at least two organizations, two staff, and two customers.
- Deny-by-default authorization at API and RLS layers.
- Idempotent jobs; bounded retries; cancellation; no blind retries on submission.
- RPO/RTO defined before production `[Unresolved]`.
- WCAG 2.2 AA target; Bangla/English localization decision `[Unresolved]`.
- Redacted logs; no document contents, credentials, tokens, or full PII.
- Cost budgets per tenant/job for AI and automation.

## A.9 Deferred from MVP

Billing, QR workflows, open-web automation, multiple AI providers, enterprise analytics, marketplace, advanced notifications. `[Approved]`

---

# B. Tenant Model

## B.1 Definitions

| Term | Meaning |
|---|---|
| **Tenant** | An organization; the hard isolation boundary |
| **Organization** | The business workspace that owns customers, documents, forms, applications, and jobs |
| **Staff member** | An `auth.users` identity linked to an organization with a staff role |
| **Customer** | A tenant-owned record representing the end client/data subject |
| **Customer portal user** | An `auth.users` identity linked to exactly one customer in MVP |
| **Assignment** | An explicit link between a staff member and a customer for Operator/Reviewer scope |

**Canonical key:** `tenant_id` references `organizations(id)` and is present on every tenant-owned row. Using `tenant_id` consistently avoids ambiguity with the product term "organization." `[Proposed]`

## B.2 Hierarchy

```text
Organization (tenant)
├── Staff memberships
│   ├── Owner
│   ├── Admin
│   ├── Operator ── assigned to customers
│   └── Reviewer ── assigned to customers
├── Customers
│   ├── Customer portal user (0..1 in MVP)
│   ├── Customer assignments (Operator/Reviewer)
│   ├── Profile data
│   ├── Documents → immutable versions → scans
│   ├── Consents
│   └── Applications → values → snapshots → approvals → submissions
├── Form templates → versions → fields
├── Site integration access
├── Jobs → attempts
├── AI runs
└── Audit events
```

**Personal workspace:** removed as a separate tenancy type. An individual user creates a one-person organization. This preserves personal use without doubling the tenant model. `[Proposed]`

## B.3 Identity and membership rules

1. A staff user may belong to multiple organizations; each membership carries its own role.
2. A customer portal user is linked to one customer per organization in MVP; the same email may be a customer of two organizations, but the records never merge. `[Proposed]`
3. Customer and staff identities are separate principal types. A customer never gains staff permissions by being linked to a customer record.
4. Role assignment is server-side only; the client never supplies an authoritative role or tenant.
5. The active organization is selected after login and re-validated on every request.
6. Removing a staff membership immediately revokes tenant access; active sessions must be invalidated or re-checked per request.

## B.4 Isolation invariants

These are non-negotiable:

1. Every tenant-owned table has `tenant_id NOT NULL`.
2. Composite foreign keys prevent a child row from pointing at a parent in another tenant.
3. Unique constraints include `tenant_id` where uniqueness is tenant-scoped.
4. No client request body may set the authoritative tenant ID.
5. API derives tenant from `auth.uid()` → active membership → tenant context.
6. RLS is enabled and forced on all tenant tables; API authorization is also mandatory.
7. Storage paths begin with `tenant_id/customer_id/...`; policies verify both.
8. Worker jobs carry tenant/customer/application IDs and a signed, short-lived job token.
9. Audit events include tenant and actor; cross-tenant audit reads are impossible.
10. No cross-tenant foreign keys, joins, exports, search results, or notifications.
11. Customer portal queries are constrained to the linked `customer_id` and `tenant_id`.
12. Two-tenant isolation tests are a release gate.

## B.5 Lifecycle

| Event | Rule |
|---|---|
| Organization creation | Creator becomes Owner; a second Owner is recommended `[Proposed]` |
| Staff invitation | Owner/Admin; token single-use, expiring, email-bound |
| Staff offboarding | Membership revoked; customers/applications reassigned; audit event |
| Customer creation | Owner/Admin/Operator; customer record is tenant-owned |
| Portal invitation | Email magic link + OTP; link bound to customer and tenant |
| Customer transfer between organizations | Not automatic; requires export/import or a dedicated portability flow `[Unresolved]` |
| Customer deletion | Soft delete → retention → hard delete; legal hold overrides |
| Organization deletion | Owner-only, grace period, export, backup expiry, audit `[Proposed]` |
| Legal hold | Owner/Admin with reason; blocks deletion; audited |

## B.6 Data ownership and customer rights

- The organization controls the customer record operationally; the customer remains the data subject.
- Customer rights: access/export, correction, deletion request, consent withdrawal, complaint route.
- Staff may act on the customer's data only under service consent and role/assignment scope.
- On customer request, the organization must be able to export the customer's profile, documents, applications, and consent history. `[Proposed]`
- Data controller/processor roles and DPAs are `[Unresolved]` and require legal review.

## B.7 Enforcement strategy

| Layer | Responsibility |
|---|---|
| API | Primary authorization: membership, role, assignment, consent, approval, state machine |
| PostgreSQL RLS | Defense-in-depth: tenant and customer scoping |
| Storage policies | Object-level tenant/customer/version access |
| Worker | Job-scoped token; re-verifies consent and approval before action |
| UI | Hides unavailable actions only; never authoritative |

## B.8 Proposed / unresolved

- `[Proposed]` Organization = tenant; personal workspace removed.
- `[Proposed]` Customer portal identity required for AI/submission consent.
- `[Proposed]` Operators/Reviewers see only assigned customers.
- `[Proposed]` Same email may be a customer of multiple organizations without record merging.
- `[Unresolved]` Customer identity verification level.
- `[Unresolved]` Customer transfer/portability between organizations.
- `[Unresolved]` Retention periods, legal hold authority, organization deletion grace period.

---

# C. Role & Permission Matrix

## C.1 Role definitions

| Role | Principal | Responsibility |
|---|---|---|
| **Owner** | Staff | Owns the business workspace, billing, ownership transfer, final configuration |
| **Admin** | Staff | Manages staff, customers, settings, integrations; cannot remove Owner or delete org |
| **Operator** | Staff | Prepares customer records, documents, forms, and applications; runs AI |
| **Reviewer** | Staff | Verifies prepared data and records internal approval; cannot silently rewrite values |
| **Customer** | Portal | Owns their data subject rights: consent, review, approval, own data access |

## C.2 Permission matrix

Legend: **✓** allowed; **A** only assigned customers; **O** own record only; **—** denied; **C** conditional/break-glass with audit.

| Capability | Owner | Admin | Operator | Reviewer | Customer |
|---|---|---|---|---|---|
| View organization dashboard | ✓ | ✓ | ✓ | ✓ | — |
| Edit organization settings | ✓ | ✓ | — | — | — |
| Manage billing | ✓ | — | — | — | — |
| Delete organization / transfer ownership | ✓ | — | — | — | — |
| Manage integrations and allowlist | ✓ | ✓ | — | — | — |
| Trigger emergency kill switch | ✓ | ✓ | — | — | — |
| Invite staff | ✓ | ✓ | — | — | — |
| Remove staff | ✓ | ✓ (not Owner) | — | — | — |
| Assign staff roles | ✓ | ✓ (Operator/Reviewer only) | — | — | — |
| Create customer | ✓ | ✓ | ✓ | — | — |
| View customer list | All | All | A | A | O |
| Edit customer profile | ✓ | ✓ | A | — | O (limited) |
| Delete customer | ✓ | ✓ | — | — | Request only |
| Assign Operator/Reviewer | ✓ | ✓ | — | — | — |
| Upload document | ✓ | ✓ | A | — | O |
| View/download document | ✓ | ✓ | A | A | O |
| Delete document/version | ✓ | ✓ | — | — | O (request/soft) |
| Manage retention/legal hold | ✓ | ✓ | — | — | — |
| Create/edit form template | ✓ | ✓ | — | — | — |
| Publish form version | ✓ | ✓ | — | — | — |
| Use form template | ✓ | ✓ | A | — | — |
| Create application | ✓ | ✓ | A | — | — |
| Edit application values | ✓ | ✓ | A | — (annotate only) | — |
| Run AI extraction/mapping | ✓ | ✓ | A | — | — |
| Verify/review application | ✓ C | ✓ C | — | A | — |
| Record internal approval | — C | — C | — | A | — |
| Grant/revoke consent | — | — | — | — | ✓ only |
| Approve final snapshot | — | — | — | — | ✓ only |
| Trigger external submission | ✓ | ✓ | A | — | — |
| Cancel AI/submission job | ✓ | ✓ | A | — | Request |
| View audit log | ✓ | ✓ | Own actions | A application history | Own consent/approval |
| Export customer data | ✓ | ✓ | — | — | O |
| View internal notes | ✓ | ✓ | A | A | — |

## C.3 Scoping rules

1. **Owner/Admin** see all customers in their tenant.
2. **Operator/Reviewer** see only customers explicitly assigned to them. `[Proposed]`
3. A customer portal user sees only their own customer record.
4. Cross-tenant access is never granted, including for Owners.
5. A user who is staff in Org A and customer in Org B has two separate contexts; no data or permission crosses.
6. Reviewers may annotate and request changes, but may not silently alter values. Any edit creates a new value version and invalidates prior review. `[Proposed]`

## C.4 Separation of duties

- **Preparer ≠ Reviewer** for external submission by default.
- **Reviewer ≠ Customer**; internal review never substitutes for customer approval.
- **Customer approval is mandatory** before external submission.
- **Submitter** is Owner/Admin/assigned Operator after both approvals; Reviewer does not submit.
- **Solo-operator exception** `[Proposed/Unresolved]`: Owner/Admin may self-review with an explicit `self_review` flag, customer approval still mandatory, and the event flagged in audit. High-risk integrations may disable this exception.

## C.5 Approval authority

| Approval | Who | Bound to |
|---|---|---|
| Internal review | Assigned Reviewer | Application, snapshot hash, form version, reviewer identity |
| Customer approval | Customer portal user | Snapshot hash, target integration, tenant, customer, expiry |
| Submission execution | Owner/Admin/Operator | Both active approvals + current snapshot hash |

No staff role can grant customer consent or customer approval. Assisted consent is an audited exception, not a substitute. `[Proposed]`

## C.6 Enforcement

- API permission checks on every endpoint and state transition.
- RLS policies mirror tenant/assignment scope.
- UI hides forbidden actions but is never authoritative.
- All denials emit security audit events.
- Permission changes are audited with before/after roles.

## C.7 Edge cases

- Last Owner cannot be removed or demoted.
- Admin cannot remove/demote an Owner.
- Removed staff sessions are invalidated or rejected on the next request.
- Customer portal link forwarded to another person: OTP + short expiry + notification; suspicious access flagged.
- Reviewer assigned to a customer they prepared for: blocked by actor check.
- Customer revokes consent while a job is running: worker stops before external action; partial output quarantined.

---

# D. Consent Model

## D.1 Principles

Consent is **customer-granted**, **purpose-specific**, **versioned**, **revocable**, **auditable**, and **never bundled**. Staff cannot consent on the customer's behalf except through a controlled, evidenced assisted-capture flow. `[Proposed]`

## D.2 Legal roles

| Role | Proposed interpretation |
|---|---|
| Data subject | Customer |
| Controller | The organization (business) |
| Processor | FormPilot AI |

`[Unresolved]` Requires legal review, DPAs, subprocessor list, and jurisdiction-specific analysis.

## D.3 Purposes

| Purpose | Required for | Mandatory? | Revocable? |
|---|---|---|---|
| `service_access` | Staff managing the customer relationship | Yes, for service | Yes, ends service |
| `document_storage` | Vault storage and retrieval | Yes, for vault use | Yes |
| `ai_extraction` | Sending document content to AI for extraction | No | Yes |
| `ai_form_filling` | AI mapping/drafting values | No | Yes |
| `external_submission` | Browser automation on the customer's behalf | No | Yes |
| `analytics` | Aggregate product improvement | No | Yes, deferred |
| `marketing` | Promotions | No | Yes, deferred |

**No bundling:** granting service access must not imply AI or submission consent. `[Proposed]`

## D.4 Consent record

| Field | Meaning |
|---|---|
| `id`, `tenant_id`, `customer_id` | Scope |
| `purpose` | Enum above |
| `policy_version_id` | Exact policy text/hash shown |
| `status` | `granted`, `revoked`, `expired` |
| `granted_at`, `expires_at`, `revoked_at` | Lifecycle |
| `capture_method` | `portal`, `assisted_signed`, `guardian` |
| `customer_user_id` | Authenticated customer, when portal |
| `captured_by_member_id` | Staff member, only for assisted capture |
| `evidence_document_id` | Signed form/evidence, if assisted |
| `ip_hash`, `user_agent_hash` | Minimized evidence |
| `signature_hash` | Evidence integrity |
| `policy_text_hash` | What the customer actually saw |

## D.5 Capture methods

| Method | Rule | Status |
|---|---|---|
| Customer portal | Authenticated customer clicks a granular, unticked consent control; policy version and hash recorded | Proposed MVP |
| Assisted signed | Staff witnesses customer signing a consent document; evidence uploaded; second-staff witness recommended; audit event | Proposed exception |
| Guardian | Verified guardian consents for a minor; relationship evidence required | Unresolved |
| API/automation | Not accepted as consent | Denied |

## D.6 Enforcement gates

| Action | Required consent | Additional gate |
|---|---|---|
| Store/read profile and documents | `service_access` + `document_storage` | Role/assignment |
| Send document to AI | `ai_extraction` | Active policy version |
| AI mapping/drafting | `ai_form_filling` | Active policy version |
| External submission | `external_submission` | Internal review + customer approval + snapshot hash |
| Analytics | `analytics` | Aggregate/de-identified only |

Checks occur at **job creation** and again at **execution**. A granted consent that is revoked between those points must stop the job.

## D.7 Revocation behavior

1. Customer revokes a purpose from the portal.
2. Consent row is marked revoked; audit event emitted.
3. Pending AI/submission jobs for that purpose are cancelled or blocked.
4. Generated outputs are flagged `consent_revoked`; use is blocked pending review/deletion.
5. Worker re-checks consent immediately before any external action.
6. Already-submitted external applications cannot be recalled; the customer is informed.
7. Staff receive a notification/task to review affected applications.
8. Retention policy determines deletion versus quarantine; legal hold may override deletion.

## D.8 Expiry and versioning

- Each purpose may have a validity period `[Unresolved]`.
- Policy changes create a new immutable version.
- Material changes require re-consent before further processing.
- Consent records reference the exact policy version and text hash.
- Expired consent is treated as absent.

## D.9 Audit and evidence

- Every grant, revocation, expiry, denial, and re-consent is audited.
- Consent evidence is retained for the legal retention period even after revocation, minimized to proof.
- Customers can view their consent history in the portal.
- Staff can see status and evidence references, not forge or edit grants.

## D.10 Proposed / unresolved

- `[Proposed]` Portal consent required for AI and submission in MVP.
- `[Proposed]` Assisted consent only with evidence + witness, disabled by default.
- `[Proposed]` Consent per customer + purpose, with application-level confirmation at approval.
- `[Unresolved]` Consent validity periods.
- `[Unresolved]` Guardian/minor process.
- `[Unresolved]` Controller/processor allocation and DPAs.
- `[Unresolved]` Whether `service_access` is contractual consent or another legal basis.

---

# E. Database ERD

## E.1 Conventions

- UUID primary keys; `timestamptz`; `created_at`/`updated_at`.
- `tenant_id` on every tenant-owned table.
- Composite FKs include `tenant_id` to prevent cross-tenant references.
- Immutable tables: `document_versions`, `application_snapshots`, `audit_events`, published `form_template_versions`.
- Soft delete via `deleted_at` where retention requires it.
- No raw PII in job queue payloads; reference rows by ID.

## E.2 Logical ERD

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : has
    ORGANIZATIONS ||--o{ CUSTOMERS : owns
    CUSTOMERS ||--o{ CUSTOMER_PORTAL_USERS : authorizes
    CUSTOMERS ||--o{ CUSTOMER_ASSIGNMENTS : assigned
    ORGANIZATION_MEMBERS ||--o{ CUSTOMER_ASSIGNMENTS : handles
    CUSTOMERS ||--o{ DOCUMENTS : owns
    DOCUMENTS ||--o{ DOCUMENT_VERSIONS : versions
    DOCUMENT_VERSIONS ||--o{ DOCUMENT_SCANS : scanned
    CUSTOMERS ||--o{ CONSENTS : grants
    CONSENT_POLICIES ||--o{ CONSENTS : versions
    ORGANIZATIONS ||--o{ FORM_TEMPLATES : owns
    FORM_TEMPLATES ||--o{ FORM_TEMPLATE_VERSIONS : versions
    FORM_TEMPLATE_VERSIONS ||--o{ FORM_FIELDS : defines
    CUSTOMERS ||--o{ APPLICATIONS : has
    FORM_TEMPLATE_VERSIONS ||--o{ APPLICATIONS : instantiates
    APPLICATIONS ||--o{ APPLICATION_VALUES : contains
    APPLICATIONS ||--o{ APPLICATION_SNAPSHOTS : freezes
    APPLICATION_SNAPSHOTS ||--o{ APPROVALS : requires
    APPLICATIONS ||--o{ SUBMISSION_ATTEMPTS : submits
    JOBS ||--o{ SUBMISSION_ATTEMPTS : executes
    ORGANIZATIONS ||--o{ JOBS : queues
    JOBS ||--o{ JOB_ATTEMPTS : retries
    SITE_INTEGRATIONS ||--o{ SUBMISSION_ATTEMPTS : targets
    ORGANIZATIONS ||--o{ ORGANIZATION_SITE_ACCESS : enables
    SITE_INTEGRATIONS ||--o{ ORGANIZATION_SITE_ACCESS : granted
    ORGANIZATIONS ||--o{ AI_RUNS : runs
    APPLICATIONS ||--o{ AI_RUNS : assisted
    ORGANIZATIONS ||--o{ AUDIT_EVENTS : records
```

## E.3 Table catalog

| Table | Purpose | Key constraints |
|---|---|---|
| `organizations` | Tenant root | `id`, `name`, `slug` unique, `status`, `region`, `deleted_at` |
| `profiles` | Auth user display data | `user_id` FK `auth.users` unique |
| `organization_members` | Staff membership and role | Unique `(tenant_id, user_id)`; role enum; owner-count invariant |
| `customers` | End-client record | Unique `(tenant_id, id)`; email/phone; `status`; `deleted_at` |
| `customer_portal_users` | Customer identity link | Unique `(tenant_id, auth_user_id)`; one primary per customer in MVP |
| `customer_assignments` | Operator/Reviewer scope | Unique `(customer_id, member_id, assignment_role)`; tenant-consistent FKs |
| `documents` | Logical document | `(tenant_id, customer_id)` FK; `doc_type`, `retention_until`, `legal_hold` |
| `document_versions` | Immutable file version | Unique `(document_id, version_no)`; `sha256`, `mime`, `size_bytes`, `storage_path` |
| `document_scans` | Malware/scan result | `version_id`, `scanner`, `verdict`, `details` |
| `consent_policies` | Immutable policy text/version | Unique `(purpose, version, locale)`; `text_hash`, `effective_from`, `retired_at` |
| `consents` | Customer grants | `customer_id`, `purpose`, `policy_version_id`, `status`, timestamps, evidence |
| `form_templates` | Tenant form definition | `(tenant_id, name)`; `status` |
| `form_template_versions` | Immutable published schema | Unique `(template_id, version_no)`; `schema_json`, `published_at` |
| `form_fields` | Field definitions | Unique `(template_version_id, key)`; type, validation, conditional, sensitive |
| `applications` | Application instance | `(tenant_id, customer_id)`, `(tenant_id, template_version_id)`; status; prepared/reviewed by |
| `application_values` | Field values with provenance | Unique `(application_id, field_key)`; `source`, `confidence`, `source_document_version_id` |
| `application_snapshots` | Immutable approved candidate | `payload_json`, `payload_sha256`, `created_by`; no updates |
| `approvals` | Internal and customer approvals | `snapshot_id`, `type`, `status`, `approved_by`, `expires_at`; one active per type/snapshot |
| `site_integrations` | Global site specification | Versioned; `tos_status`, `allowlisted`, `selector_version`; no customer data |
| `organization_site_access` | Tenant enablement | Unique `(tenant_id, integration_id)`; approved by/at |
| `submission_attempts` | External submission record | `application_id`, `snapshot_id`, `integration_id`, `job_id`, `status`, `external_reference` |
| `jobs` | Durable job | `job_type`, `status`, `idempotency_key` unique per tenant, `payload_ref`, `cancel_requested_at` |
| `job_attempts` | Retry history | `job_id`, `attempt_no`, `status`, `error` |
| `ai_runs` | AI invocation metadata | `application_id`, provider/model, prompt version, input refs, output hash, cost |
| `audit_events` | Append-only audit | `tenant_id`, actor, action, target, outcome, request ID, redacted metadata |
| `notifications` | Deferred | Outbox pattern |

## E.4 Enums

`staff_role` (owner, admin, operator, reviewer); `member_status`; `customer_status`; `consent_purpose`; `consent_status`; `document_status`; `scan_verdict`; `application_status`; `value_source` (user, ai, import); `approval_type` (internal_review, customer); `approval_status`; `job_type` (ai_extract, ai_map, submit); `job_status` (queued, running, succeeded, failed, cancelled, dead); `submission_status`; `integration_status`.

Enum changes are separate migrations where transaction semantics require it.

## E.5 Tenant-consistency constraints

- `customers` unique `(tenant_id, id)`.
- `documents` FK `(tenant_id, customer_id)` → `customers(tenant_id, id)`.
- `applications` FK `(tenant_id, customer_id)` and `(tenant_id, template_version_id)`.
- `application_values` FK `(tenant_id, application_id)`.
- `application_snapshots` FK `(tenant_id, application_id)`.
- `approvals` FK `(tenant_id, snapshot_id)`.
- `jobs`, `audit_events`, `ai_runs` carry `tenant_id` and are never joined across tenants.
- Cross-tenant IDs are rejected by the database, not just the API.

## E.6 RLS outline

| Table | Staff | Customer portal | Worker/system |
|---|---|---|---|
| `organizations` | Member select; Owner update | Own tenant select (minimal) | Service only |
| `organization_members` | Member select; Owner/Admin manage | — | Service only |
| `customers` | Owner/Admin all; Operator/Reviewer assigned | Own row | Job-scoped |
| `documents` / versions | Owner/Admin all; Operator/Reviewer assigned | Own customer | Job-scoped |
| `consents` | Read; no staff insert except assisted RPC | Insert/revoke own | Read for gate |
| `applications` | Owner/Admin all; Operator/Reviewer assigned | Own read | Job-scoped |
| `approvals` | Reviewer insert internal; read | Insert own customer approval | Read for gate |
| `audit_events` | Owner/Admin select; Operator own | Own consent/approval subset | Insert via function |
| `jobs` / `ai_runs` | No direct client access | — | Service/job token |

RLS is defense-in-depth; the API remains the primary authorization layer.

## E.7 Storage

```text
tenants/{tenant_id}/customers/{customer_id}/documents/{document_id}/v{version_no}/{random}.{ext}
```

- Private buckets only; no public URLs.
- Policies validate tenant, customer, assignment/portal identity, and operation.
- Short-lived signed URLs (e.g., 60–300 seconds) `[Proposed]`.
- Upload size/type limits; quarantine bucket for failed scans.
- No overwrite; new version = new object.
- Deletion follows retention/legal hold; backups expire per policy.

## E.8 Indexes

- Lists: `(tenant_id, created_at desc)`.
- Customer scope: `(tenant_id, customer_id)`.
- Status: `(tenant_id, status)`.
- Jobs: `(status, available_at)` partial for queued; `(tenant_id, idempotency_key)` unique.
- Audit: `(tenant_id, created_at desc)`, `(tenant_id, target_type, target_id)`.
- Consents: `(customer_id, purpose, status)`.
- Approvals: `(snapshot_id, approval_type)` partial for active.

## E.9 Migration and validation

- Timestamped, immutable, forward-only migrations.
- Apply to clean disposable PostgreSQL/Supabase first.
- pgTAP for schema, constraints, RLS, consent, approval, idempotency.
- Two-tenant/two-customer fixtures; synthetic only.
- Generated TypeScript types committed.
- Restore drill before production.
- No draft migration against production.

## E.10 Deferred tables

Billing/subscriptions, notifications/outbox, analytics events, QR tokens, marketplace, advanced reporting.

---

# F. Security Threat Model

## F.1 Assets

Customer PII and identity documents; application data; consent records; approvals; audit logs; staff/customer sessions; external-site credentials/sessions; AI prompts/outputs; API keys; service-role keys; submission receipts.

## F.2 Actors

Anonymous attacker; malicious/compromised staff; malicious customer; curious admin; offboarded employee; external website; AI provider; supply-chain attacker; automated bot; insider exporter.

## F.3 Threat register

Severity reflects impact if the control fails. Status: **Designed** (architecture addresses it), **Planned** (must be implemented), **Unresolved** (decision/vendor needed).

| ID | STRIDE | Scenario | Severity | Controls | Status |
|---|---|---|---|---|---|
| T01 | Spoofing | Staff account takeover exposes many customers | High | MFA for staff, strong auth, session revocation, anomaly alerts | Planned |
| T02 | Spoofing | Customer magic-link interception enables fake consent/approval | High | Single-use short-lived tokens, OTP, device binding, customer notification | Planned |
| T03 | Tampering | Staff alters data after approval and submits | Critical | Immutable snapshot + hash; approval bound to hash; edit invalidates approvals; server re-check | Designed |
| T04 | Repudiation | Staff denies performing an action | High | Append-only audit with actor, request ID, timestamp, hash | Designed |
| T05 | Information disclosure | Cross-tenant IDOR via missing filter/RLS | Critical | Server-derived tenant; RLS; composite FKs; two-tenant tests | Planned |
| T06 | Information disclosure | Operator browses unassigned customers | High | Assignment-scoped API + RLS; access audit; anomaly detection | Proposed |
| T07 | Elevation | Staff self-assigns Admin/Owner | Critical | Server-only role changes; Owner/Admin constraints; last-owner; audit | Designed |
| T08 | Elevation | Customer portal user reaches staff endpoints or another customer | Critical | Separate principals/guards; own-record RLS; no staff claims | Planned |
| T09 | Spoofing | Staff forges customer consent | High | Portal-first consent; assisted evidence + witness/OTP; immutable records; customer notification | Proposed |
| T10 | Tampering | AI/submission runs after consent revocation | High | Gate at enqueue and execution; cancellation; worker re-check | Designed |
| T11 | Elevation | Submission without required approvals | Critical | Approval service; snapshot/site/customer binding; worker denies by default | Designed |
| T12 | Replay | Old approval reused after data change or for another site | High | Approval binds application + snapshot + integration + customer + tenant + expiry; single-use | Designed |
| T13 | Tampering | Prompt injection in document manipulates extraction/exfiltration | High | Untrusted delimiters; no tools/URLs; strict schema; source citations; human review; injection tests | Planned |
| T14 | Information disclosure | PII sent to AI without consent/DPA or retained improperly | High | Consent gate; minimization/redaction; zero-retention DPA; region; no training | Unresolved vendor |
| T15 | Tampering | AI hallucination produces false submitted values | High | Source required; confidence thresholds; reviewer + customer approval; no inference of missing PII | Designed |
| T16 | Tampering | Malicious upload/parser exploit/zip bomb | High | Magic-byte validation, size limits, AV scan, sandbox parsing, quarantine | Planned |
| T17 | Information disclosure | Public bucket, guessable path, or leaked signed URL | Critical | Private buckets; tenant/customer paths; short TTL; no listing; referrer policy | Designed |
| T18 | Tampering | SSRF via URL/redirect/DNS rebinding | High | Integration allowlist only; DNS/IP validation; redirect re-check; egress firewall; metadata block | Designed |
| T19 | Elevation | Worker compromise leads to lateral movement | Critical | Ephemeral isolated containers; scoped job token; no broad service key; egress allowlist | Planned |
| T20 | Information disclosure | External-site credentials/session stolen | Critical | No password storage in MVP; user-assisted login; ephemeral context; redaction | Proposed |
| T21 | Repudiation | Duplicate submission after timeout/retry | High | Idempotency key; attempt state; confirmation detection; manual reconciliation | Designed |
| T22 | Tampering | Audit log altered/deleted | High | Append-only; no update/delete grants; restricted read; hash chain/WORM optional | Designed |
| T23 | Information disclosure | Service-role key leaks to client/worker/logs | Critical | Secret manager; env separation; bundle checks; log redaction; rotation | Planned |
| T24 | Compliance | Automation violates site ToS/law | High | Per-site legal review; written approval; allowlist; kill switch; manual fallback | Unresolved |
| T25 | Information disclosure | Deleted data persists in backups/logs/AI | High | Retention jobs; backup expiry; provider deletion; documented exceptions | Unresolved |
| T26 | Information disclosure | Insider bulk export of customer data | High | Export permission; rate limits; watermarking; audit; DLP alerts | Proposed |
| T27 | Denial of service | AI/job cost exhaustion | Medium | Quotas, budgets, rate limits, job caps, alerts | Planned |
| T28 | Supply chain | Compromised npm package/Playwright binary/AI SDK | High | Lockfile, pinned versions, dependency scanning, SBOM, vendor review | Planned |
| T29 | Spoofing | Fake customer intake used to phish or launder data | High | Identity verification [Unresolved], email/phone verification, document checks, audit | Unresolved |
| T30 | Information disclosure | Notification leaks PII or is spoofed | Medium | Authenticated templates, SPF/DKIM/DMARC, minimal data, signed links | Planned |

## F.4 Agency-specific abuse cases

1. Rogue Operator exports passports/IDs for customers they are assigned to.
2. Owner of Agency A creates a customer record using Agency B's customer email to phish.
3. Staff runs AI or submits without the customer's knowledge.
4. Staff uses assisted consent to manufacture approval.
5. Customer revokes consent; staff re-adds a new consent record without the customer.
6. Staff member belongs to two agencies and copies data across.
7. Offboarded employee retains a valid session or portal link.
8. Shared browser worker leaks cookies/session between jobs.
9. Malicious customer uploads a crafted PDF targeting the parser/worker.
10. Integration selectors change; wrong field is filled or wrong account is used.
11. Customer has two accounts on the same site; submission goes to the wrong one.
12. Staff approves a snapshot, then changes the target URL/integration.
13. Reviewer approves their own prepared application.
14. Customer approval link is forwarded to a staff member who approves on their behalf.

Each requires a dedicated test in Phase 9–12.

## F.5 Residual risks

- Legitimate insiders can still exfiltrate data; controls detect and deter, not eliminate.
- Customer device/email compromise can defeat portal approval.
- External site changes and anti-automation behavior can break workflows.
- AI provider breach or policy change.
- Legal/regulatory interpretation of controller/processor roles.
- Browser automation may be prohibited by some sites even with user consent.
- No runtime validation exists yet; this threat model is design-stage only.

## F.6 Security acceptance gates

| Phase | Gate |
|---|---|
| 1 | Lockfile, secret scan, env separation, CI |
| 2 | Two-tenant RLS tests, composite FKs, storage policies |
| 3 | Staff MFA, session revocation, portal separation |
| 4 | Role/assignment matrix tests, no self-escalation |
| 5 | Consent gates, revocation, append-only audit |
| 6 | Upload validation, AV, signed URL expiry |
| 7 | Schema validation, XSS tests |
| 8 | Prompt-injection corpus, PII minimization, cost caps |
| 9 | Approval hash, TOCTOU, idempotency, duplicate-submit tests |
| 10 | SSRF, worker isolation, kill switch, credential redaction |
| 12 | Pen test, restore drill, monitoring, incident runbook |

---

# G. Decision Register

## Approved by you

| Decision | Status |
|---|---|
| Agency/operator B2B2C model | Approved |
| Organization workspace per business | Approved |
| Roles: Owner, Admin, Operator, Reviewer, Customer | Approved |
| Strict cross-business isolation | Approved |
| Separate customer profiles/documents | Approved |
| Customer consent before AI/automation | Approved |
| Human approval before external submission | Approved |
| Full audit of staff actions | Approved |
| MVP designed around business-to-many-customers | Approved |

## Proposed (architect recommendation, needs your approval)

| Decision | Rationale |
|---|---|
| Tenant = organization; personal workspace removed | Avoids two tenancy models |
| Customer = tenant-owned record + portal principal | Separates data subject from staff |
| Customer portal required for AI/submission consent | Prevents staff-forged consent |
| Operators/Reviewers see only assigned customers | Least privilege for agencies |
| Dual gate: internal review + customer approval | Separation of duties + data-subject control |
| Customer cannot be an organization member role | Prevents permission confusion |
| `tenant_id` canonical on every tenant row | Matches your requirement and simplifies RLS |
| Customer approval binds snapshot hash + integration + expiry | Prevents replay/TOCTOU |
| Assisted consent requires evidence + witness, disabled by default | Supports small businesses without weakening consent |
| Solo-operator self-review exception, flagged and audited | Practical for one-person agencies, customer approval still required |

## Unresolved (must be resolved before the affected phase)

| Decision | Blocks |
|---|---|
| Exact 2–3 external sites/form families and ToS status | Module B, Phase 7–10 |
| AI provider/model/region/DPA/retention | Phase 8 |
| Hosting, API framework, queue, worker runtime, package manager | Phase 1 |
| Customer identity verification method | Phase 3–4 |
| Assisted consent evidence standard and witness rule | Phase 5 |
| Guardian/minor consent process | Phase 5 |
| Retention periods, legal hold authority, org deletion grace period | Phase 5–6 |
| Controller/processor allocation, DPAs, jurisdictions | Phase 0–2 |
| Billing (deferred) | Phase 11 |
| Export formats for completed forms | Phase 7–9 |
| Whether Reviewers may edit values or only annotate | Phase 4/9 |
| Customer data portability/transfer between organizations | Phase 4/6 |
| Notification channels (email/in-app) | Phase 11 |
| Bangla/English localization and WCAG target | Phase 1/7 |
| Pricing/unit economics | Post-MVP |

---

# H. What Changed From v0.1

1. **Primary user changed** from individual applicant to business staff managing many customers.
2. **Personal workspace removed** from MVP; a one-person business is an organization.
3. **Customer became a first-class principal** (record + optional portal identity), not a workspace role.
4. **Consent grantor is the customer**, not staff. Assisted capture is an exception with evidence.
5. **Approval is dual**: internal Reviewer approval plus customer approval bound to an immutable snapshot.
6. **Role matrix expanded** to capability level, with assignment scoping and separation of duties.
7. **Tenant invariants made explicit**, including composite FKs and worker job scoping.
8. **ERD added** with consent, snapshots, approvals, jobs, integrations, and audit.
9. **Threat model added**, including agency-specific insider, consent-forgery, SSRF, prompt-injection, and duplicate-submission risks.
10. **Unresolved technical decisions remain labeled**, not silently decided.

---

# I. Next Step

This is the **v0.2 Phase 0 baseline**. No code, migrations, or Phase 1 work has started.

Next:

1. Review and approve v0.2, or list changes.
2. Persist the six Phase 0 documents under `docs/phase-0/` (documentation only).
3. Produce the remaining Phase 0 deliverables, including the Phase 1 implementation plan and the unresolved-decision register.
4. Stop again for approval before creating any application code, schema, or Supabase resource.

---

# Phase 0 Technical Audit Remediation Report

**Date:** 2026-12-12
**Baseline commit:** `b3ac53b049f8f8650974cba24e7c483ed955e43a`
**Documentation remediation commit:** `4e49b4f6c36040a0817635f8cc0b0cddd78e0121`
**Push status:** Pushed to `shojbahmed330/Form-Pilot-Ai` `main` after validation.
**Scope:** Documentation only. The original v0.2 baseline above is preserved unchanged.

## What changed and why

The Phase 0 set had internal inconsistencies that would have made Phase 1 unsafe to start:

1. **Approval binding was incomplete.** Snapshots lacked explicit `customer_id`/`integration_id`, approvals lacked `approval_request_id`, and custom-form behavior was undefined. Corrected with explicit columns, composite FKs/transactional validation, single-use approval requests, integration binding, and invalidation on any data or integration change.
2. **Service delivery was conflated with consent.** `service_access` was a consent purpose. Corrected by removing it, adding `service_agreements` as separate contract evidence, and documenting a legal-basis matrix. Legal conclusions remain unresolved.
3. **Document lifecycle states did not match enums.** Corrected by splitting per-version `document_processing_status` from per-document `document_retention_status`, with transitions and failure handling.
4. **Application/job states were missing from enums.** Added `needs_review` to `application_status`; job retry returns to `queued`; submission-attempt state remains separate.
5. **U-03 was too broad.** Split into U-03A (Node/package manager), U-03B (API framework), U-03C (queue), U-03D (worker runtime/hosting), and U-03E (production hosting).
6. **RLS/role contradictions existed.** Fixed organization settings (Owner/Admin), assignment visibility (Owner/Admin or the assigned member), customer creation via controlled RPC, and customer portal organization visibility.
7. **Duplicate/missing entities and permissions.** Removed the duplicate `application_annotations` row; added service-agreement RLS/API/role coverage; defined internal annotation persistence.

## Findings resolved

- **Critical:** approval/snapshot/integration binding; contract-vs-consent conflation.
- **High:** document state/enum mismatch; application/job state mismatch; missing service-agreement model; U-03 bundling; RLS/role contradictions; README/package-manager contradiction.
- **Medium:** duplicate annotation entity; untyped approval request status; customer organization overexposure; missing annotation persistence; threat controls lagging; tooling compatibility undocumented.
- **Low:** inconsistent integration field naming; duplicated tooling recommendations; outdated README links.

Full findings, corrections, and evidence: `docs/phase-0/phase-0-technical-audit.md`.

## What remains unresolved

- **U-01:** exact 2–3 external sites and ToS.
- **U-02:** AI provider/model/region/retention/DPA.
- **U-03A–E:** Node/package manager, API framework, queue, worker runtime, production hosting.
- **U-04:** customer identity verification.
- **U-05/U-06:** assisted consent and guardian/minor process.
- **U-07/U-08:** retention/legal hold and controller/processor/DPAs.
- **U-16:** solo-operator review.
- **U-17:** approval expiry.
- **U-19/U-23:** file limits and submission evidence retention.
- **U-31:** consent validity.
- **U-33:** service agreement template/versioning and document-storage legal basis.

## Decisions requiring approval

- U-03A–E, especially Node 24 LTS + pnpm 10, Fastify, pg-boss, separate Playwright runtime, and production hosting.
- U-33 service-agreement template and document-storage legal basis.
- U-16 solo-operator review policy.
- U-17 approval expiry duration.
- U-01 external site selection and U-02 AI provider selection.

No recommendation is an approval.

## Validation results

| Check | Result |
|---|---|
| Original 19 Phase 0 documents | 19/19 present; 20 total including the audit |
| ERD/data dictionary/RLS table sets | 32/32/32; no differences |
| Duplicate entity catalog rows | 0 |
| Relative Markdown links | 0 broken |
| Application/job state alignment | `needs_review` present; job retry uses `queued` |
| Document state alignment | All processing/retention states present in enums |
| Approval binding markers | `approval_request_id`, `customer_id`, `integration_id`, single-use, custom-form behavior documented |
| Consent separation | `service_access` only in explanatory/audit text; not in the enum |
| README/package manager | pnpm provisional; no standalone `npm install`; no app-exists claim |
| Secret/PII pattern scan | 0 hits on changed Markdown |
| Implementation files changed | 0 (no `.ts`, `.tsx`, `.js`, `.json`, `.sql`) |
| `package.json` changed | No |
| `git diff --check` | No whitespace errors; CRLF warnings only |
| Build/typecheck/tests | Not run; no application exists |
| Supabase/cloud/deployment | Not accessed |

**Limitation:** This is static documentation validation, not runtime testing, penetration testing, or legal review.

## Phase 1 readiness

**Conditionally ready.** Phase 1 may start after this remediation is reviewed, U-03A is decided, and Phase 1 remains foundation-only. It is **blocked** from Phase 2 schema work and production until the database and legal decisions progress.

## Work not performed

No application code, SQL, migrations, schema, package installation, `package.json` change, Supabase/cloud access, deployment, external automation, credential access, build, typecheck, runtime test, or penetration test was performed. Existing audit reports were not modified; this section was appended without rewriting the v0.2 baseline.

---

# Phase 2 Task 2.1 Execution Report — Customer Identity/Profile Migration Scaffold

**Date:** 2026-12-13

**Branch:** `main`

**HEAD:** `18090196576b2aecc816567f8cdac8139604bc24`

**Status:** Partially completed. Local schema/RLS scaffold authored; not applied or verified against a database. No commit or push.

## Implementation completed

- Added the Gate 5A shared contracts for permanent Customer ID, versioned Customer Master Profile, reusable Document Vault metadata, multi-shop authorization, QR upload sessions, and document reuse.
- Added a local-only SQL migration scaffold for:
  - `customer_identities`
  - `shop_customer_links`
  - supporting `shop_access_grants`
  - `customer_profile_versions`
  - `customer_profile_fields`
- Added RLS policy SQL for the five tables.
- Added a disposable-database RLS test plan.
- Updated tenant model, document lifecycle, database ERD/data dictionary, RLS matrix, security checklist, Phase 1 exit report, Phase 2 plan, Supabase setup notes, README, and package status documentation.

## Files created

- `packages/shared/src/customer-identity.ts`
- `packages/shared/src/customer-profile.ts`
- `packages/shared/src/document-vault.ts`
- `packages/shared/src/document-reuse.ts`
- `packages/shared/src/domain-ids.ts`
- `packages/shared/src/domain-validation.ts`
- `packages/shared/src/shop-authorization.ts`
- `packages/shared/src/qr-upload.ts`
- `packages/shared/src/customer-domain.test.ts`
- `docs/phase-0/customer-identity-profile-schema.md`
- `docs/phase-0/phase-2-implementation-plan.md`
- `supabase/migrations/20261213120000_customer_identity_profile.sql`
- `supabase/migrations/20261213120100_customer_identity_profile_rls.sql`
- `supabase/tests/customer_identity_profile_rls.sql`

## Files modified

- `answer.md` (this report appended)
- `README.md`
- `docs/phase-0/database-data-dictionary.md`
- `docs/phase-0/database-erd.md`
- `docs/phase-0/document-lifecycle.md`
- `docs/phase-0/phase-0-summary.md`
- `docs/phase-0/phase-0-technical-audit.md`
- `docs/phase-0/phase-1-exit-report.md`
- `docs/phase-0/rls-policy-matrix.md`
- `docs/phase-0/security-checklist.md`
- `docs/phase-0/supabase-setup-notes.md`
- `docs/phase-0/tenant-model.md`
- `packages/shared/package.json`
- `packages/shared/src/index.ts`

## Schema and migration details

### `customer_identities`

- Primary key: `id uuid` (the permanent Customer ID).
- Status check: `active`, `suspended`, `closed`.
- No `tenant_id` or `shop_id`; identity is shop-independent.
- `created_at`/`updated_at`; update trigger.
- Index on `status`.

### `shop_customer_links`

- Primary key `id`.
- FK `customer_id -> customer_identities(id)` with delete restrict.
- `tenant_id`, `shop_id` (parent organization/shop FKs deferred to the organization/shop slice).
- Unique `(tenant_id, shop_id, customer_id)` — one link per customer per shop.
- Unique `(customer_id, id)` for composite provenance references.
- Status check: `active`, `suspended`, `closed`.
- Indexes on customer, tenant/shop, and tenant/shop/status.

### `shop_access_grants` (supporting table)

- Purpose-specific, revocable grants.
- Composite FK `(tenant_id, shop_id, customer_id) -> shop_customer_links`.
- Allowlisted purposes: `profile.read`, `profile.write`, `documents.read`, `documents.write`, `applications.manage`.
- Checks: non-empty, no nulls, distinct purposes, allowed values, expiry after grant, revoked timestamp rules.
- GIN index on `purposes`; lookup index on customer/tenant/shop/status.

### `customer_profile_versions`

- Customer-global, append-only versions.
- FK `customer_id -> customer_identities(id)`.
- Unique `(customer_id, version)` and `(customer_id, id)`.
- Optional `created_by_shop_customer_link_id`; composite FK `(customer_id, link_id) -> shop_customer_links(customer_id, id)` prevents cross-customer link references.
- Composite self-FK `(customer_id, supersedes_version_id)` keeps correction chains within one customer.
- Check prevents self-supersession.
- Status: `draft`, `verified`, `superseded`.
- Indexes on customer/version and creating link.

### `customer_profile_fields`

- FK `(customer_id, profile_version_id) -> customer_profile_versions(customer_id, id)`.
- Unique `(profile_version_id, field_name)` prevents duplicate fields in a version.
- Source/status checks match the Gate 5A contract.
- `source_document_id` remains a UUID without a FK because document-vault persistence is outside this task.
- Indexes on version, customer/field, and customer/status.

### Tenant/shop isolation constraints

- Customer identity is global; shop relationships are tenant/shop scoped.
- A shop link cannot cross tenant/shop uniqueness.
- A grant must reference an existing shop/customer link.
- A profile version's creating link must belong to the same permanent customer.
- A profile field must reference a version belonging to the same customer.
- RLS access requires a matching tenant/shop and active `profile.read` grant; a Customer ID alone is not authorization.

## RLS status

**Authored but not applied or verified.**

- RLS enabled on all five tables.
- Select-only policies for:
  - Customer reading own identity, links, grants, profile versions, and fields.
  - Staff reading only within the current tenant/shop with an active `profile.read` grant.
  - Staff reading grants for their own tenant/shop.
- No authenticated insert/update/delete policies; writes remain service-role/trusted-API only.
- RLS helper functions read `request.jwt.claims`; policies use matching customer/tenant/shop claims.
- Test plan: `supabase/tests/customer_identity_profile_rls.sql`.

## Tests and validation

| Command/check | Exit code | Result |
|---|---:|---|
| `pnpm verify:workspace` | 0 | Pass |
| `pnpm exec vitest run packages/shared/src/customer-domain.test.ts` | 0 | **26 tests passed** |
| `pnpm lint` | 0 | Pass |
| `pnpm typecheck` | 0 | Pass |
| `pnpm test` | 0 | **34 files / 300 tests passed** |
| `pnpm build` | 0 | Pass |
| `pnpm check:links` | 0 | **41 Markdown files, 0 broken links** |
| `pnpm check:bundle-secrets` | 0 | Pass |
| `pnpm audit --audit-level high` | 0 | No known vulnerabilities |
| `pnpm format:check` | 0 | Pass |
| `git diff --check` | 0 | Pass; CRLF warnings only |

## Failed, skipped, or unverified checks

- **Migration application:** not run. No disposable local database was available.
- **RLS tests:** not run. The Docker CLI exists but the Docker daemon is not running; Supabase CLI and `psql` are not installed.
- **SQL syntax/execution validation:** not run against PostgreSQL.
- **Docker/database:** not claimed as verified.
- **Focused schema tests:** the shared domain contract tests passed, but they are not database integration tests.

## Remaining blockers and next steps

- U-07, U-08, U-25, and U-33 remain unresolved and unapproved.
- Organization/shop parent tables and their FKs are deferred.
- Customer portal authentication/session mapping is not implemented.
- API/service-layer profile writes are not implemented.
- Document vault, QR token issuance, AI/browser execution, and production data are outside this task.
- Next task: run the two migrations and the RLS test plan against a disposable local PostgreSQL/Supabase database, then proceed to Task 2.2 (customer portal identity/auth persistence) subject to U-04/U-08.

## Git status

- Branch: `main`
- HEAD: `18090196576b2aecc816567f8cdac8139604bc24`
- Working tree: uncommitted Task 2.1/Gate 5A changes; no commit or push.
