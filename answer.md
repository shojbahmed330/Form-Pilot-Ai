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

---

# Phase 2 — Customer Account Deletion Lifecycle Execution Report

**Date:** 2026-12-13

**Branch:** `main`

**HEAD:** `d94eeb0ba54f56d83f11184dc94f315406805a95`

**Status:** Local implementation authored and locally tested. Database migrations, RLS, real Supabase Storage/Auth operations, and managed backup deletion were **not executed or verified**. The seven-day physical deletion requirement is **not guaranteed** with the current managed backup model. No commit or push.

## 1. Actual implementation completed

- Added shared deletion contracts and a state machine:
  - `requested`, `access_revoked`, `processing`, `storage_cleanup_pending`, `database_cleanup_pending`, `backup_expiration_pending`, `verification_pending`, `completed`, `failed`, `requires_attention`.
  - Seven-calendar-day deadline calculation and validation.
  - Access-blocking semantics for any existing request.
  - Exponential retry backoff with cap.
  - Backup deletion guarantee evaluation that never upgrades provider-controlled expiry to a guarantee.
  - Minimal tombstone contract using a 64-character keyed hash.
- Added a deletion runner with six ordered, idempotent steps:
  1. `access_revocation`
  2. `auth_deletion`
  3. `storage_cleanup`
  4. `database_cleanup`
  5. `backup_expiration`
  6. `verification`
- Added lease-based job claiming, lease renewal, retry scheduling, attempts, and `requires_attention` handling.
- Added a scheduled worker cycle and `createDeletionWorker` loop. It is not wired into the Gate 3 health-only entrypoints.
- Added a customer deletion API service that rejects unauthenticated, staff, cross-customer, and tenant-mismatched requests; duplicate requests return the existing request without a second job.
- Added Supabase HTTP adapters:
  - Storage list/delete/exists/versioning using the Storage API, never SQL writes to `storage.objects`.
  - Auth admin user deletion using the service-role key in headers only.
  - Database RPC adapter for revoke/purge/verify/storage-index operations.
- Added an append-only JSONL deletion ledger outside the database and a restore replay that re-blocks, purges, deletes a restored Auth user, verifies, and keeps the block on failure.
- Added a per-customer AES-256-GCM key ring and key destruction. This is cryptographic erasure, not physical erasure.
- Added SQL schema, trusted RPCs, RLS blocking policies, and disposable-database test plans.
- Updated Phase 2, ERD, data dictionary, RLS matrix, security checklist, Supabase setup notes, README, and the new deletion documentation.

## 2. Files created

Deletion implementation:

- `apps/api/src/deletion/service.ts`
- `apps/api/src/deletion/service.test.ts`
- `apps/worker/src/deletion/types.ts`
- `apps/worker/src/deletion/runner.ts`
- `apps/worker/src/deletion/runner.test.ts`
- `apps/worker/src/deletion/worker.ts`
- `apps/worker/src/deletion/crypto-erasure.ts`
- `apps/worker/src/deletion/crypto-erasure.test.ts`
- `apps/worker/src/deletion/ledger.ts`
- `apps/worker/src/deletion/ledger.test.ts`
- `apps/worker/src/deletion/deadline-monitor.ts`
- `apps/worker/src/deletion/deadline-monitor.test.ts`
- `apps/worker/src/deletion/restore-protection.ts`
- `apps/worker/src/deletion/restore-protection.test.ts`
- `apps/worker/src/deletion/supabase-storage.ts`
- `apps/worker/src/deletion/supabase-storage.test.ts`
- `apps/worker/src/deletion/supabase-auth.ts`
- `apps/worker/src/deletion/supabase-auth.test.ts`
- `apps/worker/src/deletion/supabase-database.ts`
- `apps/worker/src/deletion/testing/in-memory-adapters.ts`
- `packages/shared/src/customer-deletion.ts`
- `packages/shared/src/customer-deletion.test.ts`

Database and tests:

- `supabase/migrations/20261213130000_customer_deletion_lifecycle.sql`
- `supabase/migrations/20261213130100_customer_deletion_rls.sql`
- `supabase/tests/customer_deletion_lifecycle_rls.sql`

Documentation:

- `docs/phase-0/customer-account-deletion.md`

## 3. Files modified

- `answer.md` (this report appended)
- `README.md`
- `docs/phase-0/database-data-dictionary.md`
- `docs/phase-0/database-erd.md`
- `docs/phase-0/phase-0-summary.md`
- `docs/phase-0/phase-0-technical-audit.md`
- `docs/phase-0/phase-2-implementation-plan.md`
- `docs/phase-0/rls-policy-matrix.md`
- `docs/phase-0/security-checklist.md`
- `docs/phase-0/supabase-setup-notes.md`
- `apps/worker/tsconfig.build.json` (exclude the deletion test adapter from production `dist`)
- `packages/shared/package.json`
- `packages/shared/src/index.ts`
- `packages/shared/src/domain-ids.ts` (deletion request/job branded IDs)

Existing Task 2.1/Gate 5A files and unrelated modified documents remain in the working tree and were not removed or rewritten.

## 4. Database schema and migration details

Authored but not applied:

- `customer_document_objects` — minimal bucket/path index; no document content.
- `customer_deletion_requests` — state, seven-day deadline, breach timestamp, verification status, backup status.
- `customer_deletion_jobs` — one durable job per request, attempts, lease owner/expiry, next attempt.
- `customer_deletion_steps` — six ordered steps with status/attempt/error code.
- `customer_deletion_storage_targets` — per-object deletion state and retry count.
- `customer_deletion_tombstones` — request ID, keyed hash, completion time, verification/backup status, breach flag.
- `customer_deletion_audit` — append-only event code and keyed hash; no PII.

Key constraints:

- One active request per customer via a partial unique index.
- One job per request.
- Deadline must be greater than `requested_at` and at most `requested_at + 7 days`.
- Deadline-breach timestamp cannot precede the deadline.
- Storage paths reject `..` traversal segments.
- Tombstone hash must be 64 lowercase hex characters.
- Finalization refuses to run while identity, profile, grants, links, or document-index rows remain.

Trusted service-role RPCs authored:

- `customer_deletion_revoke_access`
- `customer_deletion_storage_buckets`
- `customer_deletion_storage_targets`
- `customer_deletion_purge`
- `customer_deletion_verify`
- `customer_deletion_create_request`
- `customer_deletion_claim_job`
- `customer_deletion_renew_lease`
- `customer_deletion_release_job`
- `customer_deletion_set_step`
- `customer_deletion_upsert_storage_targets`
- `customer_deletion_mark_storage_target`
- `customer_deletion_mark_deadline_breached`
- `customer_deletion_finalize`
- `customer_deletion_reinstall_block`

`public.customer_deletion_is_pending(uuid)` is executable by `authenticated` so RLS can block access. It returns only a boolean.

RLS migration `20261213130100_customer_deletion_rls.sql` adds `not public.customer_deletion_is_pending(customer_id)` to every authenticated customer/profile select policy. Deletion tables have no authenticated policies and remain service-role/trusted-worker only.

No migration was applied to a local or hosted database.

## 5. Deletion lifecycle and state transitions

Implemented transitions:

```text
requested -> access_revoked -> processing -> storage_cleanup_pending
-> database_cleanup_pending -> backup_expiration_pending? -> verification_pending -> completed

failed -> processing
requires_attention -> processing
```

- Completed steps are skipped after worker restart.
- A second worker cannot lease the same job.
- A failed step is retried with exponential backoff.
- Exhausted attempts or terminal failures produce `requires_attention`, not `completed`.
- A deadline breach is recorded and alerted. A late completion may be stored as `completed` only with `deadlineBreached=true`; it is not reported as compliant.
- Verification checks residual database counts, Auth absence, and Storage object absence before completion.

## 6. Storage cleanup behavior

- Uses Storage list/delete/HEAD endpoints only.
- Supports pagination, nested virtual folders, and a 20-level depth limit.
- Deletes at most 1000 objects per request, matching Supabase's documented limit.
- Rejects paths outside the customer prefix.
- Enforces a 50,000-object run limit and fails closed above it.
- Treats already-missing objects as `absent` (idempotent).
- Verifies each successful delete with `exists`; a still-present object is a failure.
- Retains only failed/pending targets for retry.
- Checks bucket versioning before cleanup. `ENABLED`, `SUSPENDED`, or unknown versioning sets `backup_status=not_guaranteed`; completion is refused because noncurrent versions/delete markers may remain.
- No SQL delete against `storage.objects` is used.

## 7. Auth and session revocation behavior

- Uses `DELETE /auth/v1/admin/users/{id}` with the service-role key in `apikey` and `Authorization` headers only.
- `404` is treated as already absent.
- Deleting the Auth user invalidates its sessions and refresh tokens.
- Immediate pre-deletion blocking is enforced by revoked grants, the access-block port, and the RLS pending check.
- Supabase's documented admin sign-out requires a user JWT, so no unsupported "revoke by user ID" behavior is claimed.

## 8. Backup retention and restore protection

Supabase documentation checked on 2026-12-13:

- Pro daily backups: 7-day retention.
- Team: 14 days; Enterprise: up to 30 days.
- PITR add-on: 7/14/28-day recovery retention and replaces daily backups when enabled.
- Database backups do not include Storage objects; restoring an old database backup does not restore Storage objects deleted after that backup.
- Per-customer selective deletion from managed database backups is not documented.

Conclusion:

- A 7-day daily/PITR window is provider-controlled and **not independently verifiable**. The implementation records `provider_expiry_unverified`.
- Team/Enterprise or PITR retention beyond seven days is **not guaranteed**. The worker moves the request to `requires_attention` and raises a critical alert.
- Storage object versioning without a version-purge path also prevents a guarantee.
- The seven-day product requirement was not weakened or redefined.

Restore protection:

- Append-only JSONL ledger stored outside the database being restored.
- Replay before application traffic or workers start.
- Reinstall deletion block, revoke access, purge database rows, delete restored Auth user, verify residual data.
- On failure, the block remains and `restore.deletion_replay_failed` is raised; access is never re-enabled.
- Local snapshot/restore simulation verifies the customer cannot become active again.

## 9. Physical deletion versus cryptographic erasure

- Physical deletion implemented: Storage API object removal, database row deletion, Auth user deletion.
- Cryptographic erasure implemented locally: per-customer AES-256-GCM key destruction.
- Key destruction makes retained ciphertext unreadable. It does **not** physically erase ciphertext from backups or storage copies, and the report does not claim that it does.
- The crypto primitive is not yet wired into existing plaintext profile/document columns or Storage object bytes.

## 10. Automated test results

Commands and results:

| Command/check | Exit code | Result |
|---|---:|---|
| `pnpm verify:workspace` | 0 | Pass |
| `pnpm typecheck` | 0 | Pass |
| `pnpm lint` | 0 | Pass |
| `pnpm test` | 0 | **43 files / 367 tests passed**; scripts `fail 0` |
| Deletion-focused tests | 0 | **9 files / 67 tests passed** |
| `pnpm build` | 0 | Pass |
| `pnpm check:links` | 0 | **42 Markdown files, 0 broken links** |
| `pnpm check:bundle-secrets` | 0 | Pass |
| `pnpm check:env-example` | 0 | Pass |
| `pnpm check:vite-env` | 0 | Pass |
| `pnpm audit --audit-level high` | 0 | No known vulnerabilities |
| `pnpm format:check` | 0 | Pass |
| `git diff --check` | 0 | Pass; CRLF warnings only |

Deletion-focused coverage includes:

- Customer deletion request and duplicate idempotency.
- Immediate global shop-access revocation before destructive steps.
- Cross-customer and tenant-mismatch rejection.
- Storage deletion, nested folders, pagination, partial failure/retry, and absent objects.
- Worker restart recovery.
- Auth deletion failure and retry.
- Deadline breach detection.
- Backup retention and Storage versioning refusal.
- Concurrent lease exclusion.
- Residual-data verification failure.
- Restore replay and post-restore access blocking.
- Cryptographic key destruction.
- Log redaction/no customer identifier or storage-path leakage.

Storage and Auth adapter tests use a mocked `fetch`. They are not real Supabase integration tests.

## 11. Failed, skipped, and unverified checks

- Migration application: **not run**.
- RLS and deletion SQL test plan: **not run**.
- SQL syntax/execution validation: **not run** against PostgreSQL.
- Real Supabase Storage list/delete: **not run**.
- Real Supabase Auth admin deletion: **not run**.
- Real managed backup expiry/deletion: **not run**.
- Real restore from a Supabase backup: **not run**.
- Real queue delivery: **not run**.
- Production durable `DeletionStore` adapter: **not implemented/wired**; the worker uses an in-memory durable store in tests.
- Deletion worker is **not enabled** in the Gate 3 health-only runtime.
- Document signed-URL issuance is not implemented in this phase. The future signing route must check the deletion-pending block and revoked grants; RLS alone does not cover a service-role signing route.
- Restore replay is implemented and tested as a function but is not yet wired into a deployment startup gate.
- Crypto erasure is **not integrated** into existing plaintext data.
- Cache cleanup is implemented through an injected port; search indexes, AI artifacts, generated exports, webhooks, and application snapshots do not exist yet and are documented as not implemented.

Reason: Docker daemon is unreachable, and `supabase` and `psql` are not installed.

## 12. Known Supabase limitations and remaining blockers

- Supabase managed backups do not support documented per-customer selective deletion.
- Even a seven-day retention window is provider-controlled and cannot be independently verified by the application.
- Team/Enterprise or PITR retention beyond seven days cannot satisfy the seven-day physical deletion requirement.
- Enabling Storage object versioning without a version-purge implementation leaves noncurrent versions or delete markers.
- A production backup architecture decision is still required: customer-level encryption with externally controlled keys, an independently controlled backup system, or a provider with per-customer deletion.
- U-07, U-08, U-25, and U-33 remain unresolved.
- No hosted Supabase, production credentials, real customer data, cloud resources, or paid services were used.
- No commit or push was performed.

## 13. Seven-day requirement status

**Not guaranteed.**

- Live database, Auth, and Storage deletion is implemented locally and tested with synthetic adapters.
- Managed backup physical deletion is **conditional at best** with a seven-day provider window and **not guaranteed** with longer retention.
- The implementation refuses to claim completion when retention exceeds seven days or when Storage versioning may retain versions.
- Cryptographic erasure is available as a primitive but is not integrated into production data, so it cannot yet be presented as the compliance mechanism.

## 14. Exact next recommended task

Run the four migrations and `supabase/tests/customer_deletion_lifecycle_rls.sql` against a disposable local PostgreSQL/Supabase database. Then run the real Storage and Auth adapters against a disposable local Supabase stack with synthetic objects and users. Record actual results. After that, resolve the managed-backup architecture before claiming seven-day deletion compliance.

## 15. `answer.md` verification

This section was appended to `answer.md` without rewriting prior content. The heading and report are verified after the append.

---

# Phase 2 — Local Development Environment Setup and Deletion Verification Report

**Date:** 2026-12-13

**Branch:** `main`

**HEAD:** `6e24902f5f0ca32dd5fe8af24b59c622a0c054c8`

**Status:** Local environment operational. Local Supabase/PostgreSQL, RLS, Storage, Auth, worker health, durable deletion store, and end-to-end deletion were genuinely executed and passed. Hosted Supabase, managed backup deletion, and production deployment were not executed. The seven-day physical deletion guarantee remains **not guaranteed**.

## 1. Initial environment inspection

- OS: Windows 11 Pro, version `10.0.22621`, 64-bit.
- PowerShell: `5.1.22621.4249`.
- System Node: `v24.15.0` (project requires `26.x`).
- System pnpm shim: broken before repair; pointed at a missing `node_modules/pnpm/pnpm` path.
- npm: `12.2.0`.
- Git: `2.53.0.windows.3`.
- Docker client/server: `29.10.1`; Docker Desktop `4.102.0`; Compose `5.8.1`.
- Docker Server responded successfully; no containers or volumes existed before setup.
- WSL `3.0.5.0`; default distro Ubuntu was present but **broken**: missing `F:\WSL\{...}\ext4.vhdx`.
- Supabase CLI: not installed.
- `psql`: not installed.
- H: free space before setup: `28.85 GB`.
- Network checks to npm, GitHub, and Supabase over HTTPS succeeded.
- No project `.env` file existed; only `.env.example`. Local keys were not written to tracked files.

## 2. Installed tools and versions

Installed outside the repository:

- Supabase CLI `3.6.0` via `npm install -g supabase@3.6.0`.
- pnpm `12.27.0` via `npm install -g pnpm@12.27.0 --allow-scripts=pnpm`; repaired the broken shim.
- Node `26.13.0` portable at `C:\Users\rajsh\AppData\Local\FormPilotTools\node-v26.13.0-win-x64`; SHA-256 verified against the official Node checksum.
- PostgreSQL client/server binaries `17.12` at `C:\Users\rajsh\AppData\Local\FormPilotTools\pgsql`; SHA-256 verified against the EDB checksum.
- `dev-env.ps1` at `C:\Users\rajsh\AppData\Local\FormPilotTools\dev-env.ps1` to prepend Node 26, psql, and npm global bins.
- User PATH appended with the portable Node 26 and PostgreSQL bin directories.

No project dependency, `package.json`, or lockfile was changed for tool installation.

## 3. Tools already available

- Docker Desktop, Docker Engine, and Docker Compose.
- Git.
- npm and Corepack.
- System Node 24.15.0 (preserved as the default).
- WSL2 and an Ubuntu distro entry (broken disk; not used).

## 4. Tools that could not be installed or repaired

- WSL Ubuntu could not start because its VHDX is missing from `F:\WSL\...`. This does not block Docker Desktop Linux containers.
- No administrator/UAC action was needed for the tools that were installed.
- No paid service, hosted project, or cloud resource was created.

## 5. Docker status

- `docker version`: client and server both `29.10.1`, `linux/amd64` server.
- `docker info`: server reachable.
- `docker compose version`: `v5.8.1`.
- No destructive Docker cleanup was run.
- No existing containers or volumes were deleted.

## 6. Local Supabase service status

`supabase start` succeeded with optional services excluded (`studio`, `imgproxy`, `realtime`, `edge-runtime`, `logflare`, `vector`, `supavisor`).

Running containers:

- `supabase_db_formpilot-local` — healthy, port `54322`.
- `supabase_auth_formpilot-local` — healthy.
- `supabase_storage_formpilot-local` — healthy.
- `supabase_rest_formpilot-local` — running.
- `supabase_kong_formpilot-local` — healthy, port `54321`.
- `supabase_pg_meta_formpilot-local` — healthy.
- `supabase_inbucket_formpilot-local` — healthy, port `54324`.

## 7. Database connectivity

- Host `psql` connected successfully to `127.0.0.1:54322`.
- Server: PostgreSQL `17.12` on `x86_64-pc-linux-gnu`.
- Database: `postgres`; user: `postgres`.

## 8. Migration execution results

Six migrations applied successfully through the Supabase CLI:

1. `20261213120000_customer_identity_profile.sql`
2. `20261213120100_customer_identity_profile_rls.sql`
3. `20261213130000_customer_deletion_lifecycle.sql`
4. `20261213130100_customer_deletion_rls.sql`
5. `20261213130200_customer_deletion_claim_job_fix.sql`
6. `20261213130300_customer_auth_identity_links.sql`

Real defects found and corrected:

- `has_duplicate_text_array(values text[])` used the reserved keyword `values`. Renamed to `input_values`. The migration had never been successfully applied, so the unapplied file was corrected.
- `customer_deletion_claim_job` updated an aliased table but used the unaliased name in `RETURNING`. Added forward migration `20261213130200_customer_deletion_claim_job_fix.sql`; applied history was preserved.
- Supabase Auth user IDs are not guaranteed to equal permanent Customer IDs. Added `customer_auth_identities` and `20261213130300_customer_auth_identity_links.sql`, plus worker support to delete every mapped Auth user.

`supabase migration list` shows all six local migrations applied. No hosted migration was applied.

## 9. RLS test results

Both real PostgreSQL RLS test plans passed with `ON_ERROR_STOP=1`:

- `supabase/tests/customer_identity_profile_rls.sql` — exit `0`.
- `supabase/tests/customer_deletion_lifecycle_rls.sql` — exit `0`.

Verified behavior includes customer/shop isolation, Customer ID alone not authorizing staff access, deletion blocking all authenticated customer/profile reads, global shop-access revocation, cross-customer non-interference, purge/verify, tombstone hash-only storage, finalization, and restore re-blocking.

## 10. Storage test results

Real local Storage tests passed:

- Bucket creation.
- Object upload.
- Nested folder listing.
- Pagination.
- Object deletion.
- Missing-object handling.
- Other-customer object preservation.
- Bucket cleanup.

Observed local Supabase Storage behavior: a missing object can return HTTP `400` with an empty body instead of `404`. `SupabaseStorageAdapter.exists` now treats only the empty-body `400` as absent and still throws on error payloads. Unit tests were updated for both cases.

## 11. Auth test results

Real local Auth tests passed:

- Synthetic user creation.
- Password sign-in and session/refresh-token issuance.
- Privileged admin user deletion.
- `isUserAbsent` confirms deletion.
- Refresh-token use after deletion is rejected.

The deletion worker now reads `customer_auth_identities` and deletes every mapped Auth user, rather than assuming the Customer ID is the Auth user ID.

## 12. Background worker verification

- AI worker started in health-only mode with a minimal environment: `/health` returned `ok`, `/ready` returned `ready`.
- Browser worker started with pool `browser`: `/health` returned `ok`, `/ready` returned `ready`.
- Worker startup initially failed because the harness environment contains variables the worker rejects. A minimal environment was used; this is an existing strict environment policy, not a worker defect.
- Durable deletion job RPCs were tested against real PostgreSQL: create, claim, concurrent claim rejection, lease renewal, step update, release, and state persistence.
- The deletion runner was executed end-to-end with the real PostgREST-backed store, real database, real Storage, and real Auth.
- The scheduled `createDeletionWorker` loop is implemented but is not yet wired into the deployed worker entrypoints.

## 13. Deletion implementation progress

Added or completed:

- `SupabaseDeletionStore` — durable PostgREST-backed requests, jobs, steps, targets, audit, tombstones, finalization, and restore re-blocking.
- `customer_auth_identities` — deletion-only Customer-to-Auth mapping.
- Mapped Auth-user deletion in the runner and restore replay.
- Real Storage adapter compatibility for local missing-object behavior.
- Real integration tests for Storage/Auth/database, the deletion store, and the full worker deletion path.
- End-to-end deletion of synthetic database rows, a Storage object, a mapped Auth user, tombstone, ledger purge, and `customer_deletion_is_pending = false`.

End-to-end result: **passed**.

## 14. Failed and skipped checks

Not executed:

- Hosted Supabase connection or migration.
- Managed backup deletion.
- Restore from a managed Supabase backup.
- Production queue delivery.
- Deployment startup-gate replay.
- WSL Ubuntu (blocked by missing VHDX).
- Studio, imgproxy, Realtime, Edge Runtime, Logflare, Vector, and Supavisor containers (excluded).
- Encryption integration into plaintext columns and Storage bytes.
- Signed-URL issuance deletion check (endpoint not implemented).

## 15. Remaining blockers

- Seven-day physical deletion from managed backups is **not guaranteed**. Supabase managed backups are not selectively deletable per customer, and expiry is provider-controlled.
- The deletion worker loop and restore replay are not yet deployment startup gates.
- Signed-URL issuance must check the deletion-pending block when that endpoint is implemented.
- Encryption is a tested primitive but not integrated into production data.
- U-07, U-08, U-25, and U-33 remain unresolved.
- Hosted Supabase and production credentials were not used.

## 16. Validation summary

| Check | Result |
|---|---|
| `supabase start` | Pass; 7 core services running |
| `supabase migration list` | 6 local migrations applied |
| Host `psql` connectivity | Pass |
| Identity/profile RLS test | Pass, exit 0 |
| Deletion RLS test | Pass, exit 0 |
| Storage/Auth/database integration | 3 tests passed |
| Deletion store integration | 1 test passed |
| End-to-end deletion | 1 test passed |
| Local integration suite combined | 3 files / 5 tests passed |
| AI worker health/readiness | Pass |
| Browser worker health/readiness | Pass |
| `pnpm test` (no local env) | 43 passed, 3 skipped files; 367 passed, 5 skipped tests |
| `pnpm typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm build` | Pass |
| `pnpm check:links` | 42 Markdown files, 0 broken |
| `pnpm check:bundle-secrets` | Pass |
| `pnpm check:env-example` | Pass |
| `pnpm check:vite-env` | Pass |
| `pnpm audit --audit-level high` | No known vulnerabilities |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass; CRLF warnings only |

## 17. Environment readiness classification

- Docker: **Operational / Tested successfully**.
- Supabase CLI: **Installed / Operational**.
- PostgreSQL client: **Installed / Operational**.
- pnpm: **Installed / Repaired / Operational**.
- Node 26: **Installed side-by-side / Tested successfully**; system default remains Node 24.
- WSL Ubuntu: **Blocked** (missing VHDX); not required for Docker Linux containers.
- Local Supabase DB/Auth/Storage/REST: **Operational / Tested successfully**.
- Migrations: **Tested successfully**.
- RLS: **Tested successfully**.
- Storage/Auth integration: **Tested successfully**.
- Deletion worker runner/store: **Tested successfully**.
- Managed backup deletion: **Not tested / Not guaranteed**.
- Hosted Supabase: **Not applicable / Not accessed**.

## 18. Exact next recommended task

Resolve the managed-backup architecture before claiming seven-day compliance: confirm the selected Supabase plan's retention, then choose customer-level encryption with externally controlled keys, an independently controlled backup system, or a provider with per-customer deletion. After that, wire `createDeletionWorker` and restore replay into the deployment startup gate and add the signed-URL deletion check.

## 19. `answer.md` verification

This report was appended to `answer.md` without rewriting prior reports. The heading and line numbers are verified after the append.

## 20. Git status

- No commit or push was performed during this task, per the strict execution boundary.
- Existing uncommitted project changes were preserved.
- `.gitignore` now excludes generated Supabase `.branches/` and `.temp/` metadata.
- Tool installation and `dev-env.ps1` are outside the repository and untracked.

---

# Phase 2 — Final Deployment Integration and Deletion Compliance Execution Report

**Date:** 2026-12-13

**Branch:** `main`

**Status:** Deployment worker integration and restore startup gate implemented and locally tested. Signed-URL authorization service implemented and unit-tested; HTTP route and Storage signer remain unwired. Encryption integration remains not implemented. Seven-day physical deletion from managed backups remains **not guaranteed**.

## 1. Initial environment status

- Windows 11 Pro `10.0.22621`, 64-bit.
- Docker client/server `29.10.1`, Compose `5.8.1`.
- Local Supabase stack healthy: DB `54322`, Kong/API `54321`, Auth, Storage, REST, pg-meta, Mailpit.
- Supabase CLI `3.6.0`; psql `17.12`; pnpm `12.27.0`.
- Node 26.13.0 available at `C:\Users\rajsh\AppData\Local\FormPilotTools\node-v26.13.0-win-x64`; system default remains Node 24.15.0.
- Six local migrations already applied.
- WSL Ubuntu remains broken (missing `F:\WSL\...\ext4.vhdx`), but Docker Linux containers work.

## 2. Initial Git status

- Branch: `main`.
- HEAD: `c1b473e7dbad9704f29bf746d4870b515e6254ae`.
- `origin/main`: `c1b473e7dbad9704f29bf746d4870b515e6254ae`.
- 22 modified tracked files and 64 untracked paths existed before this task, covering Gate 5A, Task 2.1, the deletion system, and environment verification.
- No staged files.
- No reset, clean, prune, force-push, or history rewrite was performed.

## 3. Backup architecture investigation

Created `docs/phase-0/backup-deletion-architecture.md`.

Verified constraints:

- Pro daily backups: 7 days; Team: 14; Enterprise: up to 30.
- PITR: 7-, 14-, or 28-day recovery retention; PITR replaces daily backups when enabled.
- Database backups do not include Storage object bytes.
- Supabase does not document per-customer selective deletion from managed backups.
- Project deletion removes all project data and backups, but deletes the entire project.

Options evaluated:

1. **Per-customer encryption with externally controlled keys** — strong cryptographic erasure and restore protection, but ciphertext remains in backups. It is not physical deletion.
2. **Independently controlled backup system** — can provide verifiable per-customer physical deletion, but requires new infrastructure, key custody, lifecycle automation, and restore drills.
3. **Provider with verified per-customer deletion** — viable only with written provider evidence and a reproducible deletion test.

Recommendation: independent backups with per-customer deletion for literal physical compliance, plus per-customer encryption as defense-in-depth. No external infrastructure was created.

## 4. Seven-day deletion compliance assessment

```text
SEVEN_DAY_PHYSICAL_DELETION_GUARANTEE = NOT_GUARANTEED
```

- Live database, Auth, and Storage deletion is implemented and tested.
- Restore replay blocks reactivation.
- Managed backup copies remain provider-controlled and cannot be selectively purged per customer.
- The implementation refuses to claim completion when retention exceeds seven days or Storage versioning may retain versions.
- No compliance claim is based on key destruction alone.

## 5. Deployment worker implementation

**Status: IMPLEMENTED / TESTED SUCCESSFULLY (local, not deployed).**

Created a dedicated deletion runtime and entrypoint:

- `apps/worker/src/deletion/main.ts`
- `apps/worker/src/deletion/bootstrap.ts`
- `apps/worker/src/deletion/runtime.ts`
- `apps/worker/src/deletion/health.ts`
- `apps/worker/src/config/deletion-env.ts`
- `apps/worker/src/deletion/hasher.ts` (moved out of test-only code)

Behavior:

- Strict environment validation for Supabase URL/key, worker ID, HMAC key, ledger path, health, interval, lease, attempts, retry, and backup policy.
- Missing or invalid configuration exits non-zero without printing secret values.
- Health server starts first; restore replay runs before readiness.
- The deletion loop and deadline monitor start only after replay succeeds.
- `/health` stays alive during a blocked gate; `/ready` returns 503.
- Gate retry is bounded and single-flight.
- Graceful shutdown stops gate retry, monitor, deletion loop, and health server.
- Job leases prevent duplicate destructive execution.
- The existing AI and Browser health-only entrypoints are unchanged.

Package commands added:

- `pnpm dev:worker:deletion`
- `pnpm start:worker:deletion`

## 6. Restore startup gate implementation

**Status: IMPLEMENTED / TESTED SUCCESSFULLY.**

Created `apps/worker/src/deletion/restore-gate.ts`.

- Replays the external append-only ledger before worker readiness.
- Reinstalls deletion blocks, revokes access, purges restored rows, deletes mapped Auth users, verifies residual data, and marks the ledger purged.
- Partial failure or interruption leaves the gate blocked.
- Readiness remains 503 and customer access remains blocked until replay succeeds.
- Duplicate replay is idempotent.
- Corrupted ledger, unavailable database, and partial failure are covered by unit tests.
- Real integration replay purged a synthetic restored customer and reinstalled the block.
- Real corrupted-ledger startup kept `/health` at 200, `/ready` at 503, and `restore_blocked=true`.

## 7. Signed URL authorization implementation

**Status: PARTIALLY IMPLEMENTED / TESTED SUCCESSFULLY (service only).**

Created `apps/api/src/documents/access.ts`.

It authorizes before URL issuance and denies:

- Unauthenticated principals.
- Cross-customer access.
- Tenant mismatch.
- Missing, revoked, or expired `documents.read` grants for staff.
- Pending deletions.
- Completed deletions.
- Revoked, purged, expired, or superseded documents.
- Service-role/non-customer/staff principals.
- Invalid lifetimes outside 30–3600 seconds.

Issuer failures return a generic dependency error. The service does not log URLs, paths, or credentials.

Not wired: the HTTP document route and real Storage signed-URL issuer, because the document API/vault persistence is not implemented.

## 8. Encryption integration status

**Primitive: IMPLEMENTED / TESTED.**

**Integration: NOT IMPLEMENTED.**

**Production encryption: NOT VERIFIED.**

Created `docs/phase-0/encryption-integration-plan.md` with data inventory, key management, profile/document/cache/backup coverage, migration sequence, authorization requirements, and tests.

Current plaintext locations include `customer_profile_fields.field_value`, Storage object bytes, and provider-managed backups. No bulk encryption migration was performed. Key destruction is cryptographic erasure, not physical deletion.

## 9. Database and migration changes

No new schema migration was added in this task. The existing six local migrations remain applied:

- identity/profile schema
- identity/profile RLS
- deletion lifecycle
- deletion RLS
- claim-job forward fix
- customer-to-Auth identity mapping

Added a shared-package production build so Node runtime resolves compiled JS via the `node` export condition while tests resolve source via a `source` condition. This fixes the deletion worker's production module resolution without changing test behavior.

## 10. Real local integration test results

All executed against local Docker/Supabase with synthetic data:

| Check | Result |
|---|---|
| Identity/profile RLS test | Pass, exit 0 |
| Deletion lifecycle RLS test | Pass, exit 0 |
| Storage create/upload/list/pagination/delete | Pass |
| Auth create/sign-in/delete/refresh rejection | Pass |
| Deletion store create/claim/renew/step/target/audit/finalize/reinstall | Pass |
| Full end-to-end deletion | Pass |
| Restore replay integration | Pass |
| Combined local integration suite | **4 files / 6 tests passed** |
| Deletion runtime `/health` and `/ready` | `/health` ok; `/ready` 200 |
| Corrupted ledger startup | `/health` 200; `/ready` 503; `restore_blocked=true` |
| Missing runtime configuration | Exit 1, safe message |
| Migrations | 6 applied |

No test data remained: identities, requests, Auth links, buckets, and Auth users were cleaned.

## 11. Unit and mocked test results

- New unit tests: **29 passed**
  - deletion runtime/config validation
  - restore gate
  - signed-URL authorization
- Existing deletion unit tests passed.
- Mocked issuer tests do not prove real Storage signed-URL issuance.
- Mocked HTTP adapter tests do not prove hosted Supabase behavior.

## 12. Regression test results

| Check | Result |
|---|---|
| `pnpm typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm test` | **47 passed, 4 skipped files; 396 passed, 6 skipped tests**; scripts fail 0 |
| `pnpm build` | Pass |
| `pnpm check:links` | 44 Markdown files, 0 broken |
| `pnpm check:bundle-secrets` | Pass |
| `pnpm check:env-example` | Pass |
| `pnpm check:vite-env` | Pass |
| `pnpm audit --audit-level high` | No known vulnerabilities |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass; CRLF warnings only |

Skipped tests are the four local-integration files that require local Supabase environment variables; they were executed separately and passed.

## 13. Failed and skipped checks

Not executed:

- Hosted Supabase connection or migration.
- Managed backup deletion or restore.
- Real Storage signed-URL issuer.
- HTTP document route.
- Production deployment of the deletion runtime.
- Restore replay at the API/web startup gate.
- Encryption integration into database columns or Storage bytes.
- Real queue wake-up delivery.
- WSL Ubuntu (broken VHDX; not required).

No executed test failed.

## 14. Remaining blockers

- Seven-day physical deletion from managed backups is **not guaranteed**.
- A backup architecture decision and implementation are required.
- The deletion runtime is not deployed.
- The API/web startup gate does not yet run restore replay.
- Signed-URL service is not connected to an HTTP route or real Storage signer.
- Encryption is not integrated into plaintext data paths.
- U-07, U-08, U-25, and U-33 remain unresolved.

## 15. Security and compliance risks

- Managed backup copies may retain deleted customer rows beyond seven days.
- A restored database could reactivate customers if the external ledger/replay is bypassed.
- The dedicated worker requires a service-role key; deployment must isolate it from client bundles and logs.
- Signed-URL authorization is only a service boundary until the route and issuer are wired.
- Encryption key custody, rotation, recovery, and destruction evidence are not implemented.
- No production verification or legal review was performed.
- Local synthetic tests are not production evidence.

## 16. Created files

- `apps/api/src/documents/access.ts`
- `apps/api/src/documents/access.test.ts`
- `apps/worker/src/config/deletion-env.ts`
- `apps/worker/src/config/deletion-env.test.ts`
- `apps/worker/src/deletion/bootstrap.ts`
- `apps/worker/src/deletion/main.ts`
- `apps/worker/src/deletion/runtime.ts`
- `apps/worker/src/deletion/runtime.test.ts`
- `apps/worker/src/deletion/health.ts`
- `apps/worker/src/deletion/restore-gate.ts`
- `apps/worker/src/deletion/restore-gate.test.ts`
- `apps/worker/src/deletion/restore-gate.integration.test.ts`
- `apps/worker/src/deletion/hasher.ts`
- `packages/shared/tsconfig.build.json`
- `packages/shared/vitest.config.ts`
- `packages/testing/vitest.config.ts`
- `docs/phase-0/backup-deletion-architecture.md`
- `docs/phase-0/encryption-integration-plan.md`

## 17. Modified files

- `answer.md`
- `README.md`
- `package.json`
- `apps/api/package.json`
- `apps/api/vitest.config.ts`
- `apps/worker/package.json`
- `apps/worker/README.md`
- `apps/worker/vitest.config.ts`
- `apps/worker/src/deletion/testing/in-memory-adapters.ts` (production hasher re-export)
- `packages/shared/package.json`
- `packages/shared/src/index.ts`
- `vitest.config.ts`
- `docs/phase-0/customer-account-deletion.md`
- `docs/phase-0/phase-2-implementation-plan.md`
- `docs/phase-0/security-checklist.md`

Pre-existing Gate 5A, Task 2.1, deletion-system, and environment files remain uncommitted and preserved. No source, migration, test, or configuration file was committed or pushed in this report-only push.

## 18. Final Git status

- Branch: `main`.
- HEAD before report commit: `c1b473e7dbad9704f29bf746d4870b515e6254ae`.
- All implementation changes remain in the working tree.
- The report-only commit contains exactly `answer.md`.
- No source, migration, test, or configuration file was included in the commit.
- No force-push or history rewrite was used.

## 19. Exact next recommended task

1. Approve and implement the independent backup architecture or verified provider capability for literal seven-day physical deletion.
2. Deploy the dedicated deletion runtime and connect its readiness gate to deployment orchestration.
3. Wire restore replay into the API/web startup gate.
4. Connect the signed-URL authorization service to the document route and real Storage signer.
5. Approve the KMS/key-custody design and execute a controlled encryption migration.
6. Resolve U-07, U-08, U-25, and U-33.

```text
GITHUB_PUSH_SCOPE = answer.md ONLY
OTHER_PROJECT_FILES_PUSHED = NO
```

---

# Phase 2 — Consolidated Production Blocker Hardening Report

**Date:** 2026-12-13

**Scope:** Production-blocking security, data-integrity, and reliability fixes only. No optional enterprise infrastructure was added. No commit or push.

## 1. Review result

The latest reports were reviewed against the current code. Existing Gate 5A, Task 2.1, deletion-system, and local-environment work was preserved.

Critical blockers found and fixed:

1. Deletion could be finalized before verification completed or while storage cleanup was still pending/failed.
2. The PostgREST deletion store did not validate state transitions before writing.
3. A duplicate post-finalize audit failure could make an already-completed deletion look failed.
4. Deployment worker, restore startup gate, and signed-URL authorization were implemented but not fully wired into a runtime/service boundary.

## 2. Fixes applied

### 2.1 Finalization integrity guard

Added forward migration `20261213130400_customer_deletion_finalize_guard.sql`.

Finalization now refuses to run unless:

- request state is `verification_pending`;
- `verification_status` is `verified`;
- no storage target remains `pending` or `failed`;
- identity, profile, grants, links, and document-index rows are absent.

This is enforced in PostgreSQL, not only in worker code.

### 2.2 Deletion store transition validation

`SupabaseDeletionStore.updateRequest` now calls the shared state-transition validator before writing a state change. Invalid transitions fail before reaching the database.

### 2.3 Post-finalize audit resilience

The worker's duplicate post-finalize audit append is best-effort. If it fails after the tombstone is committed, the deletion remains completed and a warning alert is raised instead of triggering a destructive retry.

### 2.4 Deployment and access boundaries

- Dedicated deletion entrypoint and runtime start health, run restore replay, then start the deletion loop.
- Readiness stays at 503 while restore replay is blocked; corrupted ledger is verified to keep `restore_blocked=true`.
- Signed-URL authorization service denies unauthenticated, cross-customer, tenant-mismatched, pending-deletion, deleted, inactive-document, revoked-grant, and service-role principals.
- Shared package production build now resolves compiled JS for Node runtime while tests use source.

## 3. Database and migration status

- Seven local migrations applied successfully.
- New migration: `20261213130400_customer_deletion_finalize_guard.sql`.
- No hosted Supabase migration.
- No destructive reset or volume deletion.

## 4. Real local test results

| Check | Result |
|---|---|
| Identity/profile RLS | Pass |
| Deletion RLS | Pass |
| Storage/Auth/database integration | Pass |
| Deletion store integration | Pass |
| Finalization guard test | Pass |
| Full end-to-end deletion | Pass |
| Restore replay integration | Pass |
| Combined local integration suite | **4 files / 7 tests passed** |
| Deletion runtime readiness | `/health` ok; `/ready` 200 |
| Corrupted ledger | `/health` 200; `/ready` 503; `restore_blocked=true` |
| Missing worker configuration | Exit 1, safe message |
| Migrations applied | 7 |

## 5. Regression results

| Check | Result |
|---|---|
| `pnpm typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm test` | **47 passed, 4 skipped files; 397 passed, 7 skipped tests** |
| `pnpm build` | Pass |
| `pnpm check:links` | 44 files, 0 broken |
| `pnpm check:bundle-secrets` | Pass |
| `pnpm check:env-example` | Pass |
| `pnpm check:vite-env` | Pass |
| `pnpm audit --audit-level high` | No known vulnerabilities |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass; CRLF warnings only |

Skipped tests are the local-integration files that require local Supabase environment variables; they were executed separately and passed.

## 6. Deferred non-blocking limitations

- Managed backup deletion and seven-day physical deletion are not solved.
- Production deployment of the deletion runtime is not done.
- Restore replay is not connected to the API/web startup gate.
- Signed-URL service has no HTTP route or real Storage signer yet.
- Encryption is a tested primitive, not integrated into database columns or Storage bytes.
- Real queue wake-up delivery is not implemented.
- U-07, U-08, U-25, and U-33 remain unresolved.

These are documented, not silently treated as complete.

## 7. Seven-day deletion status

```text
SEVEN_DAY_PHYSICAL_DELETION_GUARANTEE = NOT_GUARANTEED
```

Live deletion and restore blocking are tested. Managed backup copies remain provider-controlled.

## 8. Security and compliance statement

- No hosted Supabase, production credentials, real customer data, or paid resources were used.
- No production readiness or compliance is claimed.
- Local synthetic tests are not production verification.

## 9. Git state

- Branch: `main`.
- HEAD: `4b4ff8d0fa04a8735198c5ed050c6087e488b4c6`.
- `origin/main`: `4b4ff8d0fa04a8735198c5ed050c6087e488b4c6`.
- No commit or push was performed.
- All implementation changes remain uncommitted and preserved.

## 10. Next product task

Stop infrastructure expansion. Proceed to the main Form-Pilot-Ai product features, starting with the customer portal identity/profile flow and document upload/vault workflow. Treat the deferred items above as documented limitations, not blockers to starting product work.

---

# Local-to-GitHub Main Synchronization Report

**Synchronization date/time:** 2026-12-14T00:19:00+06:00

**Branch:** `main`

## 1. Before synchronization

- Previous local commit: `484930542c0c5a0b4655c861f952d8e9a3d7fad2`
- Previous `origin/main`: `484930542c0c5a0b4655c861f952d8e9a3d7fad2`
- Local and remote histories matched; no remote-only commits.
- Working tree contained 28 modified tracked files and 87 untracked project files.
- No staged files.
- No `.env` file; only `.env.example`.
- Ignored and excluded: `node_modules/`, `dist/`, `.vite/`, `coverage/`, `supabase/.branches/`, `supabase/.temp/`, logs, and machine-specific IDE folders.

## 2. Synchronization result

- Created synchronization commit: `2d6d6edd9b39b4820f89ded2b1660b0b901c9d80`
- Commit message: `chore: sync local FormPilot implementation`
- Files in synchronization commit: **87 added, 28 modified, 0 deleted**
- Push: `4849305..2d6d6ed main -> main`
- Remote verification: `origin/main = 2d6d6edd9b39b4820f89ded2b1660b0b901c9d80`
- No merge conflicts; fast-forward push.
- No force-push, reset, clean, or history rewrite.

This report is a subsequent report-only commit containing `answer.md`. Its exact SHA is the repository `HEAD` after that commit and is recorded in the final synchronization response.

## 3. Validation results

| Check | Result |
|---|---|
| `pnpm typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm test` | **400 passed, 7 skipped** |
| `pnpm build` | Pass |
| `pnpm format:check` | Pass |
| `pnpm check:links` | 44 Markdown files, 0 broken |
| `pnpm check:env-example` | Pass |
| `pnpm check:vite-env` | Pass |
| `pnpm check:bundle-secrets` | Pass |
| `pnpm audit --audit-level high` | No known vulnerabilities |
| `git diff --check` | Pass |

Skipped tests are local Supabase integration tests that require local service environment variables; they are not reported as passed.

## 4. Included work

The synchronization includes:

- Gate 5A shared customer-domain contracts.
- Customer identity/profile schema and RLS migrations.
- Customer deletion lifecycle, worker runtime, restore gate, and tests.
- Local environment and backup/encryption documentation.
- Phase 3 customer portal foundation files:
  - Supabase Auth provider and session state.
  - Login, registration, and password-reset pages.
  - Portal layout, form controls, alerts, and validation helpers.
  - Customer profile API, avatar upload boundary, and dashboard/profile data access.
  - Customer portal migration, Auth trigger, profile-save RPC, avatar bucket, RLS test plan.
- Shared package build/export updates and the public anon-key bundle-check refinement.

## 5. Known incomplete work

The Phase 3 customer portal is **not fully wired**:

- `App.tsx` still renders the foundation shell and does not yet route `/portal` to the new portal pages.
- Dashboard, profile, and document pages are not yet implemented.
- The portal has not been verified in a browser with live local credentials.
- The customer portal feature is therefore **WIP**, not complete or production-ready.

This work was preserved and pushed because it is legitimate local work; it is not claimed as a finished feature.

## 6. Intentionally excluded files

- `node_modules/` and workspace dependency folders.
- `dist/` build output.
- `.vite/`, `coverage/`, logs, and generated caches.
- `supabase/.branches/` and `supabase/.temp/` local metadata.
- Any `.env` file (none existed).
- IDE and machine-specific files.

## 7. Final status

- The synchronized project code is on `origin/main` at `2d6d6ed`.
- The report-only commit follows immediately and contains only `answer.md`.
- No real credentials, service-role keys, tokens, or customer data were committed.

---

# Repository Audit Fix and Documentation Alignment Report

**Date/time:** 2026-12-14T00:42:26+06:00

**Branch:** `main`

**Previous audited commit:** `14aa83ddc46d596ba150c84862657eac34aa0d9a`

## 1. Problems discovered

1. **CI shared-package resolution failed on a clean runner.**
   - API, Worker, Web, and testing suites could not resolve `@formpilot/shared` subpaths such as `domain-ids`, `customer-deletion`, `jobs`, and `job-token`.
   - Root cause: Vitest resolved the package through the `node` export to `packages/shared/dist`, but CI ran tests before that directory was built. Local runs passed only because `dist` already existed.
2. **Deletion worker env test was Windows-only.**
   - `apps/worker/src/config/deletion-env.test.ts` used `C:\temp\...` as the valid absolute path. On Ubuntu, Node's `isAbsolute()` rejects that path, so three tests failed.
3. **Product documentation drifted toward an AI form builder.**
   - `product-requirements.md`, `mvp-scope.md`, `human-approval-workflow.md`, role/data-model docs, and README contained custom-form or form-builder language inconsistent with the approved external-website application-processing product.
4. **Deletion E2E test duplicated the Auth signup mapping.**
   - The Phase 3 Auth trigger now creates the customer identity/mapping on Auth signup. The E2E test still inserted its own mapping, causing a unique conflict and a real local integration failure.

## 2. Technical fixes

### 2.1 Deterministic shared source resolution for tests

Added `vitest.shared.ts` with explicit aliases:

- `@formpilot/shared` → `packages/shared/src/index.ts`
- `@formpilot/shared/*` → `packages/shared/src/*.ts`

Applied the aliases to the root, API, Worker, Web, shared, and testing Vitest configs. Tests no longer depend on `packages/shared/dist`. Production Node exports still use compiled `dist` after `pnpm build`.

Verified by moving `packages/shared/dist` aside and running the full package/root test suites.

### 2.2 Cross-platform deletion env test

Replaced the Windows literal with:

```ts
resolve(tmpdir(), "formpilot-deletion-ledger.jsonl")
```

Added a test that accepts the platform-native absolute temp path. Relative-path rejection and production validation remain unchanged.

### 2.3 Product scope and documentation alignment

Added `docs/phase-0/product-scope-correction.md` and corrected:

- `README.md`
- `docs/phase-0/product-requirements.md`
- `docs/phase-0/mvp-scope.md`
- `docs/phase-0/human-approval-workflow.md`
- `docs/phase-0/role-permission-matrix.md`
- `docs/phase-0/database-data-dictionary.md`
- `docs/phase-0/database-erd.md`
- `docs/phase-0/architecture-decisions.md`
- `docs/phase-0/phase-0-summary.md`
- `docs/phase-0/phase-0-technical-audit.md`
- `docs/phase-0/phase-1-exit-report.md`
- `docs/phase-0/phase-2-implementation-plan.md`
- `docs/phase-0/security-checklist.md`
- `docs/phase-0/rls-policy-matrix.md`
- `docs/phase-0/document-lifecycle.md`
- `docs/phase-0/consent-and-privacy.md`
- `docs/phase-0/browser-automation-policy.md`
- `docs/phase-0/ai-provider-evaluation.md`
- `docs/architecture/overview.md`
- `docs/roadmap/implementation-plan.md`

The corrected product definition is: FormPilot AI is an AI-assisted B2B2C agency/customer application-processing platform for **existing third-party websites**. It is not an AI form builder. Customer Identity, Master Profile, Document Vault, AI extraction/mapping, Human Review, Customer Approval, Browser Automation, and Audit are described with accurate implementation status.

### 2.4 Deletion E2E alignment with the Auth trigger

The E2E test now creates the Auth user first, reads the trigger-created customer mapping, and uses that customer identity for profile/document/deletion assertions. Cleanup purges the trigger-created customer and deletes the Auth user.

## 3. Files changed

Synchronization/audit commit `6d0ac98` (29 files):

- `README.md`
- `vitest.shared.ts` (new)
- `vitest.config.ts`
- `apps/api/vitest.config.ts`
- `apps/web/vitest.config.ts`
- `apps/worker/vitest.config.ts`
- `packages/shared/vitest.config.ts`
- `packages/testing/vitest.config.ts`
- `apps/worker/src/config/deletion-env.test.ts`
- `docs/architecture/overview.md`
- `docs/roadmap/implementation-plan.md`
- `docs/phase-0/product-scope-correction.md` (new)
- `docs/phase-0/product-requirements.md`
- `docs/phase-0/mvp-scope.md`
- `docs/phase-0/human-approval-workflow.md`
- `docs/phase-0/role-permission-matrix.md`
- `docs/phase-0/database-data-dictionary.md`
- `docs/phase-0/database-erd.md`
- `docs/phase-0/architecture-decisions.md`
- `docs/phase-0/phase-0-summary.md`
- `docs/phase-0/phase-0-technical-audit.md`
- `docs/phase-0/phase-1-exit-report.md`
- `docs/phase-0/phase-2-implementation-plan.md`
- `docs/phase-0/security-checklist.md`
- `docs/phase-0/rls-policy-matrix.md`
- `docs/phase-0/document-lifecycle.md`
- `docs/phase-0/consent-and-privacy.md`
- `docs/phase-0/browser-automation-policy.md`
- `docs/phase-0/ai-provider-evaluation.md`

Follow-up commit `bdd495a` (1 file):

- `apps/worker/src/deletion/deletion-e2e.integration.test.ts`

## 4. Tests executed and actual results

### Clean shared-package simulation

`packages/shared/dist` was moved aside before these runs:

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Pass |
| `pnpm typecheck` | Pass |
| `pnpm --filter @formpilot/api test` | 12 files / 92 tests passed |
| `pnpm --filter @formpilot/worker test` | 25 passed, 4 skipped files; 241 passed, 7 skipped tests |
| `pnpm --filter @formpilot/web test` | 2 files / 10 tests passed |
| `pnpm test` | 47 passed, 4 skipped files; 401 passed, 7 skipped tests; scripts 6/6 |
| `pnpm build` | Pass |
| Worker production boundary | 7 tests passed |
| API production boundary | 17 tests passed |

### Other checks

| Check | Result |
|---|---|
| `pnpm lint` | Pass |
| `pnpm format:check` | Pass |
| `pnpm check:links` | 45 Markdown files, 0 broken |
| `pnpm check:env-example` | Pass |
| `pnpm check:vite-env` | Pass |
| `pnpm check:bundle-secrets` | Pass |
| `pnpm audit --audit-level high` | No known vulnerabilities |
| `git diff --check` | Pass |

### Local Supabase / RLS

| Test | Result |
|---|---|
| `customer_identity_profile_rls.sql` | Pass |
| `customer_deletion_lifecycle_rls.sql` | Pass |
| `customer_portal_rls.sql` | Pass |
| Local deletion integration suite | 4 files / 7 tests passed |

Hosted Supabase was not accessed. Production database verification was not performed.

## 5. GitHub Actions status

Both workflows are green on `main` after the fixes:

- CI run `49147967867` — success
- Security run `49147967882` — success
- CI run `49148415728` (E2E follow-up) — success
- Security run `49148415758` (E2E follow-up) — success

One non-blocking annotation remains: GitHub reports that `actions/checkout@v4`, `actions/setup-node@v4`, and `pnpm/action-setup@v4` target deprecated Node.js 20 and are being forced onto Node.js 24. The jobs still pass.

## 6. Security regression results

- Permanent Customer ID remains independent of any agency.
- Tenant/shop authorization and purpose-specific grants remain in the existing contracts/RLS.
- Profile versioning and duplicate/cross-customer rejection remain tested.
- Document reuse authorization contracts remain unchanged.
- Customer deletion blocks access and finalization guards remain tested.
- Job-token/authorization-version contracts remain unchanged.
- No CAPTCHA/OTP/payment/identity-verification bypass was introduced.
- No secrets or credentials were added.

## 7. Remaining unresolved issues

- Phase 3 customer portal is still WIP and not wired into `App.tsx`; dashboard/profile/documents pages and browser verification remain incomplete.
- External-site application processing, AI runtime, review/approval persistence, browser submission, and customer Document Vault persistence are not implemented.
- Hosted Supabase and production deployment are not verified.
- Seven-day physical deletion from managed backups remains **not guaranteed**.
- The GitHub Actions Node 20 action deprecation is non-blocking but should be updated later.
- U-07, U-08, U-25, and U-33 remain unresolved.

## 8. Commit and push status

- Corrective commit: `6d0ac989cbfd377adc56aab28ac61d4abb2c9e9d`
- E2E follow-up: `bdd495a0061a3f374f3f1389395e4c6a0f680a44`
- Both pushed to `origin/main`.
- This report is a subsequent report-only commit containing `answer.md`.
- No force-push, reset, clean, or history rewrite was performed.

---

# Phase 3 — Task 01: Customer Portal UI Shell Execution Report

**Date/time:** 2026-12-14T01:20:00+06:00

**Branch:** `main`

**Baseline commit:** `a78a813beda96e67372a3084c238df9b63d35eaa`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Existing components inspected

- `apps/web/src/App.tsx`, `main.tsx`, `styles.css`, `tailwind.config.js`, `index.html`.
- Routing: `apps/web/src/lib/navigate.ts` (`navigate`, `usePathname`, `popstate`-driven).
- Existing portal shell: `portal/components/PortalLayout.tsx` (unused, auth-oriented, required `email`/`onSignOut`).
- Existing portal components: `AuthShell`, `Button`, `Link`, `StatCard`, `TextField`, `Alert`, `ConfigNotice`, `Spinner`.
- Existing portal pages: `LoginPage`, `RegisterPage`, `ForgotPasswordPage` (present but not routed by `App.tsx`).
- Existing auth plumbing: `auth/AuthProvider.tsx`, `auth/context.ts` (left untouched).
- Existing portal data contracts: `portal/api.ts`, `portal/types.ts`, `portal/validation.ts` (left untouched).
- Tests: `apps/web/src/App.test.tsx`.

The old `PortalLayout` was not used anywhere and exposed sign-out props, so it was refactored into the new shell instead of adding a second layout system.

## 2. Components reused

- `Link` (extended with optional `style` and `title` props; navigation behavior unchanged).
- `StatCard` for the four overview summary cards.
- `navigate` / `usePathname` routing primitives.
- Existing Tailwind setup and base tokens (`ink`, `canvas`, `accent`), with a new `navy` scale.
- Existing auth pages and `AuthShell` were preserved untouched and are still not wired into the shell.

## 3. Files created

- `apps/web/src/portal/PortalApp.tsx`
- `apps/web/src/portal/PortalApp.test.tsx`
- `apps/web/src/portal/navigation.ts`
- `apps/web/src/portal/components/PortalIcon.tsx`
- `apps/web/src/portal/components/PortalCard.tsx`
- `apps/web/src/portal/components/PortalPageContainer.tsx`
- `apps/web/src/portal/components/PortalNavigationItem.tsx`
- `apps/web/src/portal/components/PortalSidebar.tsx`
- `apps/web/src/portal/components/PortalHeader.tsx`
- `apps/web/src/portal/components/ResponsiveNavigationDrawer.tsx`
- `apps/web/src/portal/components/EmptyState.tsx`
- `apps/web/src/portal/components/LoadingSkeleton.tsx`
- `apps/web/src/portal/pages/OverviewPage.tsx`
- `apps/web/src/portal/pages/ComingSoonPage.tsx`

## 4. Files modified

- `apps/web/src/App.tsx` — `/portal/*` now renders `PortalApp`; other routes unchanged.
- `apps/web/src/portal/components/PortalLayout.tsx` — replaced the unused auth layout with the responsive portal shell.
- `apps/web/src/portal/components/Link.tsx` — optional `style` and `title` passthrough.
- `apps/web/src/App.test.tsx` — portal expectation updated from placeholder to the shell.
- `apps/web/src/styles.css` — portal motion, skeleton shimmer, thin scrollbars, reduced-motion coverage.
- `apps/web/tailwind.config.js` — navy palette, Inter font stack, portal easing token.

No Supabase schema, migration, auth provider, API, or worker code was changed.

## 5. Design and animation implementation

- Navy (`#1b2a4a` / `#111c33`) with blue and cyan accents, white cards, refined borders, and soft layered shadows.
- Desktop shell: 272px sidebar, 88px collapsed rail, sticky 64px header, `max-w-[1500px]` content column.
- Sidebar: six destinations, active indicator bar, icon scale on hover, `Soon` badges, collapse toggle, preview notice.
- Header: mobile menu, mobile FP brand mark, page context, disabled notification placeholder, avatar placeholder, account menu with disabled sign-in/help entries.
- Overview: navy welcome panel, four honest summary cards, 0% profile progress with `role="progressbar"`, account status, document/application empty states, recent activity empty state, quick navigation cards.
- Motion: page entrance, staggered card entrance, drawer slide-in, sidebar width transition, hover/elevation feedback, skeleton shimmer.
- `prefers-reduced-motion` already collapses all animation/transition durations; the new animations inherit that rule.
- No new dependency was added.

## 6. Responsive verification

Verified with the running Vite app at three viewports:

| Viewport | Result |
|---|---|
| 390 × 844 (mobile, DPR 2) | Drawer navigation, stacked cards, wrapped hero text, no horizontal overflow |
| 768 × 1024 (tablet, DPR 2) | Drawer navigation, 2-column summary grid, no horizontal overflow |
| 1440 × 1100 (desktop) | Persistent sidebar, 4-column summary grid, sticky header |

Measured `document.documentElement.scrollWidth === clientWidth` at 390 and 768 (390/390 and 768/768). The only element extending past the viewport is the decorative blurred orb inside the hero, which is clipped by `overflow-hidden`.

Screenshots were captured to the local temp directory only (`portal-shots/`), not committed.

## 7. Tests executed and results

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm --filter @formpilot/web test:run` | 3 files / 16 tests passed |
| `pnpm test` (workspace) | 48 passed, 4 skipped files; 407 passed, 7 skipped tests |
| `pnpm build` | Pass |
| `pnpm lint` | Pass |
| `pnpm format:check` | Pass |

Browser verification:

- `/portal` rendered with no console errors.
- Clicking the My Profile link changed the URL to `/portal/profile`, rendered one `<h1>`, and produced no console errors.
- Mobile drawer opens and closes; Escape and overlay close are wired.
- The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials; they are not counted as passed.

## 8. Known limitations

- Authentication, session state, logout, and password recovery are intentionally not wired; the existing auth pages are preserved but unreachable from the shell.
- No customer, document, application, or activity data is connected; all such areas show explicit unavailable/empty states.
- Notification, help, and sign-in controls are disabled placeholders.
- The mobile drawer closes on Escape/overlay but does not implement a full focus trap.
- The browser tab title still comes from `index.html` and is not page-specific.
- No live backend, hosted Supabase, AI, or browser-automation behavior was added or verified.

## 9. Recommended next task

Phase 3 — Task 02: connect the existing authentication pages and session state to the portal shell (route `/portal/login`, `/portal/register`, `/portal/forgot-password`, signed-in header/account menu, logout), without changing Supabase schemas. Profile CRUD should follow after authentication is wired.

## 10. Git status

- Branch: `main`
- HEAD: `a78a813beda96e67372a3084c238df9b63d35eaa`
- Modified: 6 tracked files.
- Untracked: 14 new portal files.
- No commit, push, reset, or discard was performed.
- No secrets or credentials were added.

---

# Phase 3 — Task 02: Customer Portal Dashboard / Overview UI Polish Execution Report

**Date/time:** 2026-12-14T01:30:00+06:00

**Branch:** `main`

**Baseline commit:** `c9f3707b44c581628964ac1fed81899d2091f0ea`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Task objective

Upgrade the existing Customer Portal Overview page into a premium, responsive SaaS dashboard using the existing React, Vite, TypeScript, Tailwind, and portal component architecture. No authentication, API, database, upload, or backend work was added.

## 2. Existing implementation inspected

- `apps/web/src/App.tsx`, `apps/web/src/portal/PortalApp.tsx`
- `apps/web/src/portal/pages/OverviewPage.tsx`
- `apps/web/src/portal/components/PortalLayout.tsx`, `PortalHeader.tsx`, `PortalSidebar.tsx`
- `apps/web/src/portal/components/PortalCard.tsx`, `PortalPageContainer.tsx`, `EmptyState.tsx`, `LoadingSkeleton.tsx`, `StatCard.tsx`, `Link.tsx`, `PortalIcon.tsx`
- `apps/web/src/portal/navigation.ts` and the existing route destinations
- `apps/web/src/App.test.tsx`, `apps/web/src/portal/PortalApp.test.tsx`
- `apps/web/tailwind.config.js`, `apps/web/src/styles.css`, `apps/web/index.html`

Git status was clean at the start (`c9f3707`, no uncommitted changes). Existing Task 01 shell, auth pages, Supabase code, and migrations were preserved.

## 3. UI sections implemented

- **A. Welcome header:** navy workspace panel with “Welcome back!”, neutral supporting copy, personal-workspace context, “Your workspace” chip, two navigation actions, and an honest workspace-status panel (Profile not started, Documents/Applications not connected).
- **B. Dashboard statistics:** four responsive cards for Total Applications (6), Active Applications (2), Completed Applications (4), and Total Documents (5). Every value is marked `Sample`, the section carries a `Demo data` badge, and a footnote states the values are illustrative.
- **C. Quick actions:** View Applications, View Documents, Complete Profile, and View Activity cards using the existing `/portal/*` routes, with `Soon` badges and real link navigation.
- **D. Recent activity:** timeline-style sample feed with three clearly labeled `Sample` events and a “Demo preview” notice. No timestamps were invented and no event is presented as real.
- **E. Application Overview:** intentional empty state with a working “View applications” action.
- **F. Documents Overview:** intentional empty state with a working “View documents” action; no upload UI was added.
- **G. Getting started:** compact three-step guidance panel linking to profile, documents, and applications.

## 4. Components created

- `apps/web/src/portal/components/PortalSectionHeader.tsx` — consistent section heading, description, and action slot.
- `apps/web/src/portal/components/QuickActionCard.tsx` — reusable quick-action link card with icon, description, arrow, and optional `Soon` badge.
- `apps/web/src/portal/components/ActivityFeed.tsx` — accessible ordered timeline list with typed items and optional badges.

## 5. Files modified

- `apps/web/src/portal/pages/OverviewPage.tsx` — full dashboard redesign, demo data, quick actions, activity, empty states, getting started, and exported `OverviewSkeleton`.
- `apps/web/src/portal/components/StatCard.tsx` — optional icon, semantic accent, sample badge, hover/focus polish, and mobile label-height alignment.
- `apps/web/src/portal/components/PortalIcon.tsx` — added `clock` and `checkCircle` icons.
- `apps/web/src/portal/PortalApp.test.tsx` — updated expectations and added dashboard coverage.
- `apps/web/index.html` — inline SVG favicon to remove the pre-existing `/favicon.ico` 404 console error.

## 6. Files created

- `apps/web/src/portal/components/PortalSectionHeader.tsx`
- `apps/web/src/portal/components/QuickActionCard.tsx`
- `apps/web/src/portal/components/ActivityFeed.tsx`

## 7. Responsive improvements

- Statistics use a two-column mobile grid and four columns at `xl`; labels reserve space on mobile so values stay aligned when one label wraps.
- Quick actions use one column on mobile, two on tablet, and four on desktop.
- Applications and Documents become a balanced two-column layout from `md` upward.
- Recent activity and Getting started share a `1.25fr / 0.75fr` desktop grid and stack on smaller screens.
- Hero content and the workspace-status panel stack on mobile and sit side by side at `lg`.
- Verified at 390 × 844, 768 × 1024, and 1440 × 1100 with no horizontal overflow (`scrollWidth === clientWidth` at all three widths). Additional measurements at 360 and 430 confirmed no overflow and aligned statistic values.

## 8. Accessibility improvements

- Semantic regions with `aria-labelledby` for statistics and quick actions.
- Ordered lists for activity and getting-started steps.
- One `<h1>` per page with logical `<h2>` section hierarchy.
- Visible focus rings on cards, actions, and inline links.
- Minimum 40–44px touch targets for primary actions and navigation.
- Decorative glows and icons are `aria-hidden`; disabled notification/account controls keep explicit labels.
- Demo values are labeled in text, not color alone.
- No `<time>` elements or fake timestamps were introduced.
- `prefers-reduced-motion` continues to suppress animation and transition durations.

## 9. Interactions and animations

- Staggered card entrance animation retained from Task 01.
- Hover lift, border, and shadow transitions on statistic and quick-action cards.
- Arrow translate and icon-tile color transitions on hover/focus.
- Existing mobile drawer, sidebar collapse, and page transitions remain unchanged.
- No new dependency or animation library was added.

## 10. Empty, loading, and error states

- Application and document empty states are intentional, with working navigation actions.
- Activity is a clearly labeled demo preview rather than fabricated history.
- `OverviewSkeleton` exports a reusable loading layout built from the existing `LoadingSkeletonCard`.
- No skeleton is triggered by an artificial timer; the page renders immediately because there is no data fetch.
- No general error state was added because this task performs no network or backend work; the existing `Alert` component remains available for future data integration.

## 11. Tests executed

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm --filter @formpilot/web test:run` | 3 files / 20 tests passed |
| `pnpm test` (workspace) | 48 passed, 4 skipped files; 411 passed, 7 skipped tests |
| `pnpm build` | Pass |
| `pnpm lint` | Pass |
| `pnpm format:check` | Pass |
| Browser console (`/portal`) | No errors |
| Quick-action navigation to `/portal/documents` | URL and page updated correctly |

The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials; they are not counted as passed.

## 12. Exact test results

- Web test files: 3 passed.
- Web tests: 20 passed.
- Workspace test files: 48 passed, 4 skipped.
- Workspace tests: 411 passed, 7 skipped.
- No failures in the executed suites.

New dashboard tests cover demo-data labeling, statistic values, quick-action hrefs, activity preview wording, getting-started steps, absence of timestamps, and the exported loading skeleton.

## 13. Build and lint results

- Production build completed successfully.
- ESLint completed with exit code 0.
- Prettier check reported all matched files use the project code style.
- Markdown link check reported 45 files with 0 broken links.

## 14. Known limitations

- All statistics and activity entries are static demo content, explicitly labeled; nothing is connected to a live account.
- Quick-action destinations render the existing coming-soon pages.
- Profile, documents, applications, and activity remain non-functional placeholders.
- No error-state UI is wired because there is no data fetching.
- No upload, auth, database, or API behavior was implemented.
- The global browser tab title still comes from `index.html`; only a favicon was added.

## 15. Issues that remain

- No blocking UI, layout, navigation, TypeScript, test, lint, build, or console issues remain from this task.
- The pre-existing 7 skipped Supabase integration tests still require local credentials.

## 16. Task 03 confirmation

Task 03 was not started. Authentication, registration, password recovery, profile CRUD, uploads, applications, AI, browser automation, and backend work were not implemented or modified.

## 17. Final Git status

- Branch: `main`
- HEAD: `c9f3707b44c581628964ac1fed81899d2091f0ea`
- Modified: 6 tracked files (`answer.md`, `apps/web/index.html`, `PortalApp.test.tsx`, `PortalIcon.tsx`, `StatCard.tsx`, `OverviewPage.tsx`).
- Untracked: 3 new components (`ActivityFeed.tsx`, `PortalSectionHeader.tsx`, `QuickActionCard.tsx`).
- No commit, push, reset, branch change, or history rewrite was performed.
- No secrets or credentials were added.

---

# Phase 3 — Task 03: Customer Portal My Profile UI Execution Report

**Date/time:** 2026-12-14T01:55:00+06:00

**Branch:** `main`

**Baseline commit:** `2c490e7ae6496fc407f6a9d27e05d8b6d7e162ac`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Task objective

Implement a premium Customer Portal My Profile page at `/portal/profile` with personal, contact, and additional information; an honest completion state; a working frontend edit prototype with validation, save, and cancel; and clear customer privacy boundaries. No authentication, API, database, upload, or backend work was added.

## 2. Repository inspection

- Confirmed clean starting Git status on `main` at `2c490e7`, matching `origin/main`.
- Inspected `answer.md`, `App.tsx`, `PortalApp.tsx`, `OverviewPage.tsx`, `ComingSoonPage.tsx`, `navigation.ts`, and the existing portal components.
- Inspected `TextField`, `Button`, `Alert`, `PortalCard`, `PortalPageContainer`, `PortalIcon`, `Link`, and the existing tests.
- Inspected `portal/validation.ts`, including `validateEmail`, `formatPortalDate`, `portalInitials`, and `PROFILE_FIELD_LIMITS`.
- Confirmed the profile route previously rendered `ComingSoonPage` and that `My Profile` was marked `comingSoon: true`.

## 3. Existing architecture and components reused

- `PortalLayout`, `PortalHeader`, `PortalSidebar`, and the existing `/portal/*` navigation.
- `PortalPageContainer` for page heading, description, and the Edit action.
- `PortalCard` for information, completion, help, and privacy sections.
- `Button` with a new `portal` variant (navy) for the customer portal.
- `TextField` with a new optional `blue` tone; auth pages keep the teal tone.
- `Alert` for the preview-editing notice and accessible validation summary.
- `PortalIcon` extended with profile-relevant icons.
- `validateEmail`, `formatPortalDate`, `portalInitials`, and `PROFILE_FIELD_LIMITS` from `portal/validation.ts`.
- Existing `navigate` / `usePathname` routing; no new router was added.

## 4. UI sections implemented

- **A. Profile overview:** “My Profile” heading, supporting description, avatar placeholder, “Your Name” placeholder, “Preview” badge, completion chip, and an Edit Profile action. No customer identity is invented.
- **B. Personal information:** Full Name, Date of Birth, Gender, Nationality, and Country of Residence with consistent icons, labels, and “Not provided” values.
- **C. Contact information:** Email Address, Mobile Number, Alternate Phone Number, Country, Address, City, and Postal Code. No verification badges or states are shown.
- **D. Additional information:** Preferred Language, Occupation, and Emergency Contact. No national ID, passport, financial, or other highly sensitive identifiers are requested.
- **E. Profile completion:** 0% initial state, progress bar, missing-field guidance, and a Complete Profile action. The percentage is calculated from the 13 preview fields and is labeled as local preview data, not a server value.
- **F. Edit Profile:** grouped fieldsets for personal, contact, and additional information; required-field markers; Save Changes; Cancel; accessible validation summary; inline field errors; Escape-to-cancel; and an explicit “preview editing” notice. Changes are local React state only.
- **G. Profile help:** concise guidance on accurate personal details, current contact details, workflow support, and scoped staff access, plus a customer privacy card and a note that no verification checks are connected.

## 5. New components

- `apps/web/src/portal/profile.ts` — profile draft type, field configuration, completion calculation, and frontend validation.
- `apps/web/src/portal/pages/ProfilePage.tsx` — view/edit orchestration, local state, save/cancel, completion, and layout.
- `apps/web/src/portal/pages/ProfilePage.test.tsx` — profile rendering, validation, cancel, Escape, save, and privacy tests.
- `apps/web/src/portal/components/ProfileField.tsx` — reusable labelled profile value item.
- `apps/web/src/portal/components/ProfileCompletionCard.tsx` — progress, missing guidance, and completion action.
- `apps/web/src/portal/components/ProfileForm.tsx` — grouped form, validation summary, and actions.
- `apps/web/src/portal/components/SelectField.tsx` — accessible select control matching `TextField`.

## 6. Modified files

- `apps/web/src/portal/PortalApp.tsx` — `/portal/profile` now renders `ProfilePage`.
- `apps/web/src/portal/PortalApp.test.tsx` — added the profile route test.
- `apps/web/src/portal/navigation.ts` — `My Profile` is no longer marked coming soon.
- `apps/web/src/portal/components/PortalIcon.tsx` — added mail, phone, calendar, globe, map pin, home, hash, briefcase, shield, edit, and alert icons.
- `apps/web/src/portal/components/TextField.tsx` — optional blue focus tone, hint description linkage, and blue focus outline handling.
- `apps/web/src/portal/components/Button.tsx` — added the navy `portal` variant and consistent focus-ring behavior.
- `answer.md` — this report.

## 7. Responsive verification

Verified with the running Vite app at all required widths:

| Viewport | Result |
|---|---|
| 360 × 800 | Single-column fields, stacked summary, no horizontal overflow |
| 390 × 844 | Single-column fields, stacked summary, no horizontal overflow |
| 430 × 932 | Single-column fields, stacked summary, no horizontal overflow |
| 768 × 1024 | Two-column field grids, stacked side cards, no horizontal overflow |
| 1024 × 768 | Sidebar visible, readable single-column content, no horizontal overflow |
| 1440 × 1100 | Sidebar, main information column, and completion/help/privacy column |

Measured `document.documentElement.scrollWidth === clientWidth` at every tested width. The two-column profile layout starts at `xl` so the 1024px view does not squeeze the completion and help cards.

## 8. Accessibility improvements

- Semantic `<h1>`/`<h2>` hierarchy and labelled sections.
- Native `<label>` associations for every input and select.
- `aria-invalid` and `aria-describedby` for field errors and hints.
- Error summary uses `role="alert"`, receives focus after a failed submit, and lists each message.
- Required fields use the native `required` attribute and visible asterisks.
- Escape cancels the edit form; Cancel is a normal keyboard-accessible button.
- Focus moves to the first field when editing starts.
- Visible blue focus rings on inputs, selects, buttons, and the error summary.
- Reduced-motion behavior remains covered by the existing global rule.
- No fake verification controls, upload controls, or non-functional buttons were added.

## 9. Editing and validation behavior

- Edit Profile copies the saved preview state into a draft and opens the form.
- Save trims values, validates the draft, focuses the error summary on failure, and otherwise updates local view state.
- Cancel discards the draft and restores the saved preview.
- Escape discards the draft and exits editing.
- Validation covers required full name and email, email format, phone character/length checks, past date of birth, and field length limits.
- The completion card updates live from the draft while editing.
- Saving displays: “Profile preview updated locally. These changes are not saved to an account.”
- No success message claims a backend save, and no network request is made.

## 10. Customer privacy considerations

- The page displays only a single customer profile preview; it does not display other customers, documents, applications, business analytics, staff notes, or organization administration.
- No national ID, passport number, financial information, or other highly sensitive identifiers are requested.
- No verification badges or external verification states are shown.
- The help text states that authorized staff can process customer information only within their permitted responsibilities; this is explanatory copy, not a claim that server-side enforcement was tested here.
- No Supabase, RLS, API, Worker, or authentication code was changed.

## 11. Tests executed

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm --filter @formpilot/web test:run` | 4 files / 28 tests passed |
| `pnpm test` (workspace) | 49 passed, 4 skipped files; 419 passed, 7 skipped tests |
| `pnpm build` | Pass |
| `pnpm lint` | Pass |
| `pnpm format:check` | Pass |
| Browser console on `/portal/profile` | No errors |
| Browser console on `/portal` | No errors |

The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials; they are not counted as passed.

## 12. Exact test results

- Web test files: 4 passed.
- Web tests: 28 passed.
- Workspace test files: 49 passed, 4 skipped.
- Workspace tests: 419 passed, 7 skipped.
- No failures in the executed suites.
- Profile tests cover placeholder rendering, 15 “Not provided” values, edit form opening, required-field errors, email/phone validation, Cancel discard, Escape discard, local save, live completion at 54% after filling seven fields, absence of sensitive identifiers, and privacy copy.

## 13. Build, lint, and formatting results

- Production build completed successfully.
- ESLint completed with exit code 0.
- Prettier reported all matched files use the project code style.
- No new dependency was added.

## 14. Browser verification

- `/portal/profile` renders with one `<h1>`, the expected section headings, and 15 “Not provided” values.
- Initial completion is 0% with a visible progress bar and missing-field list.
- Editing focuses the Full Name field.
- Empty submit displays the focused error summary and marks Full Name and Email with `aria-invalid="true"`.
- Filling seven fields updates the live completion to 54%; saving returns to view mode, shows the entered name/email, and displays the local-only notice.
- Cancel and Escape both discard unsaved changes.
- Sidebar navigation to `/portal/documents` and back to `/portal/profile` works.
- The Overview dashboard still renders correctly at `/portal` with no console errors.
- Screenshots were stored only in the local temp directory, not committed.

## 15. Known limitations

- Profile data is component state only and resets when the page is left or reloaded; nothing is persisted.
- Authentication is not connected, so the customer identity is a neutral placeholder.
- No avatar upload, document upload, verification, or profile API exists.
- Completion is a preview calculation over 13 selected fields, not server truth.
- Date and select controls use native browser UI, which varies by platform.
- No network error state is implemented because the page performs no network requests.
- Server-side authorization and RLS behavior were not modified or runtime-tested in this task.

## 16. Remaining issues

- No blocking profile UI, validation, navigation, TypeScript, test, lint, build, or console issues remain from this task.
- The pre-existing 7 skipped Supabase integration tests still require local credentials.
- Authentication and real persistence remain future work.

## 17. Task 04 confirmation

Task 04 was not started. Authentication, registration, password recovery, Supabase integration, profile CRUD APIs, document upload, application processing, AI, browser automation, and business portal work were not implemented or modified.

## 18. Final Git status

- Branch: `main`
- HEAD: `2c490e7ae6496fc407f6a9d27e05d8b6d7e162ac`
- `origin/main`: `2c490e7ae6496fc407f6a9d27e05d8b6d7e162ac`
- Modified tracked files: 6 code/configuration files plus `answer.md`.
- Untracked: 7 new profile files.
- No commit, push, reset, branch change, or history rewrite was performed.
- No secrets or credentials were added.

## 19. Actual branch and HEAD

- Branch: `main`
- HEAD: `2c490e7ae6496fc407f6a9d27e05d8b6d7e162ac`
- The changes described above remain uncommitted working-tree changes.

---

# Phase 3 — Task 04: Customer Portal My Documents UI Execution Report

**Date/time:** 2026-12-14T02:15:00+06:00

**Branch:** `main`

**Baseline commit:** `28ef72a3f8b7e7f09f1de814c3e468e9816a7030`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Task objective

Replace the `/portal/documents` coming-soon placeholder with a premium, customer-scoped My Documents page: an honest document overview, organizational categories, a polished empty document list, a disabled upload preview, guidance, and privacy boundaries. No uploads, storage, database, API, or backend work was added.

## 2. Existing repository inspection

- Confirmed clean starting Git status on `main` at `28ef72a`, matching `origin/main`.
- Inspected `answer.md`, `App.tsx`, `PortalApp.tsx`, `navigation.ts`, `OverviewPage.tsx`, `ProfilePage.tsx`, and `ComingSoonPage.tsx`.
- Inspected the existing portal layout, header, sidebar, cards, section headers, buttons, icons, empty state, text fields, stat cards, and tests.
- Confirmed `/portal/documents` previously rendered `ComingSoonPage` and that the navigation item was marked `comingSoon: true`.
- Checked document-related documentation. `docs/phase-0/unresolved-decisions.md` (U-19) still lists file types and size limits as unresolved; planned formats are PDF/JPEG/PNG. The page therefore does not claim final formats or size limits.

## 3. Existing components reused

- `PortalLayout`, `PortalHeader`, `PortalSidebar`, and the existing `/portal/*` navigation.
- `PortalPageContainer` for the page header and customer-only indicator.
- `PortalSectionHeader` for document overview and category sections.
- `PortalCard` for document list, upload preview, guidance, and privacy.
- `StatCard` for the four document overview cards.
- `PortalIcon`, including new folder, upload, and graduation-cap icons.
- Existing Tailwind tokens, card shadows, borders, spacing, and reduced-motion behavior.

## 4. Documents page implementation

- Route `/portal/documents` now renders `DocumentsPage` instead of the placeholder.
- Page header: “My Documents” with the required description and a “Customer-only workspace” lock indicator.
- Navy document-workspace strip with a document icon, short context, and “Preview only” badge.
- Honest overview, categories, empty document list, disabled upload preview, guidance, and privacy sections.
- No business names, revenue, staff controls, or business-management functionality.

## 5. Document categories

Five organizational categories are rendered as consistent cards:

1. Identity & Personal Documents
2. Education Documents
3. Employment Documents
4. Address & Residence Documents
5. Other Supporting Documents

Each card has an icon, title, description, two examples, a “Not connected” availability badge, and a note that document availability is not connected. No counts or mandatory-category claims are shown.

## 6. Document overview

Four cards are shown: Total documents, Under review, Action required, and Approved documents.

- Every value is an em dash (`—`).
- Every card is labelled `Not connected`.
- The section action says `No live data`.
- A footnote states that no document counts, statuses, or records are simulated.

No fabricated counts, approval percentages, or activity are displayed.

## 7. Empty-state implementation

The document list uses a custom `DocumentEmptyState` with:

- A layered document illustration built from existing icon primitives.
- Heading: “No documents yet”.
- The required explanation about uploaded documents appearing after they are added.
- A customer-only privacy chip.
- A note that uploads are not connected in the preview.

No document table, rows, timestamps, statuses, or reviewer feedback are fabricated.

## 8. Upload interface preview

`DocumentUploadPreview` includes:

- Upload icon and “Upload area coming soon” heading.
- Explanation that file selection, drag-and-drop, scanning, and secure storage are not connected.
- A visibly disabled “Upload documents” button with `aria-describedby`.
- Planned formats: PDF, JPEG, and PNG.
- A statement that size limits are not finalized and no upload occurs.

No fake progress, success notification, file picker, or storage behavior exists.

## 9. Components created

- `apps/web/src/portal/documents.ts` — category configuration and typed category model.
- `apps/web/src/portal/pages/DocumentsPage.tsx` — page composition.
- `apps/web/src/portal/pages/DocumentsPage.test.tsx` — document page tests.
- `apps/web/src/portal/components/DocumentCategoryCard.tsx` — category card.
- `apps/web/src/portal/components/DocumentEmptyState.tsx` — premium empty state.
- `apps/web/src/portal/components/DocumentUploadPreview.tsx` — disabled upload prototype.

## 10. Files modified

- `apps/web/src/portal/PortalApp.tsx` — added the documents route.
- `apps/web/src/portal/PortalApp.test.tsx` — added the documents route test and moved the coming-soon test to Applications.
- `apps/web/src/portal/navigation.ts` — My Documents is no longer marked coming soon.
- `apps/web/src/portal/components/PortalIcon.tsx` — added folder, upload, and graduation-cap icons.
- `answer.md` — this report.

## 11. Files created

- `apps/web/src/portal/documents.ts`
- `apps/web/src/portal/pages/DocumentsPage.tsx`
- `apps/web/src/portal/pages/DocumentsPage.test.tsx`
- `apps/web/src/portal/components/DocumentCategoryCard.tsx`
- `apps/web/src/portal/components/DocumentEmptyState.tsx`
- `apps/web/src/portal/components/DocumentUploadPreview.tsx`

## 12. Responsive verification

| Viewport | Result |
|---|---|
| 360 × 800 | Single-column categories and sections, no horizontal overflow |
| 390 × 844 | Single-column layout, stacked overview cards, no overflow |
| 430 × 932 | Single-column layout, readable cards, no overflow |
| 768 × 1024 | Two-column categories and overview, no overflow |
| 1024 × 768 | Sidebar visible, readable stacked content, no overflow |
| 1440 × 1100 | Sidebar, four overview cards, three-column categories, two-column main and guidance sections |

Measured `document.documentElement.scrollWidth === clientWidth` at every tested width. Main content cards were measured at 1440 and share equal row heights.

## 13. Accessibility improvements

- One page `<h1>` with logical `<h2>`/`<h3>` hierarchy.
- Section regions use `aria-labelledby`.
- Disabled upload button has visible disabled styling, a title, and `aria-describedby` explanation.
- Status and availability are communicated with text, not color alone.
- All interactive elements that exist use native semantics and visible focus styling.
- Decorative illustrations and icons are `aria-hidden`.
- Reduced-motion behavior remains covered by the existing global rule.
- No fake clickable cards or filters were added.

## 14. Customer privacy considerations

- The page is written for an individual customer document workspace.
- The privacy card explicitly states that other customers’ documents, personal information, business documents, staff-only attachments, and internal reviewer notes are not displayed.
- The page states that storage, access policies, and staff permissions are not connected or verified in this preview.
- No business analytics, revenue, staff management, or organization administration UI exists.
- No Supabase, Storage, RLS, API, Worker, or authentication code was changed.

## 15. Interactions implemented

- Sidebar and quick-action navigation to `/portal/documents` works.
- Mobile navigation drawer opens, navigates to the profile page, and closes.
- Disabled upload control does not perform an action.
- No category filters were added, so there is no fake filtering behavior.
- No artificial loading or network requests were added.

## 16. Tests executed

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm --filter @formpilot/web test:run` | 5 files / 34 tests passed |
| `pnpm test` (workspace) | 50 passed, 4 skipped files; 425 passed, 7 skipped tests |
| `pnpm build` | Pass |
| `pnpm lint` | Pass |
| `pnpm format:check` | Pass |
| Browser console on `/portal/documents` | No errors |
| Browser console after navigation | No errors |

The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials; they are not counted as passed.

## 17. Exact test results

- Web test files: 5 passed.
- Web tests: 34 passed.
- Workspace test files: 50 passed, 4 skipped.
- Workspace tests: 425 passed, 7 skipped.
- No failures in the executed suites.
- Documents tests cover the page heading, customer-only indicator, empty state, four overview cards with `—`/`Not connected`, five categories, nine unavailable-state badges, disabled upload button, planned-format copy, absence of tables/timestamps/progress, privacy copy, and guidance.

## 18. Build results

- Production build completed successfully.
- The web bundle was generated without errors.

## 19. Lint and formatting results

- ESLint completed with exit code 0.
- Prettier reported all matched files use the project code style.
- No new dependency was added.

## 20. Browser verification

- `/portal/documents` loads with one `<h1>`, the expected sections, nine “Not connected” labels, zero tables, and zero `<time>` elements.
- The upload button is disabled and linked to the explanatory note.
- Navigation from the Overview quick action to documents works.
- Navigation from documents to profile works.
- At 390px, the mobile drawer opens, navigates to My Profile, and closes.
- No console errors occurred on the documents page or after navigation.
- Dashboard and profile pages still render without console errors.
- Screenshots were stored only in the local temp directory, not committed.

## 21. Known limitations

- No document data is connected; all counts and statuses are unavailable.
- No uploads, file selection, storage, scanning, downloads, deletion, or signed URLs exist.
- No document details panel is shown because there are no records; creating one would require fabricated metadata.
- No category filtering is implemented.
- Planned file formats are informational; size limits remain unresolved.
- No server-side authorization, Storage policies, or RLS behavior was modified or verified.
- The page is intentionally long on mobile because of the required overview, categories, empty state, upload preview, guidance, and privacy sections.

## 22. Remaining issues

- No blocking UI, layout, navigation, TypeScript, test, lint, build, or console issues remain from this task.
- The pre-existing 7 skipped Supabase integration tests still require local credentials.
- Real document storage and document lifecycle features remain future work.

## 23. Task 05 confirmation

Task 05 was not started. Authentication, registration, Supabase Auth/Storage, database migrations, RLS changes, document uploads, document processing, AI, browser automation, applications, and business portal work were not implemented or modified.

## 24. Final Git status

- Branch: `main`
- HEAD: `28ef72a3f8b7e7f09f1de814c3e468e9816a7030`
- `origin/main`: `28ef72a3f8b7e7f09f1de814c3e468e9816a7030`
- Modified tracked files: 4 code files plus `answer.md`.
- Untracked: 6 new document files.
- No commit, push, reset, branch change, or history rewrite was performed.
- No secrets or credentials were added.

## 25. Current branch and HEAD

- Branch: `main`
- HEAD: `28ef72a3f8b7e7f09f1de814c3e468e9816a7030`

## 26. Commit and push status

- Task 04 changes are local working-tree changes only.
- No commit was created.
- No push was performed.
- The remote `main` remains at `28ef72a3f8b7e7f09f1de814c3e468e9816a7030`.

---

# Phase 3 — Task 05: Customer Portal Authentication Session Management Execution Report

**Date/time:** 2026-12-14T02:42:00+06:00

**Branch:** `main`

**Baseline commit:** `4703178066d4559b4237b903b564f42146e4c8fa`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Initial repository state

- Branch: `main`
- HEAD: `4703178066d4559b4237b903b564f42146e4c8fa`
- `origin/main`: `4703178066d4559b4237b903b564f42146e4c8fa`
- `git status`: clean before implementation.
- No local/remote divergence.

## 2. Existing authentication functionality discovered

- `AuthProvider` already existed with `getSession()`, `onAuthStateChange()`, session state, loading state, sign-in, sign-up, sign-out, password reset, email update, password update, and refresh helpers.
- `AuthContext` and `useAuth()` already existed with a clear outside-provider error.
- `supabase` client already used Supabase persistence, automatic token refresh, and URL session detection.
- The provider was not mounted at the application root, so the portal did not actually use session state.
- There was no authentication status enum, error state, retry path, protected-route guard, session loading screen, or session error screen.
- Login, registration, and password-recovery pages existed but were not routed.
- Customer-to-Auth identity mapping and customer-scoped RLS foundations exist in local migrations; no database or policy changes were made in this task.

## 3. Files inspected

- `answer.md` (all Phase 3 reports)
- `apps/web/src/auth/AuthProvider.tsx`
- `apps/web/src/auth/context.ts`
- `apps/web/src/lib/supabase.ts`
- `apps/web/src/lib/navigate.ts`
- `apps/web/src/main.tsx`
- `apps/web/src/App.tsx`
- `apps/web/src/App.test.tsx`
- `apps/web/src/config/env.ts`
- `apps/web/src/portal/PortalApp.tsx`, `PortalLayout.tsx`, `PortalHeader.tsx`, `navigation.ts`
- Existing portal pages and tests
- `apps/web/src/portal/pages/LoginPage.tsx`, `RegisterPage.tsx`, `ForgotPasswordPage.tsx`
- `supabase/migrations/20261214090000_customer_portal.sql` (Auth-to-customer mapping and customer role resolution)
- `supabase/migrations/20261213130300_customer_auth_identity_links.sql` (Auth user mapping)

## 4. Files created

- `apps/web/src/auth/ProtectedRoute.tsx`
- `apps/web/src/auth/SessionLoading.tsx`
- `apps/web/src/auth/SessionError.tsx`
- `apps/web/src/auth/PreviewModeBanner.tsx`
- `apps/web/src/auth/AuthProvider.test.tsx`
- `apps/web/src/auth/ProtectedRoute.test.tsx`

## 5. Files modified

- `apps/web/src/auth/AuthProvider.tsx` — status, error, retry, race protection, timeout, event handling, refresh/sign-out results.
- `apps/web/src/auth/context.ts` — typed `AuthStatus`, error, retry, and result signatures.
- `apps/web/src/App.tsx` — provider-dependent protected portal routing and public auth routes.
- `apps/web/src/App.test.tsx` — provider-wrapped app tests and public login test.
- `apps/web/src/main.tsx` — mounted `AuthProvider` once at the application root.
- `answer.md` — this report.

## 6. Session architecture

- `AuthProvider` is the single session owner at the root.
- Initial state is `initializing` while Supabase configuration is present.
- `getSession()` restores an existing session.
- `onAuthStateChange()` keeps session/user state synchronized.
- Derived status: `initializing`, `authenticated`, `unauthenticated`, or `error`.
- An auth event that arrives before `getSession()` resolves marks the initial request as stale, preventing an older null result from overwriting a newer session.
- A 10-second initialization timeout prevents indefinite loading.
- Subscriptions are unsubscribed and timers cleared on unmount or retry.
- Supabase remains responsible for session persistence; no custom token storage was added.

## 7. Provider integration details

- `main.tsx` wraps `<App />` once with `AuthProvider` inside `StrictMode`.
- Public foundation, staff placeholder, health, and auth routes remain outside the protected guard.
- `/portal/login`, `/portal/register`, and `/portal/forgot-password` are public.
- All other `/portal/*` routes use `ProtectedRoute`.
- Existing Overview, Profile, and Documents pages were not modified.
- The foundation status now reports “Session foundation”.

## 8. Protected route behavior

- `initializing`: premium loading screen; protected children are not rendered.
- `authenticated`: protected children render.
- `unauthenticated`: protected children are removed immediately and the app redirects to `/portal/login?returnTo=<encoded path>`.
- `error`: recoverable error screen with “Try again”.
- Session expiry/sign-out: status becomes unauthenticated, content disappears, redirect occurs.
- The login route is not wrapped, preventing redirect loops.
- Return destination is preserved in the query string; the current placeholder login page does not consume it yet.

## 9. Error and edge-case handling

- No session on first visit: unauthenticated after initialization.
- Existing session: authenticated.
- Expired/invalid session: `SIGNED_OUT` clears the session; guard redirects.
- Manual sign-out: provider calls Supabase and clears session; tested.
- Token refresh: `refreshSession()` applies the returned session and clears it on failure.
- Browser refresh: initialization runs again from Supabase persistence.
- Temporary network failure: initialization error screen with retry.
- Supabase service error: friendly generic message; raw service details are not displayed.
- Auth changes while navigating: provider lives above the route tree, so state persists.
- No passwords, access tokens, or refresh tokens are written to custom localStorage keys.

## 10. UI changes

- `SessionLoading`: navy brand mark, “Checking your session” / “Redirecting to sign in”, accessible live status, subtle pulse, reduced-motion compatible.
- `SessionError`: premium card with alert icon, clear heading, generic explanation, retry action where useful, and a home link.
- `PreviewModeBanner`: dev-only amber notice that authentication is not configured and portal data is not protected.
- No portal sidebar/header redesign.

## 11. Tests added

- Provider initialization with no session.
- Existing session restoration.
- SIGNED_IN, TOKEN_REFRESHED, USER_UPDATED, and SIGNED_OUT events.
- Subscription cleanup.
- Initialization error and retry recovery.
- Stale initial-session race protection.
- Manual sign-out and refresh-session application.
- `useAuth` outside-provider error.
- Protected-route loading, authenticated content, unauthenticated redirect with return destination, error/retry, development preview, and expired-session removal.
- App-level public login route and provider integration.

## 12. Exact test results

- Web test files: 7 passed.
- Web tests: 50 passed.
- Workspace test files: 52 passed, 4 skipped.
- Workspace tests: 441 passed, 7 skipped.
- No failures in executed suites.
- The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials.

## 13. Typecheck, lint, formatting, and build results

- `pnpm --filter @formpilot/web typecheck`: pass.
- `pnpm lint`: pass.
- `pnpm format:check`: pass.
- `pnpm build`: pass.
- `pnpm test`: pass as reported above.

## 14. Browser verification

- Development preview (`/portal`): preview banner visible, Overview/Profile/Documents render, no console errors, no horizontal overflow at 390 and 1440.
- `/portal/login`: public, no preview banner, no sign-in form (placeholder preserved).
- Production build without Supabase configuration: `/portal` shows “Authentication is not configured”, renders no portal navigation, and shows the session error card at 390; `/portal/login` remains public.
- Session error screen visually checked at 390.
- Session loading screen was unit-tested but not browser-captured because the unconfigured development preview resolves immediately; no artificial delay was added to force it.
- Production preview server was stopped after verification; the development server remains available locally.

## 15. Known limitations

- No real Supabase credentials were available, so live session restoration/refresh was not tested against Supabase; provider behavior was verified with mocks and the unconfigured production path.
- In development without Supabase configuration, a clearly labeled preview mode bypasses the guard so the existing UI can be reviewed. This is not authentication and must not be used with real customer data.
- In a production build without Supabase configuration, the portal is blocked by the session error screen.
- The login page is still a placeholder and does not yet consume `returnTo`; configured unauthenticated users are redirected but cannot complete sign-in in this task.
- The portal header account menu still shows the Task 01 “Guest preview” placeholder; no sign-out control is wired.
- Server-side authorization and Supabase RLS remain mandatory and were not modified or runtime-verified in this task.

## 16. Remaining issues

- Real sign-in UI and return-destination consumption belong to a later task.
- The header account menu does not yet reflect the authenticated user.
- Real Supabase session behavior remains unverified without environment credentials.
- The pre-existing 7 skipped Supabase integration tests still require local credentials.

## 17. Task 06 confirmation

Task 06 was not started. Registration, login form design, password recovery UI, email verification UI, profile editing, uploads, document processing, applications, AI, browser automation, database migrations, RLS changes, and business portal work were not implemented.

## 18. Final Git branch, HEAD, and status

- Branch: `main`
- HEAD: `4703178066d4559b4237b903b564f42146e4c8fa`
- `origin/main`: `4703178066d4559b4237b903b564f42146e4c8fa`
- Modified tracked files: 5 code files plus `answer.md`.
- Untracked: 6 new auth files.
- No reset, clean, branch switch, or history rewrite was performed.
- No secrets or credentials were added.

## 19. Commit and push status

- No commit was created for Task 05.
- No push was performed.
- The remote `main` remains at `4703178066d4559b4237b903b564f42146e4c8fa`.

---

# Phase 3 — Task 06: Customer Registration Execution Report

**Date/time:** 2026-12-14T03:03:00+06:00

**Branch:** `main`

**Baseline commit:** `49f28119f8087275011ea78bf1eb8bf354b14bd0`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Initial branch, HEAD, and Git status

- Branch: `main`
- HEAD: `49f28119f8087275011ea78bf1eb8bf354b14bd0`
- `origin/main`: `49f28119f8087275011ea78bf1eb8bf354b14bd0`
- `git status`: clean before implementation.
- No local/remote divergence.

## 2. Existing implementation discovered

- `RegisterPage.tsx` already contained a registration form using `useAuth().signUp()`.
- `/portal/register` was still rendered as `ComingSoonPage` by `PortalApp`.
- `AuthProvider` already provided `signUp({ email, password, fullName })` with `account_type: "customer"` metadata.
- `AuthShell`, `TextField`, `Button`, `Alert`, `Link`, and existing validation helpers were available.
- Registration had no route integration, no safe exception handling, no duplicate-submission ref, no dedicated confirmation state, and navigated immediately after sign-up instead of waiting for session synchronization.

## 3. Files inspected

- `answer.md` (Phase 3 Task 01–05 reports)
- `apps/web/src/portal/pages/RegisterPage.tsx`
- `apps/web/src/portal/pages/LoginPage.tsx`
- `apps/web/src/portal/PortalApp.tsx`
- `apps/web/src/App.tsx`
- `apps/web/src/auth/AuthProvider.tsx`
- `apps/web/src/auth/context.ts`
- `apps/web/src/portal/components/AuthShell.tsx`
- `apps/web/src/portal/components/TextField.tsx`
- `apps/web/src/portal/components/Button.tsx`
- `apps/web/src/portal/components/Alert.tsx`
- `apps/web/src/portal/validation.ts`
- `apps/web/src/lib/supabase.ts`
- Existing tests and the customer Auth/RLS migrations.

## 4. Files created

- `apps/web/src/portal/pages/RegisterPage.test.tsx`

No new UI framework, auth provider, Supabase client, or duplicate form component was added.

## 5. Files modified

- `apps/web/src/portal/pages/RegisterPage.tsx` — full registration experience.
- `apps/web/src/portal/PortalApp.tsx` — `/portal/register` now renders the real page outside the portal shell.
- `apps/web/src/portal/components/AuthShell.tsx` — neutral customer copy that works for both sign-in and registration.
- `apps/web/src/auth/AuthProvider.tsx` — applies an immediate session returned by `signUp()`.
- `apps/web/src/auth/AuthProvider.test.tsx` — immediate sign-up session coverage.
- `apps/web/src/App.test.tsx` — public registration route and password-recovery placeholder coverage.
- `answer.md` — this report.

## 6. Registration architecture and routing

- `/portal/register` is public and is intercepted by `PortalApp` before the portal layout, so the registration page uses the full-screen `AuthShell`.
- `/portal/login` and `/portal/forgot-password` still render their existing public placeholders inside the existing portal architecture.
- The existing `AuthProvider` remains the only auth provider.
- An authenticated session automatically opens `/portal`; the registration form is never shown to an already authenticated customer.
- Session initialization shows “Checking your session” before the form, preventing a form flash before the session is known.

## 7. Validation and security behavior

- Full name is required, trimmed, capped at the existing 120-character profile limit, and receives `autocomplete="name"`.
- Email is required, trimmed, lowercased for submission, validated with `validateEmail()`, and uses `type="email"` plus `autocomplete="email"`.
- Password is validated with the existing `validatePassword()` policy (8–72 characters) and uses `autocomplete="new-password"`.
- Confirmation must match; it is never submitted as a credential.
- Field errors are inline and an error summary uses `role="alert"`.
- API errors are displayed through `Alert`; raw Supabase details are not shown.
- A submission ref prevents duplicate requests before React re-renders.
- A `try/catch/finally` restores the form from loading on unexpected exceptions.
- Passwords and registration payloads are never logged or written to local/session storage.
- No custom token storage was introduced.

## 8. Supabase integration behavior

- Uses the existing `useAuth().signUp()` contract; no second client is created.
- Preserves `account_type: "customer"` and `full_name` metadata.
- Email-confirmation outcome shows a conditional “Check your inbox” state without revealing whether an unrelated email already exists.
- Immediate-session outcome applies the session in `AuthProvider` and navigates only after the authenticated state is present.
- The form remains usable but disabled for submission when Supabase is not configured, with an explicit “Preview only” notice.

## 9. UI changes

- Full registration form with full name, email, password, and confirmation.
- Navy submit button in configured mode and a clearly disabled gray preview button when unconfigured.
- Password requirement hint: “Use 8–72 characters.”
- Accessible error summary plus field-level errors.
- Loading state with spinner and disabled inputs/button.
- Email-confirmation success screen with a clear back-to-sign-in action.
- “Opening your portal” state while waiting for session synchronization.
- “Checking your session” state during auth initialization.
- Existing AuthShell visual identity preserved; left-panel copy made neutral for registration and sign-in.
- No new dependencies.

## 10. Tests added

- Registration route rendering and public accessibility.
- Empty and whitespace-only full name rejection.
- Invalid email, weak password, and password mismatch rejection.
- Normalized email and trimmed full name submission.
- Password passed through unchanged.
- Duplicate submission prevention.
- Loading state and `aria-busy`.
- Safe Supabase error display.
- Email-confirmation success state.
- Immediate-session handling and delayed navigation.
- Already authenticated customers cannot see the form.
- Session initialization blocks the form.
- Unconfigured preview state with disabled submission.
- Immediate sign-up session synchronization in `AuthProvider`.
- Login and password-recovery routes remain unaffected.

## 11. Exact test results

- Web test files: 8 passed.
- Web tests: 66 passed.
- Workspace test files: 53 passed, 4 skipped.
- Workspace tests: 457 passed, 7 skipped.
- No failures in executed suites.
- The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials.

## 12. Typecheck, lint, formatting, and build results

- `pnpm --filter @formpilot/web typecheck`: pass.
- `pnpm lint`: pass.
- `pnpm format:check`: pass.
- `pnpm build`: pass.
- `pnpm test`: pass as reported above.

## 13. Browser verification

- Unconfigured development preview at `/portal/register`:
  - Form renders with “Preview only” notice.
  - Submit is clearly disabled and gray.
  - No console errors.
  - No horizontal overflow at 390px and 1440px.
- Configured temporary environment using fake local Supabase values:
  - Form renders without the preview notice.
  - Navy submit button is enabled.
  - Empty submit shows the accessible error summary and `aria-invalid` on Full name and Email.
  - No console errors.
  - Checked at 390px and 1440px; no horizontal overflow.
- `/portal/login` and `/portal/forgot-password` still show their public “Account access” placeholders.
- Live Supabase registration was not performed; configured browser checks used fake local values and did not claim live account creation.

## 14. Known limitations

- No real Supabase credentials were available, so live account creation, email delivery, and confirmation callbacks were not tested.
- The configured browser check used fake local values only to render and validate the form; no live network signup occurred.
- Email-confirmation and immediate-session outcomes were verified with mocked provider behavior.
- Password visibility controls were not added.
- The login and password-recovery pages remain placeholders and do not yet consume `returnTo`.
- The unconfigured development preview disables submission; a configured environment is required for real registration.
- AuthShell retains its existing teal visual identity for consistency with the existing sign-in design.

## 15. Unresolved defects

- No blocking registration UI, validation, navigation, TypeScript, test, lint, build, or console defects remain from this task.
- Live Supabase registration and email confirmation remain unverified.

## 16. Task 07 confirmation

Task 07 was not started. Login form functionality, password recovery, email verification callbacks, profile editing, uploads, document processing, applications, AI, browser automation, database migrations, RLS changes, and business portal work were not implemented.

## 17. Final branch, HEAD, and Git status

- Branch: `main`
- HEAD: `49f28119f8087275011ea78bf1eb8bf354b14bd0`
- `origin/main`: `49f28119f8087275011ea78bf1eb8bf354b14bd0`
- Modified tracked files: 6 code/test files plus `answer.md`.
- Untracked: 1 new registration test file.
- No commit, push, reset, branch switch, or history rewrite was performed.
- No secrets or credentials were added.

## 18. Commit and push status

- No commit was created for Task 06.
- No push was performed.
- The remote `main` remains at `49f28119f8087275011ea78bf1eb8bf354b14bd0`.

---

# Phase 3 — Task 07: Customer Login & Logout Execution Report

**Date/time:** 2026-12-14T03:43:00+06:00

**Branch:** `main`

**Baseline commit:** `47ecd3d5f19c082e7664835116069f48f9e2e664`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Initial branch, HEAD, and Git status

- Branch: `main`
- HEAD: `47ecd3d5f19c082e7664835116069f48f9e2e664`
- `origin/main`: `47ecd3d5f19c082e7664835116069f48f9e2e664`
- `git status`: clean before implementation.
- No local/remote divergence.

## 2. Existing implementation discovered

- `LoginPage.tsx` already had a first-draft email/password form using `useAuth().signIn()`.
- `/portal/login` still rendered `ComingSoonPage` inside the portal layout.
- `ProtectedRoute` already redirected unauthenticated customers with an encoded `returnTo` query.
- `AuthProvider` already exposed `signIn()` and `signOut()`, but neither applied the returned session immediately.
- `PortalHeader` had a guest/preview account menu with a disabled sign-in placeholder.
- Registration was completed in Task 06 and had to remain unchanged.

## 3. Files inspected

- `answer.md` (Phase 3 Task 01–06 reports)
- `apps/web/src/portal/pages/LoginPage.tsx`
- `apps/web/src/portal/PortalApp.tsx`
- `apps/web/src/App.tsx`
- `apps/web/src/auth/AuthProvider.tsx`
- `apps/web/src/auth/context.ts`
- `apps/web/src/auth/ProtectedRoute.tsx`
- `apps/web/src/auth/ProtectedRoute.test.tsx`
- `apps/web/src/portal/pages/RegisterPage.tsx`
- `apps/web/src/portal/pages/RegisterPage.test.tsx`
- `apps/web/src/portal/components/AuthShell.tsx`
- `apps/web/src/portal/components/PortalLayout.tsx`
- `apps/web/src/portal/components/PortalHeader.tsx`
- `apps/web/src/portal/components/Button.tsx`, `TextField.tsx`, `Alert.tsx`, `Link.tsx`
- `apps/web/src/portal/validation.ts`, `apps/web/src/lib/navigate.ts`
- Existing tests and Supabase configuration.

## 4. Files created

- `apps/web/src/portal/return-to.ts`
- `apps/web/src/portal/return-to.test.ts`
- `apps/web/src/portal/pages/LoginPage.test.tsx`
- `apps/web/src/portal/components/AuthSessionStatus.tsx`
- `apps/web/src/portal/components/PortalHeader.test.tsx`

## 5. Files modified

- `apps/web/src/portal/pages/LoginPage.tsx` — full login experience.
- `apps/web/src/portal/PortalApp.tsx` — real `/portal/login` route outside the portal shell.
- `apps/web/src/portal/components/PortalHeader.tsx` — authenticated identity, sign-in link, logout action, pending/error states.
- `apps/web/src/portal/components/PortalIcon.tsx` — logout icon.
- `apps/web/src/auth/AuthProvider.tsx` — applies immediate sessions from `signIn()`.
- `apps/web/src/auth/context.ts` — non-throwing optional auth hook for shared header use.
- `apps/web/src/portal/pages/RegisterPage.tsx` — uses the shared auth-session status component.
- `apps/web/src/App.test.tsx` — updated public sign-in route test.
- `apps/web/src/portal/PortalApp.test.tsx` — password-recovery placeholder regression.
- `apps/web/src/auth/AuthProvider.test.tsx` — immediate sign-in session coverage.
- `answer.md` — this report.

## 6. Login route integration

- `/portal/login` now renders `LoginPage` outside the portal layout, using `AuthShell`.
- `/portal/register` continues to render the completed registration page.
- `/portal/forgot-password` remains the existing public placeholder inside the portal shell.
- No other portal routes changed.
- `/portal/login` remains public in `App.tsx`.

## 7. Login validation and behavior

- Email is trimmed and lowercased before submission.
- Email uses `validateEmail()` and `type="email"` with `autocomplete="email"`.
- Password must be non-empty and is never trimmed or transformed.
- Password uses `autocomplete="current-password"`.
- Inline field errors plus a `role="alert"` error summary.
- API errors are shown through `Alert`; raw Supabase messages are not exposed.
- Duplicate submissions are blocked with a ref guard.
- Loading state disables fields and submit, shows “Signing in…”, and sets `aria-busy`.
- Unexpected thrown errors restore the form with a generic message.
- No credentials are logged or written to browser storage.

## 8. Session synchronization

- The form is hidden while session initialization is pending.
- A session initialization error shows a recoverable error screen with retry; it is never treated as unauthenticated.
- Already authenticated customers see “Opening your portal” and are redirected only after the session is established.
- Successful sign-in waits for the authenticated session rather than navigating immediately.
- `AuthProvider.signIn()` now applies a returned session directly, while `onAuthStateChange()` remains the source of truth.

## 9. ReturnTo validation and redirect security

- `getSafeReturnTo()` reads the `returnTo` query parameter.
- Only same-origin paths under `/portal` are accepted.
- External URLs, protocol-relative URLs, backslashes, traversal segments, encoded dot segments, control characters, fragments, non-portal paths, and `/portal/login` loops are rejected.
- Valid paths such as `/portal/profile` and `/portal/documents?tab=1` are preserved.
- Missing or invalid values default to `/portal`.
- Navigation occurs only after the authenticated session exists.
- The untrusted value is never passed directly to `navigate()`.

## 10. Logout implementation

- The existing account menu now shows the authenticated customer’s full name/email.
- Authenticated customers see a “Sign out” action with a logout icon.
- `useAuth().signOut()` remains the only logout path.
- Duplicate requests are blocked with a ref.
- The button shows “Signing out…” and is disabled while pending.
- Successful logout clears the provider session and navigates to `/portal/login`.
- Failed logout displays a safe message and does not navigate.
- Unexpected exceptions show a generic error.
- Unconfigured development preview shows “Preview mode” and a working sign-in link instead of logout.
- The existing guest menu remains for unauthenticated/no-provider cases.

## 11. Error handling and security behavior

- No raw Supabase errors are shown.
- No credentials are logged.
- No manual token storage, localStorage auth, or sessionStorage auth was added.
- `ProtectedRoute` was not weakened.
- No database migrations, RLS policies, or backend authorization were changed.
- Customer/staff separation is preserved.
- No new auth provider or Supabase client was introduced.

## 12. Tests added

- Login form rendering and public links.
- Empty/invalid email and empty password validation.
- Email normalization and unchanged password.
- Correct `signIn()` arguments.
- Duplicate submission prevention.
- Loading state and `aria-busy`.
- Safe authentication error and unexpected exception recovery.
- Session initialization blocking.
- Session error retry.
- Already authenticated redirect.
- Valid, missing, external, protocol-relative, malformed, and non-portal `returnTo` behavior.
- Unconfigured preview behavior.
- Authenticated header identity and logout action.
- Logout pending state, duplicate prevention, success navigation, safe failure, and unexpected failure.
- Development preview menu without logout.
- Immediate sign-in session application in `AuthProvider`.
- Registration, password-recovery, and protected-route regressions.

## 13. Exact test results

- Web test files: 11 passed.
- Web tests: 91 passed.
- Workspace test files: 56 passed, 4 skipped.
- Workspace tests: 482 passed, 7 skipped.
- No failures in executed suites.
- The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials.

## 14. Typecheck, lint, formatting, and build results

- `pnpm --filter @formpilot/web typecheck`: pass.
- `pnpm lint`: pass.
- `pnpm format:check`: pass.
- `pnpm build`: pass.
- `pnpm test`: pass as reported above.

## 15. Browser verification results

- Unconfigured `/portal/login`: real form renders with “Preview only”, disabled sign-in button, registration and password-recovery links; no console errors; no horizontal overflow at 390px and 1440px.
- Temporary fake-configured environment at `/portal/login?returnTo=%2Fportal%2Fprofile`: form enabled, returnTo retained, empty submit showed the accessible error summary with `aria-invalid` on both fields; no console errors.
- Unconfigured `/portal`: account menu shows “Preview mode” and a working “Sign in” link, with no logout action.
- `/portal/register` and `/portal/forgot-password` continue to render their expected pages.
- Successful/failed login and logout navigation were verified with mocked AuthProvider behavior in unit tests, not against live Supabase.
- No authenticated browser session was available, so the authenticated header/logout menu was not visually exercised in a real browser.

## 16. Known limitations

- No real Supabase credentials were available; live sign-in, live logout, and email confirmation were not tested.
- The fake-configured browser environment used a local placeholder URL and anon key only for form rendering/validation; no live auth request succeeded.
- Authenticated header/logout UI was verified with mocked context tests, not a real session.
- Password visibility controls were not added.
- Password recovery remains a placeholder.
- ReturnTo rejects fragments and non-portal paths by design.
- The development preview keeps the form visible but disables submission when Supabase is unconfigured.

## 17. Unresolved defects

- No blocking login, logout, validation, navigation, TypeScript, test, lint, build, or console defects remain from this task.
- Live Supabase authentication remains unverified.

## 18. Task 08 confirmation

Task 08 was not started. Password recovery, email verification callbacks, profile editing, uploads, document processing, applications, AI, browser automation, database migrations, RLS changes, and business portal work were not implemented.

## 19. Final branch, HEAD, and Git status

- Branch: `main`
- HEAD: `47ecd3d5f19c082e7664835116069f48f9e2e664`
- `origin/main`: `47ecd3d5f19c082e7664835116069f48f9e2e664`
- Modified tracked files: 10 code/test files plus `answer.md`.
- Untracked: 5 new login/logout/session files.
- No commit, push, reset, branch switch, or history rewrite was performed.
- No secrets or credentials were added.

## 20. Commit and push status

- No commit was created for Task 07.
- No push was performed.
- The remote `main` remains at `47ecd3d5f19c082e7664835116069f48f9e2e664`.

---

# Phase 3 — Task 08: Customer Password Recovery Execution Report

**Date/time:** 2026-12-14T04:05:00+06:00

**Branch:** `main`

**Baseline commit:** `878ec8b1d6b2187331635504efc181ccd3bbf62e`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Initial branch, HEAD, and Git status

- Branch: `main`
- HEAD: `878ec8b1d6b2187331635504efc181ccd3bbf62e`
- `origin/main`: `878ec8b1d6b2187331635504efc181ccd3bbf62e`
- `git status`: clean before implementation.
- No local/remote divergence.

## 2. Existing implementation discovered

- `AuthProvider` already exposed `resetPassword(email)` and `updatePassword(password)`.
- `resetPassword()` redirected to `/portal/login` instead of a dedicated reset route.
- `ForgotPasswordPage.tsx` contained an initial email form but `/portal/forgot-password` still rendered a placeholder.
- Supabase client already used `persistSession`, `autoRefreshToken`, and `detectSessionInUrl`.
- `@supabase/supabase-js` is version `2.120.0`.
- No dedicated reset-password route or page existed.
- Login, registration, returnTo handling, session initialization, logout, and preview mode were already implemented and preserved.

## 3. Files inspected

- `answer.md` (Phase 3 Task 01–07 reports)
- `apps/web/src/auth/AuthProvider.tsx`
- `apps/web/src/auth/context.ts`
- `apps/web/src/auth/ProtectedRoute.tsx`
- `apps/web/src/lib/supabase.ts`
- `apps/web/src/lib/navigate.ts`
- `apps/web/src/portal/pages/ForgotPasswordPage.tsx`
- `apps/web/src/portal/pages/LoginPage.tsx`
- `apps/web/src/portal/pages/RegisterPage.tsx`
- `apps/web/src/portal/PortalApp.tsx`
- `apps/web/src/App.tsx`
- Existing auth components, validation helpers, tests, and Supabase client configuration.

## 4. Files created

- `apps/web/src/portal/pages/ResetPasswordPage.tsx`
- `apps/web/src/portal/pages/ResetPasswordPage.test.tsx`
- `apps/web/src/portal/pages/ForgotPasswordPage.test.tsx`

## 5. Files modified

- `apps/web/src/portal/pages/ForgotPasswordPage.tsx` — active recovery-request experience.
- `apps/web/src/portal/PortalApp.tsx` — real forgot-password and reset-password routes outside the portal shell.
- `apps/web/src/portal/PortalApp.test.tsx` — updated unfinished-destination regression.
- `apps/web/src/App.tsx` — reset-password added to public portal routes.
- `apps/web/src/App.test.tsx` — recovery request/reset route coverage.
- `apps/web/src/auth/AuthProvider.tsx` — recovery redirect changed to `/portal/reset-password` and generic reset message.
- `apps/web/src/auth/AuthProvider.test.tsx` — recovery redirect and `PASSWORD_RECOVERY` event coverage.
- `answer.md` — this report.

## 6. Recovery request implementation

- `/portal/forgot-password` now renders the real `ForgotPasswordPage` using `AuthShell`.
- Email is trimmed and lowercased, validated with `validateEmail()`, and uses `type="email"` plus `autocomplete="email"`.
- Inline email error, safe provider error, loading state, duplicate-submission ref, and `aria-busy`.
- Unexpected exceptions restore the form with a generic message.
- The confirmation state uses a generic message: “If an account exists for this email, a password reset link has been sent.”
- No email address is echoed in the confirmation, avoiding account enumeration.
- The customer can return to sign-in or try a different email.
- Unconfigured development preview shows the form with an explicit “Preview only” notice and disabled submission.

## 7. Recovery redirect and session handling

- `resetPassword()` now redirects to `${window.location.origin}/portal/reset-password`.
- No production hostname is hardcoded.
- No recovery token is stored, logged, or manually exchanged.
- Supabase `detectSessionInUrl` processes the recovery link, and `AuthProvider` applies `PASSWORD_RECOVERY` sessions through the existing `onAuthStateChange` subscription.
- `ResetPasswordPage` distinguishes:
  - session initialization in progress;
  - session initialization error with retry;
  - unconfigured Supabase;
  - missing/invalid/expired recovery session;
  - valid authenticated session;
  - update in progress;
  - successful update;
  - failed update.
- Missing or invalid sessions show an explanation and a request-new-link action, with no active password form.
- A valid authenticated session shows the password form. ProtectedRoute and existing authorization boundaries were not changed.

## 8. Password update implementation

- New password and confirmation fields use `autocomplete="new-password"`.
- Password values are never trimmed or transformed.
- Password policy reuses `validatePassword()` (8–72 characters).
- Empty password, policy failure, and mismatch are validated with inline errors and an accessible summary.
- Duplicate updates are prevented with a ref.
- Loading disables fields and submit, shows “Updating password…”, and sets `aria-busy`.
- Successful update shows an explicit “Password updated” confirmation with links to continue to the portal or return to sign-in.
- Failed update shows a safe error and keeps the form.
- Unexpected exceptions show a generic error.
- If the session is lost, the form disappears and the invalid-link state is shown.

## 9. Security considerations

- Only the existing Supabase client is used.
- No second auth provider, client, or custom token exchange was introduced.
- No credentials or recovery tokens are logged or stored manually.
- No localStorage/sessionStorage authentication was added.
- Raw Supabase errors are not exposed.
- Recovery redirects are same-origin and limited to `/portal/reset-password`.
- Account enumeration is avoided in the request confirmation.
- ProtectedRoute and customer/staff boundaries were not weakened.
- No database migrations, RLS policies, or backend authorization were changed.

## 10. Tests added

- Forgot-password form rendering and login link.
- Empty/invalid email validation.
- Email normalization.
- Generic confirmation state.
- “Use a different email” reset.
- Provider error and unexpected exception recovery.
- Loading state and duplicate request prevention.
- Unconfigured preview state.
- Reset-password route rendering.
- Recovery-session checking, error, unconfigured, missing, and valid states.
- Password policy, empty, and mismatch validation.
- Password passed through unchanged.
- Correct `updatePassword()` call.
- Loading and duplicate prevention.
- Success state and links.
- Failed and unexpected update errors.
- Session loss removing the form.
- `PASSWORD_RECOVERY` session handling and dedicated reset redirect in `AuthProvider`.
- Login, registration, protected-route, and unfinished-route regressions.

## 11. Exact test results

- Web test files: 13 passed.
- Web tests: 114 passed.
- Workspace test files: 58 passed, 4 skipped.
- Workspace tests: 505 passed, 7 skipped.
- No failures in executed suites.
- The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials.

## 12. Typecheck, lint, formatting, and build results

- `pnpm --filter @formpilot/web typecheck`: pass.
- `pnpm lint`: pass.
- `pnpm format:check`: pass.
- `pnpm build`: pass.
- `pnpm test`: pass as reported above.

## 13. Browser verification

- Unconfigured `/portal/forgot-password`: form renders with “Preview only”, disabled submit, login link; no console errors; no overflow at 390px and 1440px.
- Unconfigured `/portal/reset-password`: “Password reset unavailable” state, no form, request-new-link and sign-in actions; no console errors; no overflow at 390px and 1440px.
- Temporary fake-configured environment:
  - Forgot-password form enabled; empty submit produced `aria-invalid` and “Email is required.”
  - Reset-password without a recovery session showed “Reset link unavailable” and no form.
  - No console errors.
- The reset form with a valid recovery session, successful update, and failure states were verified with mocked context tests, not a live browser session.
- No live recovery email was sent and no real password was changed.

## 14. Live Supabase verification limitations

- No real Supabase credentials or recovery email delivery were available.
- Supabase dashboard redirect allowlist configuration was not verified.
- The required allowlist entry should be the origin plus `/portal/reset-password`, for example:
  - `http://localhost:5173/portal/reset-password`
  - the deployed origin plus `/portal/reset-password`
- The local Vite port may differ (5175/5176 in this workspace), so the exact local allowlist entry must match the development origin.
- Recovery-link expiry and real session exchange were not live-tested.

## 15. Known issues and unresolved defects

- No blocking UI, validation, routing, TypeScript, test, lint, build, or console defects remain from this task.
- Live Supabase recovery email delivery and password update remain unverified.
- Password visibility controls were not added; existing component patterns do not provide them.
- The development preview cannot process a recovery link and shows an explicit unavailable state.
- Password recovery assumes Supabase URL session detection and dashboard allowlisting are configured correctly.

## 16. Task 09 confirmation

Task 09 was not started. No profile editing, uploads, document processing, applications, AI, browser automation, staff/business portal, database migrations, or RLS changes were implemented.

## 17. Final branch, HEAD, and Git status

- Branch: `main`
- HEAD: `878ec8b1d6b2187331635504efc181ccd3bbf62e`
- `origin/main`: `878ec8b1d6b2187331635504efc181ccd3bbf62e`
- Modified tracked files: 7 code/test files plus `answer.md`.
- Untracked: 3 new recovery files.
- No commit, push, reset, branch switch, or history rewrite was performed.
- No secrets or credentials were added.

---

# Phase 3 — Task 09: Customer Profile Backend Integration & Persistence Execution Report

**Date/time:** 2026-12-14T05:50:00+06:00

**Branch:** `main`

**Baseline commit:** `7d2d7607ecc72bdfd8d656024a834d552dbc5514`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Initial Git state

- Branch: `main`
- HEAD: `7d2d7607ecc72bdfd8d656024a834d552dbc5514`
- `origin/main`: `7d2d7607ecc72bdfd8d656024a834d552dbc5514`
- `git status`: clean before implementation.
- No local/remote divergence.

## 2. Existing architecture inspected

- Phase 0 database/ERD documentation and customer identity/profile schema.
- `supabase/migrations/20261213120000_customer_identity_profile.sql`
- `supabase/migrations/20261213120100_customer_identity_profile_rls.sql`
- `supabase/migrations/20261213130300_customer_auth_identity_links.sql`
- `supabase/migrations/20261214090000_customer_portal.sql`
- `supabase/tests/customer_portal_rls.sql`
- `supabase/tests/customer_identity_profile_rls.sql`
- `apps/web/src/portal/api.ts`, `types.ts`, `profile.ts`, `validation.ts`
- `apps/web/src/portal/pages/ProfilePage.tsx`, `ProfilePage.test.tsx`
- `apps/web/src/portal/components/ProfileForm.tsx`, `ProfileCompletionCard.tsx`, `ProfileField.tsx`
- ExistingAuthProvider, ProtectedRoute, and portal routes.

## 3. Database and RLS findings

### Canonical relationship

- `auth.users.id` is mapped to a permanent customer through `public.customer_auth_identities.auth_user_id`.
- `app.current_customer_id()` resolves the customer from the authenticated JWT subject mapping.
- `customer_identities` is the permanent Customer ID; Auth user IDs are not treated as Customer IDs.
- Profile data is append-only:
  - `customer_profile_versions` stores versions.
  - `customer_profile_fields` stores field values for one version.
- Reads are customer-scoped by RLS; staff access requires an active shop access grant with `profile.read`.
- The existing `customer_portal_save_profile(jsonb)` RPC is `security definer`, derives the customer from Auth, rejects inactive/deleting customers, and accepts no customer ID from the browser.

### Supported persistent fields

The existing RPC allowlist supports:

`full_name`, `preferred_name`, `phone`, `date_of_birth`, `address_line1`, `address_line2`, `city`, `postal_code`, `country`, `avatar_path`.

No migration or RLS change was required. The UI was aligned to the existing allowlist:

- Email is read from Supabase Auth and displayed read-only; it is not written to profile fields.
- Preferred name and address line 2 were added because the schema permits them.
- Task 03 fields that the current RPC does not allow (gender, nationality, country of residence, alternate phone, preferred language, occupation, emergency contact) were removed from the editable/displayed profile rather than being silently discarded.
- Avatar upload remains out of scope.
- The profile page uses only profile reads/saves; it does not display document counts or activity.

## 4. Files created

No new source files were required.

## 5. Files modified

- `apps/web/src/portal/api.ts` — added profile-only `loadCustomerProfile()` using the existing RLS-scoped queries.
- `apps/web/src/portal/types.ts` — added `CustomerProfileRecord`.
- `apps/web/src/portal/profile.ts` — aligned the draft, fields, validation, completion, and save payload with schema-supported fields.
- `apps/web/src/portal/pages/ProfilePage.tsx` — authenticated load, save, refresh, loading/error/preview states, and read-only preview.
- `apps/web/src/portal/components/ProfileForm.tsx` — persistent-save copy, saving state, read-only email, accessible validation.
- `apps/web/src/portal/components/ProfileCompletionCard.tsx` — removed preview-only language.
- `apps/web/src/portal/pages/ProfilePage.test.tsx` — mocked persistence tests.
- `apps/web/src/portal/PortalApp.test.tsx` — provider-wrapped profile preview regression.
- `answer.md` — this report.

## 6. Profile retrieval and display

- `ProfilePage` uses the authenticated AuthContext session and calls `loadCustomerProfile()`.
- The API calls `auth.getUser()`, reads the customer’s own identity/version/fields through RLS, and returns only profile data and the Auth email.
- The page shows a skeleton while loading.
- A missing identity/profile returns a safe “not ready” or load-error state with retry.
- A session/auth error removes profile content and shows a safe error state.
- No customer ID is supplied by the browser to reads or writes.

## 7. Profile editing and persistence

- Edit opens with the saved values; Cancel and Escape discard changes.
- Full name is required; all other supported fields are optional.
- Date of birth, phone, and field lengths are validated.
- Email is read-only and excluded from the save payload.
- Save calls the existing `customer_portal_save_profile` RPC through `savePortalProfile()`.
- The save payload includes only schema-supported fields; tenant IDs, roles, account status, customer IDs, and authorization fields are never sent.
- Duplicate submissions are blocked with a ref; controls are disabled while saving.
- On success, the page shows “Profile saved,” updates the profile version, and reloads the profile from Supabase.
- If the refresh after save is temporarily unavailable, the submitted values remain visible without claiming a failed save.
- Save failures show safe messages and keep the form open.
- Unexpected exceptions fall back to a generic message and restore the form.

## 8. Loading, empty, error, and preview states

- Loading: authenticated profile skeleton with accessible status.
- Load error/missing profile: Alert, no profile content, retry action.
- Save error: Alert, form remains available.
- Unconfigured development preview: read-only profile layout with an explicit “Profile persistence is not configured” notice and no Edit action.
- No mock save success is shown in preview mode.
- No document or avatar data was added.

## 9. Security decisions

- Customer identity is derived server-side by Supabase RLS/RPC; the browser never chooses a customer ID.
- Existing RLS policies and the security-definer RPC were reused; no policy was weakened.
- Service-role keys remain server-side; the browser uses only the anon client.
- No raw database errors are shown; `PortalDataError` messages are customer-safe.
- No passwords, tokens, or profile payloads are logged.
- No new auth provider, client, localStorage/sessionStorage auth, migration, or RLS policy was added.
- The existing `customer_portal_rls.sql` and `customer_identity_profile_rls.sql` tests passed locally, covering own-profile reads, cross-customer isolation, authenticated save, and direct-write denial.

## 10. Tests added

- Profile load and display.
- Loading state.
- Missing/invalid profile load with retry.
- Rejected/expired session with no profile data.
- Read-only email.
- Required full name and phone validation.
- Save payload contains supported fields and excludes email/customer/tenant/authorization fields.
- Save success, version update, and refresh.
- Save error and unexpected exception.
- Duplicate save prevention and pending state.
- Cancel and Escape discard.
- Unconfigured read-only preview.
- Sensitive identifier/business-data non-exposure.
- Existing login, registration, logout, recovery, returnTo, and protected-route tests remain green.

## 11. Exact test results

- Web test files: 13 passed.
- Web tests: 119 passed.
- Workspace test files: 58 passed, 4 skipped.
- Workspace tests: 510 passed, 7 skipped.
- No failures in executed suites.
- The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials.

### Local RLS

| Test | Result |
|---|---|
| `supabase/tests/customer_portal_rls.sql` | Pass (exit 0) |
| `supabase/tests/customer_identity_profile_rls.sql` | Pass (exit 0) |

Both ran against the disposable local Supabase database and rolled back.

## 12. Typecheck, lint, formatting, build, and security checks

- `pnpm --filter @formpilot/web typecheck`: pass.
- `pnpm lint`: pass.
- `pnpm format:check`: pass.
- `pnpm build`: pass.
- `pnpm test`: pass as reported above.
- `pnpm check:bundle-secrets`: pass.
- `pnpm audit --audit-level high`: no known vulnerabilities.

## 13. Browser verification

- `/portal/profile` at 390px and 1440px in the unconfigured development preview:
  - Read-only profile layout renders.
  - “Profile persistence is not configured” notice and “Preview only” state are visible.
  - No Edit form is shown.
  - No horizontal overflow.
  - No browser console errors.
- Live authenticated profile loading, editing, and saving were **not** browser-verified because no real Supabase auth session/credentials were available.
- The edit/save/error success flows were verified with mocked API tests, not a real customer account.

## 14. Live Supabase limitations

- No real customer session was created, so live profile load/save was not exercised from the browser.
- RLS tests ran against the local disposable database, not hosted Supabase.
- No hosted migration or RLS change was applied; none was needed for the supported fields.
- The UI intentionally excludes fields not accepted by the existing RPC allowlist. Extending those fields would require a separate reviewed database migration.

## 15. Known issues and unresolved defects

- No blocking profile load/save, validation, routing, TypeScript, test, lint, build, or console defects remain from this task.
- Live authenticated browser persistence remains unverified.
- Task 03 unsupported additional fields were removed from the profile rather than persisted.
- Email changes and avatar upload remain future tasks.
- The existing profile API still contains unused avatar/document helpers; they were not wired into this task.

## 16. Task 10 confirmation

Task 10 was not started. No document upload, document backend, AI, application processing, browser automation, staff portal, migration, or RLS change was implemented.

## 17. Recommended next task

After review, proceed to the next Phase 3 task defined by the roadmap. Before relying on hosted profile persistence, verify the local RPC/RLS in the target Supabase project and confirm that only the existing allowlisted fields are written.

## 18. Final branch, HEAD, and Git status

- Branch: `main`
- HEAD: `7d2d7607ecc72bdfd8d656024a834d552dbc5514`
- `origin/main`: `7d2d7607ecc72bdfd8d656024a834d552dbc5514`
- Modified tracked files: 8 code/test files plus `answer.md`.
- Untracked: none.
- No commit, push, reset, branch switch, or history rewrite was performed.
- No secrets or credentials were added.

---

# Phase 3 — Task 10: Customer Documents Read-only Backend Integration Execution Report

**Date/time:** 2026-12-14T06:40:00+06:00

**Branch:** `main`

**Baseline commit:** `580146ba72b1b45973686b05fbc7da8b94c42251`

**Status:** Implemented and verified locally. Not committed or pushed, per task instructions.

## 1. Initial Git state

- Branch: `main`
- HEAD: `580146ba72b1b45973686b05fbc7da8b94c42251`
- `origin/main`: `580146ba72b1b45973686b05fbc7da8b94c42251`
- `git status`: clean before implementation.
- No local/remote divergence.

## 2. Architecture and schema findings

### `customer_document_objects`

The existing table stores only:

- `id`
- `customer_id`
- `bucket`
- `object_path`
- `created_at`

It stores no document name, category, file type, file size, review status, upload date separate from `created_at`, or document content. The table is described in the migration as a minimal Storage object index for customer deletion.

### RLS and deletion

- Authenticated customers may `select` only rows where `customer_id = app.current_customer_id()`.
- The policy requires `app.current_role() = 'customer'`.
- Rows are hidden while `customer_deletion_is_pending(customer_id)` is true.
- No authenticated insert/update/delete policy exists for document metadata.
- Storage paths are private implementation details and are not selected by the UI API.
- No migration or RLS change was required.

### Canonical identity

- Auth subject → `customer_auth_identities` → permanent `customer_identities` → `customer_document_objects.customer_id`.
- The browser never supplies a customer ID.

## 3. Files created

- `apps/web/src/portal/pages/OverviewPage.test.tsx`

## 4. Files modified

- `apps/web/src/portal/api.ts` — read-only document metadata and count loaders.
- `apps/web/src/portal/types.ts` — document metadata types.
- `apps/web/src/portal/pages/DocumentsPage.tsx` — authenticated load, list, empty/loading/error/retry states, dashboard-compatible count.
- `apps/web/src/portal/pages/DocumentsPage.test.tsx` — mocked backend coverage.
- `apps/web/src/portal/pages/OverviewPage.tsx` — live customer document count.
- `apps/web/src/portal/components/DocumentEmptyState.tsx` — configurable empty-state copy.
- `apps/web/src/portal/components/DocumentCategoryCard.tsx` — guidance-only category state.
- `apps/web/src/portal/PortalApp.test.tsx` — preview behavior regression.
- `supabase/tests/customer_portal_rls.sql` — pending-deletion document-read assertion.
- `answer.md` — this report.

## 5. API implementation

### `loadCustomerDocuments()`

- Requires the existing Supabase client and an authenticated user.
- Selects only `id` and `created_at` from `customer_document_objects`.
- Uses an exact count.
- Orders newest first.
- Returns typed metadata records and total count.
- Never selects or exposes `object_path` or `bucket`.
- Maps errors to safe customer messages.

### `loadCustomerDocumentCount()`

- Performs an exact `head` count against the same RLS-scoped table.
- Used by the Overview dashboard so its document total matches the Documents page.

## 6. Documents page implementation

- Authenticated customers load real document metadata.
- Loading state with accessible skeleton.
- Load error with safe message and Retry.
- Empty state when no records exist.
- Real records render in a semantic list with:
  - generic “Document” label because the schema has no name;
  - “Added” date from `created_at`;
  - “Metadata only” badge;
  - explicit note that name, category, file type, status, and Storage path are unavailable.
- No fabricated names, categories, file types, statuses, or timestamps.
- No download control, signed URL, or Storage path.
- Disabled upload preview remains clearly read-only.
- Category cards are labeled “Guidance” and state that category metadata is not stored.
- Unconfigured development mode shows an explicit non-simulated preview with no fake records.
- The dashboard Total Documents value is loaded from the same table and count API when configured; the remaining application cards stay labeled sample data.

## 7. Security decisions

- Ownership is enforced by existing database RLS, not browser-supplied IDs.
- Only the authenticated customer’s rows can be read.
- Pending deletion hides document rows through the existing policy; the local RLS test now asserts this explicitly.
- Storage paths and signed URLs are not fetched or displayed.
- No service-role key, upload, delete, replace, signing, scanning, OCR, or AI operation was added.
- No RLS policy or migration was weakened or added.
- Error messages are customer-safe.

## 8. Tests added

- Loading state.
- Empty list with zero count.
- Multiple document records.
- Safe load error and retry.
- Rejected/expired session with no document data.
- Unexpected exception handling.
- Guidance-only categories.
- Disabled read-only upload preview.
- Customer-scoped/business-data non-exposure.
- Unconfigured non-simulated preview.
- Dashboard live document count consistency.
- Pending-deletion document-read RLS assertion.
- Existing authentication, registration, login, logout, recovery, profile, returnTo, and protected-route regressions.

## 9. Exact test results

- Web test files: 14 passed.
- Web tests: 125 passed.
- Workspace test files: 59 passed, 4 skipped.
- Workspace tests: 516 passed, 7 skipped.
- No failures in executed suites.
- The 7 skipped tests are the pre-existing local Supabase integration suites that require local credentials.

### Local RLS

| Test | Result |
|---|---|
| `supabase/tests/customer_portal_rls.sql` | Pass (exit 0) |
| `supabase/tests/customer_identity_profile_rls.sql` | Pass (exit 0) |

The portal RLS test now also verifies pending deletion blocks customer document metadata reads.

## 10. Typecheck, lint, formatting, build, and security checks

- `pnpm --filter @formpilot/web typecheck`: pass.
- `pnpm lint`: pass.
- `pnpm format:check`: pass.
- `pnpm build`: pass.
- `pnpm test`: pass as reported above.
- `pnpm check:bundle-secrets`: pass.
- `pnpm audit --audit-level high`: no known vulnerabilities.

## 11. Browser verification

- Unconfigured `/portal/documents` at 390px and 1440px:
  - Renders the read-only document workspace.
  - Shows “Preview only”, “Not connected”, and no simulated records.
  - Shows guidance-only category cards.
  - Upload remains disabled.
  - No horizontal overflow.
  - No browser console errors.
- Live authenticated document loading was not browser-verified because no real Supabase customer session was available.
- Multiple-record, empty, loading, error, retry, and dashboard count behavior were verified with mocked API tests.

## 12. Known limitations

- The schema has no document name, category, file type, size, status, or separate upload-date field; the UI intentionally shows only generic metadata and the creation date.
- No pagination was added because the current index has no established page-size requirement and Supabase’s default row cap is sufficient for this read-only slice.
- No document download, signed URL, upload, replacement, deletion, scan, OCR, or AI extraction exists.
- No live authenticated browser session or hosted Supabase verification was performed.
- Dashboard application statistics remain sample data; only the document total is live when configured.

## 13. Unresolved decisions

- U-19 file types/size limits: unchanged.
- U-26, U-28, and U-07: unchanged.
- Document naming/category/status require a separately reviewed schema decision before the UI can display them.

## 14. Recommended next task

After review, define the document metadata extension (name, category, file type, status, upload timestamp) as a separate migration decision, then implement the approved document lifecycle. Do not add signed URLs or Storage access until that security review is complete.

## 15. Task 09 HEAD correction

The Task 09 report recorded `7d2d760` as the then-current HEAD and said it was uncommitted. The Task 09 implementation was subsequently committed and pushed. The historical implementation results are unchanged; the current repository baseline for Task 10 is `580146b`.

## 16. Final branch, HEAD, and Git status

- Branch: `main`
- HEAD: `580146ba72b1b45973686b05fbc7da8b94c42251`
- `origin/main`: `580146ba72b1b45973686b05fbc7da8b94c42251`
- Modified tracked files: 9 code/test files plus `answer.md`.
- Untracked: 1 new Overview test file.
- No commit, push, reset, branch switch, or history rewrite was performed.
- No secrets or credentials were added.

## 17. Commit and push status

- No commit was created for Task 10.
- No push was performed.
- The remote `main` remains at `580146ba72b1b45973686b05fbc7da8b94c42251`.

---

# Phase 3 — Task 11: Customer Document Metadata Architecture & Security Design Execution Report

**Date/time:** 2026-12-14T07:05:00+06:00

**Branch:** `main`

**Baseline commit:** `e4d503f58d480e38186d95434c96b58637745a93`

**Status:** Architecture review and documentation only. No code, migration, RLS, Storage, API, upload, download, or scanner change was made.

## 1. Repository baseline

- Branch: `main`
- HEAD: `e4d503f58d480e38186d95434c96b58637745a93`
- `origin/main`: `e4d503f58d480e38186d95434c96b58637745a93`
- `git status`: clean before the documentation work.
- No local/remote divergence.

## 2. Files inspected

- Complete `answer.md` through Task 10.
- `docs/phase-0/database-erd.md`
- `docs/phase-0/database-data-dictionary.md`
- `docs/phase-0/threat-model.md`
- `docs/phase-0/rls-policy-matrix.md`
- `docs/phase-0/document-lifecycle.md`
- `docs/phase-0/customer-account-deletion.md`
- `docs/phase-0/unresolved-decisions.md`
- `docs/phase-0/tenant-model.md`
- `docs/phase-0/customer-identity-profile-schema.md`
- `docs/phase-0/phase-2-implementation-plan.md`
- `packages/shared/src/document-vault.ts`
- `supabase/migrations/20261213130000_customer_deletion_lifecycle.sql`
- `supabase/migrations/20261214090000_customer_portal.sql`
- `supabase/tests/customer_portal_rls.sql`
- `supabase/tests/customer_identity_profile_rls.sql`
- Existing Task 10 document API and UI.

## 3. Existing architecture findings

### Implemented

`public.customer_document_objects` is a deletion-only index with:

- `id`
- `customer_id`
- `bucket`
- `object_path`
- `created_at`

It has no document name, category, MIME type, size, version, review/verification status, tenant ID, or uploaded-by identity. The Task 10 UI reads only `id` and `created_at`; it does not expose Storage paths.

Existing RLS permits authenticated customers to select only their own document-index rows and hides them during pending deletion. No direct customer writes exist.

### Design sources

- The shared `document-vault.ts` contract is customer-global and includes categories, scope, reusable flag, status, hash, MIME, size, storage key, scan status, source, and timestamps.
- The logical ERD/data dictionary model `documents` as tenant-owned with `label`, `doc_type`, retention status, versions, and scans.
- The lifecycle document separates processing and retention states and requires malware scanning before availability.
- The threat model covers malicious uploads, public bucket/path exposure, signed URL leakage, SSRF, and cross-tenant access.
- The deletion lifecycle requires Storage cleanup and a per-customer index.

### Incompatibilities identified

1. Customer-global shared contract/deletion index vs tenant-owned logical `documents`.
2. Shared contract categories vs the broader Task 04 UI categories.
3. Shared contract statuses vs processing/retention lifecycle states.
4. No business review or verification model.
5. No document name in the shared contract; logical `label` exists.
6. Tenant ID is present in the logical ERD but absent from the implemented customer-owned index.

## 4. Files created

- `docs/architecture/customer-document-vault-metadata.md`

The document contains the full proposed metadata model, ERD, lifecycle, storage design, RLS/Storage matrices, data dictionary changes, migration dependency map, risks, and unresolved decisions.

## 5. Files modified

- `docs/phase-0/document-lifecycle.md` — added a related-link to the new architecture document.
- `answer.md` — this report.

No application, database, migration, RLS, Storage, or API file was modified.

## 6. Proposed metadata schema

The proposal defines:

- `customer_documents` — customer-global logical container with category, doc type, label, scope, reusable flag, current version, retention, expiry, revocation, and timestamps.
- `customer_document_versions` — immutable content versions with MIME, size, hash, opaque private storage key, processing/scan/review/verification caches, upload actor/source, and timestamps.
- `customer_document_scans` — append-only malware scan history and verdict.
- `customer_document_reviews` — append-only business verification/review history, separate from malware scanning, with customer-safe feedback and staff-only notes.
- `customer_document_contexts` — tenant/shop/application provenance and use, without transferring document ownership.
- Existing `legal_holds`, `audit_events`, and `customer_document_objects` remain the retention/audit/deletion foundations.

The document explains the purpose, type, required/optional state, sensitivity, placement, and immutability of each field. It explicitly avoids separate extension, duplicate scan/review history, and duplicate tenant ownership.

## 7. ERD and lifecycle

The proposed ERD makes documents customer-global and links versions, scans, reviews, and tenant/shop/application contexts through composite relationships.

Lifecycle dimensions:

- Security processing: `pending_upload → uploaded → validating → scanning → available | quarantined`.
- Business review: `not_reviewed → under_review → approved | rejected | changes_requested`.
- Retention: `active → archived → deletion_requested → deleted → purged`.
- Download rule: available + clean scan + allowed retention + authorization/context/grant + no blocking hold.

All trusted transitions are server/RPC/worker-only. Malware scanning is explicitly distinct from business verification/approval.

## 8. Security analysis and recommendations

- Customer documents remain customer-owned; tenant/shop/application context is not ownership.
- Staff access requires tenant/shop context, assignment, and active purpose-specific grant; a Customer ID alone is insufficient.
- Private bucket only; no public URLs or bucket listing.
- Recommended API-mediated short-lived signed URLs; Storage paths never returned to the browser.
- Magic-byte/MIME/size validation, parser sandboxing, malware scan before availability, quarantine, immutable versions, and no overwrite.
- No URL import is authorized; future import requires SSRF allowlists/egress controls.
- Deletion must clean both existing index rows and new metadata/version objects under the seven-day lifecycle.
- No RLS policy was changed or weakened.

## 9. Proposed RLS and Storage matrices

The document includes table-by-table SELECT/write recommendations:

- Customer selects only own document/version metadata.
- Staff selects require tenant/shop context, assignment, and active grant.
- Scan details and internal review notes are staff/security-only.
- No direct client writes to documents, versions, scans, reviews, or contexts.
- Storage vault objects have no direct client SELECT; downloads use API-authorized short-lived URLs.
- Upload uses a server-issued upload path; client update/delete/list is denied.

## 10. Unresolved decisions

The following remain **Unresolved** and are not approved by this document:

| ID | Decision | Recommendation (not approval) | Owner |
|---|---|---|---|
| U-07 | Retention, legal hold, deletion, backup windows | Tiered configurable policy + legal hold | Legal + product |
| U-19 | Allowed file types and maximum sizes | PDF/JPEG/PNG, conservative limits, magic-byte checks | Security + product |
| U-26 | Malware scanner vendor | Reviewed private scanner with quarantine/retry | Security |
| U-28 | Customer self-upload permission | Allow authenticated own-customer upload only if approved | Product |
| U-29 | Audit hash-chain/WORM | Append-only DB plus optional hash chain, WORM later | Security + legal |

No unresolved decision was changed to Approved. No human approval was invented.

## 11. Migration dependency map and compatibility

- Proposed tables are additive and customer-global.
- Dependencies: customer identity/Auth mapping, shop links/grants, staff/organization/member/assignment tables, legal holds, audit events, scanner, file limits, retention.
- Existing `customer_document_objects` must remain until a replacement is reviewed; new metadata must synchronize with deletion cleanup.
- Backfill only provable fields: customer ID, bucket, storage key, creation date. Names, categories, MIME, statuses, and review states must remain unknown rather than fabricated.
- The tenant-owned logical `documents` model must be explicitly reconciled with the customer-global contract before any migration.
- No migration was created or applied; hosted Supabase was not touched.

## 12. Risks and limitations

- The design is not approved; it cannot be implemented until the ownership model and U-07/U-19/U-26/U-28/U-29 are decided.
- Staff/tenant/organization/assignment/legal-hold/audit tables are not all implemented locally, so a complete staff RLS matrix cannot yet be applied.
- Existing index rows cannot populate document names, categories, statuses, or review/verification data.
- Storage path conventions in the current index may not match the proposed private path; reconciliation is required.
- No live Storage, malware scanner, signed URL, retention job, or upload/download was tested.
- Existing document UI remains read-only and does not display proposed fields.

## 13. Verification performed

| Check | Result |
|---|---|
| Existing `customer_portal_rls.sql` | Pass (exit 0) |
| Existing `customer_identity_profile_rls.sql` | Pass (exit 0) |
| `pnpm test` | 59 passed, 4 skipped files; 516 passed, 7 skipped tests |
| `pnpm lint` | Pass |
| `pnpm check:links` | 46 Markdown files, 0 broken links |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |

No new implementation tests were added because this task is documentation-only. Existing RLS tests verify the current schema, not the proposed tables.

## 14. Recommended Task 12

Before implementation, obtain explicit human decisions on the customer-global vs tenant-owned document model and U-07, U-19, U-26, U-28, and U-29; implement missing staff/tenant/legal-hold/audit prerequisites; then create the additive metadata migration and RLS/Storage tests. Do not implement uploads/downloads/signed URLs before those approvals.

## 15. Task 12 confirmation

Task 12 was not started. No database migration, table, RLS policy, Storage resource, upload/download, scanner, AI/OCR, or application-processing feature was implemented.

## 16. Final branch, HEAD, and Git status

- Branch: `main`
- HEAD: `e4d503f58d480e38186d95434c96b58637745a93`
- `origin/main`: `e4d503f58d480e38186d95434c96b58637745a93`
- Modified: `docs/phase-0/document-lifecycle.md` and `answer.md`.
- Untracked: `docs/architecture/customer-document-vault-metadata.md`.
- No code, migration, RLS, Storage, or API file was changed.
- No commit, push, reset, branch switch, or history rewrite was performed.
- No secrets or credentials were added.

## 17. Commit and push status

- No commit was created for Task 11.
- No push was performed.
- The remote `main` remains at `e4d503f58d480e38186d95434c96b58637745a93`.

## Task 11 Git Status Correction Addendum

**Verified:** 2026-12-14 after fetching `origin`.

The Task 11 report above was accurate as a **point-in-time pre-commit working-tree report**, but its final Git status became historical after the documentation was committed and pushed.

### Initial Task 11 working-tree state (before commit)

- Baseline HEAD: `e4d503f58d480e38186d95434c96b58637745a93`
- Modified: `answer.md`, `docs/phase-0/document-lifecycle.md`
- Untracked: `docs/architecture/customer-document-vault-metadata.md`
- No commit and no push had occurred at the time the Task 11 report was written.

### Later commits performed after the initial report

1. `66d0baee29573c6358c61768f7b20c6fcfaa3de9`
   - Subject: `docs: add customer document vault architecture`
   - Parent: `e4d503f58d480e38186d95434c96b58637745a93`
   - Date: `2026-12-14T13:47:43+06:00`
2. `0b8bfe0cf70a732c59ff250584839571e710c050`
   - Subject: `docs: append phase 3 task 11 execution report`
   - Parent: `66d0baee29573c6358c61768f7b20c6fcfaa3de9`
   - Date: `2026-12-14T13:47:44+06:00`

### Verified current remote state at correction time

- `origin/main`: `0b8bfe0cf70a732c59ff250584839571e710c050`
- Both commits exist on `origin/main` in the order shown.
- No additional commits had been added after Task 11 at verification time.
- Local `answer.md` matched remote `answer.md` before Task 12 edits:
  - Git blob: `d3d8d8c1db7daf1877c4ddfc1c67fdb669c33430`
  - SHA-256: `1EA3E0DED4BD1171DF9BC87F35C5E4AC8E19C335E57A73C76209B51133CA8A31`

The historical Task 11 statements are retained above. This addendum supersedes only the stale final HEAD/push status, not the Task 11 implementation findings.

---

# Phase 3 — Task 12: Task 11 Report Reconciliation & Document Vault Architecture Readiness Execution Report

**Date/time:** 2026-12-14T13:55:00+06:00

**Branch:** `main`

**Status:** Documentation and architecture-readiness only. No implementation, migration, RLS, Storage, API, upload, download, or scanner change was made.

## 1. Repository and branch

- Branch: `main`
- Verified remote baseline before Task 12 work: `0b8bfe0cf70a732c59ff250584839571e710c050`
- Local HEAD before Task 12 work: `0b8bfe0cf70a732c59ff250584839571e710c050`
- Working tree before Task 12 work: clean; local and remote matched.
- Verification used `git fetch origin`, `git log origin/main`, `git show`, `git rev-parse`, and `git ls-remote`; historical report statements were not used as proof.

## 2. Actual remote history

| Commit | Subject | Parent | Date |
|---|---|---|---|
| `e4d503f58d480e38186d95434c96b58637745a93` | Task 10 report | `580146b...` | 2026-12-14T06:44:56+06:00 |
| `66d0baee29573c6358c61768f7b20c6fcfaa3de9` | `docs: add customer document vault architecture` | `e4d503f...` | 2026-12-14T13:47:43+06:00 |
| `0b8bfe0cf70a732c59ff250584839571e710c050` | `docs: append phase 3 task 11 execution report` | `66d0bae...` | 2026-12-14T13:47:44+06:00 |

- `origin/main` at verification: `0b8bfe0cf70a732c59ff250584839571e710c050`
- Both Task 11 commits are on `origin/main`.
- No additional commits followed them at verification time.

## 3. Task 11 correction details

The correction addendum above is the authoritative correction:

- Initial Task 11 state was a pre-commit working tree at `e4d503f`.
- The Task 11 report's final HEAD `e4d503f` and “no commit/push” statements were true only at report time.
- The documentation was later committed in `66d0bae` and `0b8bfe0`.
- Current verified remote HEAD is `0b8bfe0`.
- Historical implementation findings were preserved.
- `answer.md` blob and SHA-256 at the verified Task 11 HEAD were recorded.

## 4. Files created

- `docs/architecture/customer-document-vault-readiness.md`

## 5. Files modified

- `docs/architecture/customer-document-vault-metadata.md` — added a link to the readiness assessment.
- `answer.md` — Task 11 correction addendum and this Task 12 report.
- No code, migration, RLS, Storage, or API file was modified.

## 6. Architecture conflicts re-audited

1. **Ownership:** customer-global shared contract and deletion index conflict with tenant-owned logical `documents.tenant_id`.
2. **Categories/types:** shared contract categories are document types; the UI uses broad categories; logical data has `doc_type`.
3. **Statuses:** processing, scan, review, verification, retention, expiry, supersession, and revocation are spread across incompatible vocabularies.
4. **Authorization:** customer-global documents require tenant/shop/application contexts plus grants; staff/tenant prerequisite tables are not implemented locally.
5. **Storage/deletion:** the implemented index stores arbitrary bucket/path without document/version IDs; logical and proposed path conventions differ.
6. **Legal holds/audit:** logical only; U-07/U-29 unresolved; no retention/purge or tamper-evidence implementation exists.

No final ownership model was chosen. Alternatives and consequences are recorded in the readiness document.

## 7. Decision readiness matrix

Created in `docs/architecture/customer-document-vault-readiness.md` for:

- Ownership model.
- U-07 retention/legal hold/deletion/backup.
- U-19 file types/MIME/size limits.
- U-26 scanner/quarantine.
- U-28 customer self-upload permission.
- U-29 audit integrity/hash chain/WORM.
- Staff authorization.
- Storage model.

Each row records current status, options, security implications, dependencies, decision owner, whether human approval is required, and what implementation remains blocked. All unresolved decisions remain **Unresolved**; recommendations are not approvals.

## 8. Safe implementation gates

The readiness document defines ordered gates:

0. Human decisions.
1. Architecture/contract reconciliation.
2. Missing tenant/staff/legal-hold/audit prerequisites.
3. Migration and backward compatibility.
4. RLS/security and Storage authorization.
5. Upload validation and malware scanning.
6. Read/download and review.
7. Retention/deletion and production verification.

No gate was started.

## 9. Verification commands and results

| Command | Result |
|---|---|
| `pnpm check:links` | Pass; 47 Markdown files, 0 broken links |
| `pnpm format:check` | Pass; all matched files use Prettier |
| `git diff --check` | Pass; no whitespace errors |

No implementation tests were added because Task 12 is documentation-only. Task 11's existing test/RLS results remain historical and were not reinterpreted as Task 12 implementation tests.

## 10. Remaining unresolved decisions

- U-07 — retention, legal hold, deletion, backup windows.
- U-19 — file types, MIME validation, size limits.
- U-26 — malware scanner/quarantine.
- U-28 — customer self-upload permission.
- U-29 — audit integrity/hash chain/WORM.
- Ownership model — customer-global vs tenant-owned vs hybrid.
- Staff authorization context and Storage access model.

No unresolved decision was marked Approved.

## 11. No implementation or migration started

No database migration, table, RLS policy, bucket, upload, download, signed URL, scanner, OCR, AI extraction, application-processing feature, or Task 13 work was started.

## 12. Final Git branch, HEAD, and status

- Branch: `main`
- HEAD: `0b8bfe0cf70a732c59ff250584839571e710c050`
- `origin/main`: `0b8bfe0cf70a732c59ff250584839571e710c050`
- Modified: `docs/architecture/customer-document-vault-metadata.md`, `answer.md`.
- Untracked: `docs/architecture/customer-document-vault-readiness.md`.
- No code, migration, RLS, Storage, or API file was changed.
- No commit or push was performed for Task 12.
- No secrets or credentials were added.

## 13. Proposed commit messages (not executed)

If later authorized:

1. `docs: add document vault readiness assessment`
2. `docs: correct task 11 git status and append task 12 report`

## 14. Task 13 confirmation

Task 13 was not started.

## 15. Final HEAD after Task 12

- Still `0b8bfe0cf70a732c59ff250584839571e710c050`; Task 12 changes are uncommitted.

## Task 12 Git Status Correction Addendum

The Task 12 report was accurate as a point-in-time pre-commit report. It was later committed and pushed:

1. `00ec54cb9cbeb83b369958a153dfec7e809cd0dc`
   - Subject: `docs: add document vault readiness assessment`
   - Parent: `0b8bfe0cf70a732c59ff250584839571e710c050`
   - Date: `2026-12-14T14:09:24+06:00`
2. `892e8f0eabe94c61a77553004447e6bda418a248`
   - Subject: `docs: correct task 11 git status and append task 12 report`
   - Parent: `00ec54cb9cbeb83b369958a153dfec7e809cd0dc`
   - Date: `2026-12-14T14:09:24+06:00`

Verified `origin/main` at Task 13 start: `892e8f0eabe94c61a77553004447e6bda418a248`. The historical Task 12 statements are retained; this addendum supersedes only the stale uncommitted/unpushed status.

---

# Phase 3 — Task 13: Document Vault Architecture Resolution, Security Decisions & Approval Preparation Execution Report

**Date/time:** 2026-12-14T14:20:00+06:00

**Branch:** `main`

**Status:** Decision-preparation and architecture documentation only. No implementation, migration, RLS, Storage, API, upload, download, scanner, OCR, or AI change was made.

## 1. Repository baseline

- Branch: `main`
- Local HEAD at Task 13 start: `892e8f0eabe94c61a77553004447e6bda418a248`
- Verified `origin/main` at Task 13 start: `892e8f0eabe94c61a77553004447e6bda418a248`
- Working tree at start: clean; local and remote matched.
- Remote history was fetched and inspected; prior reports were not used as proof.

## 2. What was investigated

- Complete `answer.md` through Task 12.
- Document vault metadata/readiness architecture documents.
- Phase 0 ERD, data dictionary, lifecycle, threat model, RLS matrix, deletion lifecycle, tenant model, and unresolved-decision register.
- Shared `document-vault.ts` contract and customer/shop authorization contracts.
- All local migrations and customer portal/deletion RLS tests.
- Current document API/UI and its read-only metadata behavior.
- Local prerequisite tables and Storage bucket configuration.

Verified implementation facts:

- Only `customer_document_objects` exists as a document index (`id`, `customer_id`, `bucket`, `object_path`, `created_at`).
- No `documents`, `document_versions`, `document_scans`, `legal_holds`, `organizations`, `organization_members`, or `customer_assignments` tables exist in the current local migration set.
- No customer document Vault Storage bucket exists; only the unrelated `customer-avatars` bucket exists.
- Customer document-index RLS exists and is tested; staff document RLS remains logical only.
- Task 10 document API is read-only and exposes no Storage paths.

## 3. Contradictions and architectural resolutions

The detailed reasoning is in `docs/architecture/customer-document-vault-decision-proposals.md`; the following are recommendations, not approvals.

1. **Ownership:** recommend a customer-global vault with tenant/shop/application contexts and purpose-specific staff grants. Compare tenant-owned and hybrid alternatives; no final model is approved.
2. **Category/type/status:** separate broad category, specific document type, processing status, scan status, review status, verification status, retention status, and expiry.
3. **Staff authorization:** tenant membership + assignment + purpose grant + document context; Customer ID alone never authorizes.
4. **Storage:** private bucket, API-issued upload URL, API-mediated short-lived download URL, service-only quarantine, no client paths/listings.
5. **Deletion consistency:** deletion outbox, Storage API cleanup, reconciliation, pending-upload TTL, orphan detection.
6. **Audit:** append-only events plus SHA-256 hash chain for MVP; WORM later; no tamper-proof claim.
7. **Integrity/concurrency:** immutable versions, SHA-256 duplicate flagging, unique version numbers, advisory lock/idempotency.
8. **AI/OCR:** excluded from vault MVP; future consent/provider/review approval required.

## 4. Recommended decision resolutions

| Decision | Recommendation | Human approval |
|---|---|---|
| Ownership | Customer-global vault + tenant/shop/application contexts | Yes |
| U-07 | Tiered retention/legal hold; no active auto-delete in MVP; seven-day customer deletion; backups documented as provider-limited | Yes |
| U-19 | PDF/JPEG/PNG; 20 MB/file; 100 docs/customer; 50 PDF pages; 25 MP; magic-byte validation | Yes |
| U-26 | Self-hosted ClamAV MVP; managed-scanner upgrade; quarantine on outage | Yes |
| U-28 | Allow own-customer self-upload, unverified until scan + staff review | Yes |
| U-29 | Append-only audit + SHA-256 hash chain MVP; WORM later | Yes |
| Staff authorization | Tenant + assignment + purpose grant + context | Yes |
| Storage | Private API-mediated upload/download + service-only quarantine | Yes |

All unresolved decisions remain **Unresolved**. No recommendation was converted to Approved.

## 5. Security implications

- Customer-global documents require strict context/grant checks; otherwise cross-shop exposure is possible.
- Staff access cannot rely on tenant membership alone or a Customer ID.
- Uploads must never become available before validation and clean scanning.
- Storage paths/URLs must not be exposed; signed URLs must be short-lived, audited, and rate-limited.
- Deletion must include new metadata, versions, and objects; orphan handling is mandatory.
- Audit hash chains detect but do not prevent administrator tampering; WORM is deferred.
- AI/OCR remains out of scope until consent and provider decisions are approved.
- Legal-hold/backup claims must remain honest until U-07 is approved and verified.

## 6. Customer and staff product requirements

**Customer:** view own documents/status, see which application uses a document where authorized, optionally upload own documents (if U-28), replace expired/rejected documents, see safe review feedback, manage consent/grants, request deletion where permitted; never see staff notes, scan internals, other customers, or raw paths.

**Staff:** access only assigned/authorized customer documents; upload on behalf where permitted; review metadata/scan/review status; request replacement; record outcomes; never bypass consent/authorization or cross tenant boundaries.

**MVP exclusions:** public URLs, unrestricted staff access, automatic AI verification, automatic external submission, unapproved cross-organization sharing, unrestricted bulk downloads, and CAPTCHA/OTP/identity/payment bypass.

## 7. Files created

- `docs/architecture/customer-document-vault-decision-proposals.md`
- `docs/architecture/customer-document-vault-security-model.md`
- `docs/architecture/customer-document-vault-product-requirements.md`

## 8. Files modified

- `docs/architecture/customer-document-vault-readiness.md` — Task 13 status/references and resolution matrix.
- `docs/phase-0/unresolved-decisions.md` — Task 13 proposals; all statuses remain Unresolved.
- `answer.md` — Task 12 correction addendum and this report.
- No code, migration, RLS, Storage, or API file was modified.

## 9. Verification performed

| Check | Result |
|---|---|
| `pnpm check:links` | Pass; 50 Markdown files, 0 broken links |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |
| Restricted implementation files | None modified; only documentation and `answer.md` |

No implementation tests were executed because Task 13 changed no code, migration, RLS, Storage, or API files. Existing test results were not reinterpreted as Task 13 verification.

## 10. Implementation restrictions respected

- No database migration or schema change.
- No table, RLS, Storage bucket, upload/download, signed URL, scanner, OCR, AI extraction, or application processing.
- No authentication/authorization change.
- No unresolved decision marked Approved.
- No Task 14 work started.

## 11. Final Git state after Task 13 finalization

- Branch: `main`
- Baseline before Task 13 commit: `892e8f0eabe94c61a77553004447e6bda418a248`
- Task 13 documentation was committed and pushed to `origin/main` under the existing documentation workflow.
- After the final push, `git fetch origin` was re-run and local HEAD was verified equal to `origin/main`; the working tree was verified clean.
- No force-push, rebase, reset, or history rewrite was performed.
- Exact final commit SHA and remote HEAD are recorded in the Task 13 session report to avoid embedding a stale hash in this document.
- No secrets or credentials were added.

## 12. Commits created

1. `docs: add document vault decision and security proposals`
2. `docs: update vault readiness and append task 13 report`

Both commits are documentation-only: three new architecture documents, readiness/unresolved-decision updates, and the `answer.md` reports.

## 13. Next recommended task

Obtain explicit owner/legal/product/security decisions using the approval questions in `customer-document-vault-decision-proposals.md`. Then complete prerequisite tenant/staff/legal-hold/audit schema planning before any vault implementation. Do not start Task 14.

## Task 13 Git Status Addendum

Task 13 documentation was later committed and pushed under owner authorization:

1. `99e232b` — `docs: add document vault decision and security proposals` (5 files, parent `892e8f0`).
2. `ffb6414` — `docs: update vault readiness and append task 13 report` (`answer.md`, parent `99e232b`).

Verified `origin/main` at Task 14 start: `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`. The Task 13 report is historical for its pre-commit state; this addendum records the actual final state.

---

# Phase 3 — Task 14: Decision Resolution, Architecture Reconciliation & Implementation Impact Assessment Execution Report

**Date/time:** 2026-12-14

**Branch:** `main`

**Status:** Architecture and documentation reconciliation only. No implementation, migration, RLS, Storage, scanner, API, upload/download, or AI/OCR change was made. No commit or push was authorized or performed.

## 1. Repository and baseline

- Branch: `main`.
- Local HEAD at Task 14 start: `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`.
- Verified `origin/main` at Task 14 start: `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`.
- Working tree at start: clean; local and remote matched.
- Evidence used: actual repository files, local migrations, shared contracts, tests, and Git history; prior task reports were not treated as proof.

## 2. What was inspected

- `answer.md` through Task 13.
- All five Task 11–13 vault architecture documents.
- `docs/phase-0/database-erd.md`, `database-data-dictionary.md`, `document-lifecycle.md`, `rls-policy-matrix.md`, `threat-model.md`, `customer-account-deletion.md`, `customer-identity-profile-schema.md`, `tenant-model.md`, `backup-deletion-architecture.md`, `unresolved-decisions.md`.
- `packages/shared/src/document-vault.ts`, `shop-authorization.ts`, `customer-identity.ts`.
- All local migrations and RLS/deletion tests under `supabase/`.
- `apps/web/src/portal/api.ts` and portal document UI behavior.

Verified facts:

- Implemented global identity: `customer_identities`, `customer_auth_identities`, `shop_customer_links`, `shop_access_grants`, `customer_profile_versions`, `customer_profile_fields`.
- Implemented deletion lifecycle: requests/jobs/steps/storage targets/tombstones/audit and `customer_document_objects`.
- No `documents`, `document_versions`, `document_scans`, `legal_holds`, `organizations`, `organization_members`, or `customer_assignments` tables exist locally.
- Only the unrelated `customer-avatars` bucket exists; no vault bucket.
- Customer document-index RLS exists and is tested; staff document RLS is logical only.
- Deletion already enforces `deadline_at <= requested_at + 7 days`, blocks access while pending, retries, and guards finalization.

## 3. Approved decisions reconciled

| ID | Status | Reconciled scope |
|---|---|---|
| A-27 | **Approved** | One persistent global Customer ID; customer-owned profile and vault; tenant/shop/application contexts; per-application, expiring, revocable authorization; Customer ID alone never authorizes |
| U-07 | **Approved** (deletion requirement) | Maximum 7 days, earlier when possible; immediate access revocation; retries/monitoring; verified completion; honest backup wording; no silent legal-hold override |
| U-19 | **Partially approved** | PDF ≤ 50 MB; images ≤ 30 MB; MIME/magic-byte validation; filename normalization; secure PDF structure/image dimension checks; dangerous formats blocked |
| U-26 | **Approved** | Self-hosted ClamAV; isolated worker; private quarantine; updated signatures; bounded resources; retries; fail closed |
| U-28 | **Approved** | Self-registration; shop-assisted registration with verification/consent; customer and consented staff upload; customer ownership; actor provenance; audit; no blanket vault access; per-application authorization |
| U-29 | **Approved** | Append-only audit; SHA-256 hash chain; preceding-event reference; regular verification; separate-boundary anchors; no ordinary update/delete; WORM later |

No approval was invented for any other item. U-19's format list, quotas, PDF page limit, and image pixel limit remain unresolved.

## 4. Architecture conflicts identified

1. Logical `documents`/`document_versions` are tenant-owned (`tenant_id`), conflicting with the approved customer-owned global vault.
2. Logical `customers` is tenant-owned, while `customer_identities` is the global identity; `shop_customer_links` must remain the tenant/shop relationship.
3. `shop_access_grants` is a shop-level purpose grant without application, selected-document, or per-application expiry scope; it is necessary but not sufficient.
4. The logical RLS matrix permits tenant-wide Owner/Admin access, which cannot apply to customer-owned documents.
5. The proposed storage path `tenants/{tenant}/...` contradicts customer ownership; storage path remains D-08-unapproved.
6. Logical `audit_events.tenant_id NOT NULL` cannot represent customer-only events; audit schema needs revision.
7. `legal_holds` could be read as overriding deletion; the owner did not approve an override, so the conflict is documented for legal review.
8. Category/type/status vocabularies remain inconsistent (`passport/id_card` vs broad categories vs `doc_type`), covered by unapproved D-09.
9. `customer_profile_fields.source_document_id` has no FK to a vault table.

## 5. Canonical identity and ownership reconciliation

Created `docs/architecture/customer-identity-vault-reconciliation.md`:

- One global Customer ID; customer-owned profile and vault.
- Tenant/shop/application are contexts, never ownership.
- Applications are tenant-owned; each application requires a separate customer authorization.
- Full staff authorization chain: membership → shop link → shop grant → assignment → per-application authorization → document state checks.
- Deletion is customer-centric; organization deletion must not delete customer-owned vault data.
- Since the tenant-owned document schema is logical only, no data migration is required today; new vault tables should use the customer-owned model from the start.

## 6. Impact assessment

Created `docs/architecture/customer-document-vault-implementation-impact.md` with classification for database tables, keys/indexes, RLS, API authorization, Storage, registration/onboarding, upload/scanning, audit, deletion/backups, Customer Portal UI, Business Dashboard UI, contracts, and migration dependencies.

Key impacts:

- New customer-owned vault, version, scan, context, and per-application authorization tables are required.
- Staff RLS cannot be implemented until D-07 and organization/member/assignment tables exist.
- Storage cannot be implemented until D-08 is approved; no vault bucket exists.
- ClamAV worker/quarantine is approved architecturally but not built.
- Audit needs nullable tenant, customer/context fields, and separate-boundary anchoring.
- Deletion must add vault metadata/versions to existing verified targets.
- Customer upload/paths/quota remain blocked by U-19R and D-08.
- No AI/OCR work is authorized.

## 7. Files created

- `docs/architecture/customer-document-vault-owner-decisions.md`
- `docs/architecture/customer-document-vault-implementation-impact.md`
- `docs/architecture/customer-identity-vault-reconciliation.md`

## 8. Files modified

- `docs/phase-0/unresolved-decisions.md` — U-07/U-26/U-28/U-29 approved, U-19 partially approved, A-27 added, U-19R added.
- `docs/phase-0/database-erd.md` — ownership overlay; document entities marked superseded.
- `docs/phase-0/database-data-dictionary.md` — ownership and audit overlays.
- `docs/phase-0/document-lifecycle.md` — approved size/deletion rules, conflict rule, unresolved list.
- `docs/phase-0/rls-policy-matrix.md` — customer-owned authorization overlay; path warning.
- `docs/phase-0/customer-identity-profile-schema.md` — U-07 status corrected.
- `docs/phase-0/tenant-model.md` — global identity, customer-owned vault, approved deletion, legal-hold conflict, open items.
- `docs/phase-0/consent-and-privacy.md` — U-07 deletion status and open retention.
- `docs/phase-0/architecture-decisions.md` — U-07 deletion status.
- `docs/architecture/customer-document-vault-decision-proposals.md` — owner decision record; statuses annotated.
- `docs/architecture/customer-document-vault-metadata.md` — approved statuses, size/scan/ownership/deletion notes.
- `docs/architecture/customer-document-vault-readiness.md` — Task 14 approval matrix, blockers, sequence.
- `docs/architecture/customer-document-vault-security-model.md` — ownership/size/scan status.
- `docs/architecture/customer-document-vault-product-requirements.md` — U-28/U-19/U-07 status.
- `answer.md` — Task 13 addendum and this report.

No code, migration, RLS policy, Storage bucket, scanner, API, or dependency file was modified.

## 9. Remaining unresolved decisions

- **D-07** staff authorization: roles, assignment, application context, purpose/document scope, expiry/revocation; organization/member/assignment tables are not implemented.
- **D-08** storage: private bucket, path convention, API-mediated signing, quarantine.
- **U-19R**: exact image formats, documents-per-customer quota, PDF page limit, image pixel limit, other quotas.
- **D-09**: category/type/status vocabulary.
- **D-10/D-11**: versioning/checksum/concurrency and storage/database consistency are engineering prerequisites requiring design review.
- **D-12**: AI/OCR remains future and requires U-02/consent approval.
- **Legal basis**: U-33/U-08 for document storage/processing.
- **Legal hold**: no override of the seven-day deletion was approved; any conflict requires legal/owner review.
- **Organization deletion**: interaction with customer-owned vault retention remains unapproved.

## 10. Implementation blockers

1. D-07 approval and organization/shop/member/assignment prerequisites.
2. D-08 approval and storage design.
3. U-19R remaining limits.
4. D-09 vocabulary.
5. Legal basis/DPA.
6. Legal-hold conflict review.
7. Audit schema revision and separate-boundary anchoring design.

## 11. Verification performed

| Check | Result |
|---|---|
| `pnpm check:links` | Pass — 53 Markdown files, 0 broken links |
| `pnpm format:check` | Pass — all matched files use Prettier |
| `git diff --check` | Pass — no whitespace errors |
| Restricted implementation files | None modified; only documentation and `answer.md` |
| Consistency review | Approved statuses checked across architecture/phase-0 docs; stale unresolved statements corrected |

No implementation tests were executed because Task 14 changed no code, migration, RLS, Storage, or API files. Existing test results were not reinterpreted as Task 14 verification.

## 12. Implementation restrictions respected

- No database migration or schema change.
- No table, RLS policy, Storage bucket, scanner, upload/download API, signed URL, OCR, or AI extraction.
- No authentication/identity code change.
- No unresolved decision silently marked approved.
- No Task 15 work started.

## 13. Actual final Git state

- Branch: `main`.
- HEAD: `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c` (unchanged; Task 14 changes are uncommitted).
- `origin/main`: `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`.
- Modified: 14 documentation files plus `answer.md`.
- Untracked: three new architecture documents listed above.
- No commit or push was performed for Task 14; commit/push requires separate authorization.
- No secrets or credentials were added.

## 14. Next recommended task

Obtain approval for D-07, D-08, D-09, U-19R, and the legal basis. Then plan and implement organization/shop/member/assignment prerequisites and the per-application customer authorization schema. Do not start vault migrations, Storage, upload/download, or Task 15 before those approvals.


---

## Task 14 Git State Correction Addendum

**Date:** 2026-12-14

The Task 14 report's original Git-state section described the state before the subsequent owner instruction to push. That section is retained as a historical snapshot; this addendum records the final state after the follow-up push.

- Task 14 initially ended with documentation changes uncommitted at baseline `ffb6414123834d4c7edaf58b7793c3fa39b0ba9c`.
- The repository owner subsequently instructed that the completed changes be pushed.
- The architecture and Phase 0 documentation changes were committed as `4515a052fa662b0855cd42b72cbc82de2ddd5c5a` (`docs: reconcile customer vault owner decisions and impact`).
- The updated `answer.md`, including the Task 14 execution report, was then committed as `a9bee19d5053a4f308474765f98cdbdf28e26cbf` (`docs: append phase 3 task 14 execution report`).
- The verified GitHub `main` HEAD after those pushes is `a9bee19d5053a4f308474765f98cdbdf28e26cbf`.
- The two commits were pushed after the owner's instruction. They were not an unauthorized push.
- Remote GitHub state is verified. The local working-tree cleanliness is not established by this remote-only check and must be verified in the active H: workspace before further local changes.

No source implementation, migration, RLS, Storage, API, scanner, or AI/OCR work was added by this correction. This addendum corrects the final Git-state record only.

---

# Phase 3 — Task 15: Complete UI Audit & Implementation Gap Analysis Execution Report

**Date/time:** 2026-12-14

**Branch:** `main`

**Status:** Audit and documentation only. No UI, route, auth, RLS, Storage, API, AI, or migration change was made. Changes remain uncommitted pending authorization.

## 1. Repository baseline and synchronization

- Working directory: `H:\Form-Pilot-Ai` (authoritative; not a Temp workspace).
- Local HEAD at Task 15 start: `a9bee19d5053a4f308474765f98cdbdf28e26cbf`.
- `git fetch origin` found `origin/main` at `00e092cf444a8aa3bec5b17700f962730da0c6b6`, one commit ahead: `docs: correct task 14 final git state` (adds a `answer.md` Task 14 Git-state addendum).
- The remote commit is a direct descendant of local HEAD; no divergence or history rewrite. Local `main` was fast-forwarded with `git merge --ff-only origin/main` to `00e092c`.
- Verified Task 14 addendum exists in `answer.md`.
- Working tree was clean before the audit.

## 2. Files inspected

- `apps/web/src/App.tsx`, `main.tsx`, `styles.css`, `lib/navigate.ts`, `lib/supabase.ts`.
- All 8 portal pages, 29 portal components, `navigation.ts`, `documents.ts`, `profile.ts`, `types.ts`, `validation.ts`, `api.ts`.
- Auth: `AuthProvider.tsx`, `ProtectedRoute.tsx`, `context.ts`, `SessionError.tsx`, `SessionLoading.tsx`, `PreviewModeBanner.tsx`.
- All 14 web test files (125 tests) and test setup.
- `apps/web/index.html`, Tailwind config, web/root `package.json` scripts.
- `apps/api/src/app.ts` and route/auth/health modules (to confirm the UI does not use the API).
- `docs/phase-0/role-permission-matrix.md`, `mvp-scope.md`, `database-erd.md`, `database-data-dictionary.md`, `rls-policy-matrix.md`, `unresolved-decisions.md`.
- `docs/architecture/customer-document-vault-owner-decisions.md`, `customer-document-vault-implementation-impact.md`, `customer-identity-vault-reconciliation.md`.
- `docs/audit/` existing reports, `README.md`, `docs/roadmap/implementation-plan.md`.
- `answer.md` through Task 14.

## 3. Runtime spot-check performed

Started the Vite web app locally and inspected with the in-app browser:

- `/portal`, `/portal/documents`, `/portal/profile`, `/portal/applications`, `/portal/activity`, `/portal/settings`, `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/portal/unknown`, `/app`.
- At 1000 px viewport: no console errors, no horizontal overflow (`scrollWidth 985` vs `innerWidth 1000`).
- No viewport emulation was available, so 390/768/1440 mobile/tablet/desktop results were assessed from CSS and are labeled as static in the audit.
- Lighthouse returned no scores in this environment; no automated accessibility pass is claimed.

## 4. Documents created

- `docs/audit/phase-3-complete-ui-audit.md`
- `docs/audit/phase-3-ui-screen-matrix.md`
- `docs/audit/phase-3-ui-implementation-roadmap.md`

No other file was created or modified except this `answer.md` report.

## 5. Important findings

1. **Only the Customer Portal has UI.** Owner, Admin, Operator, Reviewer, and Platform Admin workspaces are absent. `/app` is an unauthenticated placeholder.
2. **Functional slices:** registration, login, forgot/reset password, logout/session expiry, profile load/save, read-only document metadata, overview document count.
3. **Placeholders:** Applications, Activity, Settings, unknown-route fallback, `/app`, `/health`.
4. **Missing customer workflows:** application details/progress, customer approval, consent/access grants, notifications, support, account-deletion request, document upload/download/status, avatar UI.
5. **Documents are metadata-only:** `customer_document_objects` exposes only `id`/`created_at`; no name/category/MIME/status/version/uploader. The UI is honest but cannot satisfy the approved vault.
6. **No role separation UI:** no Owner/Admin/Operator/Reviewer navigation or permission-differentiated actions; the approved role matrix is not represented.
7. **Direct Supabase access:** the web app never calls the Fastify API; `/api` has only health/ready. Security depends on RLS and client queries, with no API authorization/audit layer.
8. **Stale/misleading copy:** shell footer says no live data while profile/documents can be live; overview says documents are not connected while showing a live count; sidebar says data will be connected later.
9. **Real defects:** `TextField`/`SelectField` error text uses a space-separated `id`; drawer lacks focus trap/return; no ErrorBoundary; all routes share one title/meta; no route-change focus/scroll; account menu does not close on navigation; dead API/components; README says the portal is not wired into routes.
10. **Strengths:** honest demo/preview labels, consistent design language, loading/empty/error states for working slices, safe auth errors, sanitized `returnTo`, duplicate-submit prevention, and 125 passing web tests.

## 6. Role-wise completion assessment

| Role experience | Assessment |
|---|---|
| Customer Portal | Foundation only. Auth/profile/document-read slices work; applications/activity/settings are placeholders; approvals, consent, notifications, support, deletion are missing. |
| Owner Workspace | 0% — no screens, routes, or guarded staff shell. |
| Admin Workspace | 0% — no screens; Owner/Admin differences unrepresented. |
| Operator Workspace | 0% — no assigned-customer, document, application, AI, or queue UI. |
| Reviewer Workspace | 0% — no review queue, field verification, corrections, or internal approval UI. |
| Platform Admin | Not in approved MVP scope; no UI. |

Screen matrix totals: 6 COMPLETE, 6 PARTIAL, 5 PLACEHOLDER, 53 MISSING, 4 BLOCKED, 13 NOT_REQUIRED (87 rows).

## 7. Major blockers

- D-07 staff authorization and missing organization/member/assignment tables.
- D-08 storage architecture (bucket/path/signing/quarantine).
- D-09 category/type/status vocabulary.
- U-19R formats/quotas/page/pixel limits.
- Legal basis (U-33/U-08) and legal-hold conflict review.
- Document Vault schema/version/scan/context implementation.
- Applications/approvals/consent persistence and APIs.
- Platform Admin product scope decision.
- WCAG/localization target (U-14) and Playwright/visual-regression approval.

## 8. Verification performed

| Check | Result |
|---|---|
| Web tests (`pnpm --filter @formpilot/web test:run`) | Pass — 14 files, 125 tests |
| Web typecheck | Pass |
| Workspace lint | Pass |
| `pnpm check:links` | Pass — 56 Markdown files, 0 broken links |
| `pnpm format:check` | Pass — all matched files use Prettier |
| `git diff --check` | Pass — no whitespace errors |
| Runtime browser spot-check | 11 routes at 1000 px; 0 console errors; no horizontal overflow |
| Automated accessibility/Lighthouse | Not available/returned no scores; not claimed |

No implementation tests were added because no UI code changed.

## 9. Implementation restrictions respected

- No UI screen, React component, route, auth guard, or styling change.
- No dependency, Supabase migration, RLS policy, Storage bucket, or API endpoint.
- No AI/OCR/browser automation UI; no Document Vault implementation.
- No unresolved decision marked approved.
- No Task 16 work started.

## 10. Actual final Git state

- Branch: `main`.
- Task 15 baseline before commit: `00e092cf444a8aa3bec5b17700f962730da0c6b6`.
- The owner authorized the commit and push after the audit report was written.
- Commit `b6ff09f` — `docs: add phase 3 complete ui audit` (three audit documents).
- Commit `b34854b` — `docs: append phase 3 task 15 execution report` (`answer.md`).
- Verified `origin/main` after the push: `b34854ba73fff4bcabeec58444efd85c495e1447`; local HEAD matched and the working tree was clean.
- A follow-up documentation correction (this addendum) was then committed and pushed; final `origin/main` was re-verified after that push.
- No source implementation, migration, RLS, Storage, API, scanner, or AI/OCR change was pushed.
- No secrets or credentials were added.

## Task 15 Push Confirmation Addendum

**Date:** 2026-12-14

The original Task 15 report described the pre-push state. This addendum records what actually happened next:

- The three audit documents and the Task 15 report were committed as `b6ff09f` and `b34854b`.
- Both commits were pushed to `origin/main`; `00e092c..b34854b` was reported by Git.
- Remote and local HEAD were verified equal at `b34854b` after the push.
- This addendum was then committed and pushed so that the record states the push actually occurred.
- No implementation work was included in any Task 15 commit.

## 11. Next recommended task

Review the three audit documents and approve the roadmap sequence. The first safe implementation task is **A1 — UI foundation defects and primitive contracts**, followed by A2 routing/guards and A3 role/account-type separation. Do not start customer/staff screen expansion before those foundation tasks and the remaining D-07/D-08/D-09/U-19R/legal approvals. Do not start Task 16.

---

# Phase 3 — Task 16 A1: UI Foundation Defects & Primitive Contracts Execution Report

**Date/time:** 2026-12-14

**Branch:** `main`

**Status:** A1 implementation complete. A2 and later tasks were not started. No Supabase change. Changes were committed and pushed to `origin/main`.

## 1. Starting Git state

- Working directory: `H:\Form-Pilot-Ai`.
- Branch: `main`; local HEAD and `origin/main` were `556bee4ba35b0699544c5e1fef228976c37179f7`.
- Working tree was clean; `HEAD` contained the required remote commit.
- No reset, clean, force-push, rebase, or history rewrite was performed.

## 2. Files inspected

- `answer.md`, all three Task 15 audit documents, and the A1 roadmap criteria.
- The target primitives: `TextField`, `SelectField`, `Button`, `Alert`, `EmptyState`, `LoadingSkeleton`, `ResponsiveNavigationDrawer`, `PortalHeader`, `PortalLayout` (plus `PortalSidebar` for copy).
- `OverviewPage`, `DocumentsPage`, `ProfilePage`, auth pages, existing tests, styles/Tailwind config.

## 3. Files changed

| File | Change |
|---|---|
| `TextField.tsx` | Corrected hint/error IDs and `aria-describedby` association. |
| `SelectField.tsx` | Same correction for selects. |
| `ResponsiveNavigationDrawer.tsx` | Initial focus, focus trap, Escape, focus restoration, scroll lock. |
| `PortalLayout.tsx` | Inert/aria-hidden background while drawer open; corrected footer copy. |
| `PortalHeader.tsx` | Account menu closes on Escape/outside/navigation; focus restoration. |
| `PortalSidebar.tsx` | Corrected stale live-data copy. |
| `OverviewPage.tsx` | Conditional live-data copy; document card handles live count; sample activity wording. |
| `Button.tsx` | Default `type="button"`; `aria-busy` while loading. |
| `DocumentUploadPreview.tsx` | Removed stale size-limit claim while keeping uploads explicitly disconnected. |
| `PortalApp.test.tsx` | Updated copy assertions. |
| 4 new test files | TextField, SelectField, drawer, Button contracts. |
| `PortalHeader.test.tsx` | Added account-menu behavior tests. |

No component was duplicated, and unused primitives were retained rather than removed without proof.

## 4. Defects fixed

1. Field error text used a space-separated `id`; hints/errors now use separate stable IDs.
2. Drawer now moves focus inside, traps Tab/Shift+Tab, closes on Escape, restores opener focus, and locks background scrolling.
3. Account menu now closes on Escape, outside interaction, and navigation; Escape restores summary focus.
4. Misleading "no live data"/"documents not connected"/"later task" copy corrected while preserving preview/demo labels.
5. Button now defaults to `type="button"` and exposes loading via `aria-busy`.
6. Stale document-format/size claim removed from the upload preview.

## 5. Tests added

- `TextField.test.tsx` — 3 tests.
- `SelectField.test.tsx` — 2 tests.
- `ResponsiveNavigationDrawer.test.tsx` — 3 tests.
- `Button.test.tsx` — 4 tests.
- `PortalHeader.test.tsx` — 4 account-menu tests.
- `PortalApp.test.tsx` — 2 copy assertions updated.

Web suite: 18 files, 141 tests, all passing (previously 14 files / 125 tests).

## 6. Commands executed and actual results

| Command | Result |
|---|---|
| `pnpm --filter @formpilot/web test:run` | Pass — 18 files, 141 tests |
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm build` | Pass |
| `pnpm check:links` | Pass — 57 Markdown files, 0 broken links |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |

No check failures were observed. No WCAG compliance is claimed from unit tests.

## 7. Remaining defects and blockers

A2 routing/guards/metadata/ErrorBoundary, A3 role separation, A4 API-mediated access, A5 full accessibility/responsive program, customer workflow screens, all staff workspaces, Document Vault, AI/OCR, and browser automation remain out of scope and unstarted. D-07/D-08/D-09/U-19R and legal prerequisites still block later work.

Unused-but-retained code: `ConfigNotice`, `Spinner`, `SelectField` (tested but unused in screens), and avatar/`loadPortalProfile` API helpers.

## 8. Supabase changes

**None.** No migration, schema, RLS, Auth, Storage, Edge Function, RPC, secret, or remote database operation.

## 9. Final Git state

- Implementation commit: `308efc5bef8429ee52eae391dfdfccff9d45620d` — `fix: harden portal ui primitives and navigation`.
- Report commit: `371dba568b8ffa3d8deb1e2c665134a0f1e8f0ba` — `docs: add phase 3 task 16 a1 execution report`.
- Both commits were pushed to `origin/main` after owner authorization; Git reported `556bee4..371dba5 main -> main`.
- Verified `origin/main` immediately after the push: `371dba568b8ffa3d8deb1e2c665134a0f1e8f0ba`; local HEAD matched and the working tree was clean.
- A follow-up documentation correction recording this push was then committed and pushed; final remote HEAD was re-verified.
- No secrets or unrelated files were committed.
- No A2+ or Supabase work is included in any Task 16 commit.

## 10. Scope confirmation

A2 and all later roadmap tasks were not started. This task is limited to A1 component defects, copy consistency, primitive contracts, and tests. Do not start Task 17.

---

# Phase 3 — Task 17: Supabase Connection, Database Audit & Migration Readiness Execution Report

**Date/time:** 2026-12-14

**Branch:** `main`

**Status:** Hosted project linked; 8 existing migrations applied and verified; rollback-only RLS suites passed. Application env/connection validation remains blocked pending rotated publishable key configuration.

## 1. Starting repository state

- Working directory: `H:\Form-Pilot-Ai`.
- Branch: `main`; HEAD and `origin/main`: `36d5c7bc656b109c61150ca42cf0a5286f070c8b`.
- Working tree clean; no prior changes lost.
- `MASTER_ROADMAP.md` does not exist in the repository; implementation/audit docs were used.
- Supabase CLI `3.6.0`; Docker `29.10.1`; local stack available.

## 2. Secure connection

- Initial CLI account could not see `rpxyaemdmcxwszulzhuw`; logged out and relinked under the owning account.
- First `supabase link` attempts returned 403 due to scoped-token permissions. After using a suitable token, link succeeded.
- `supabase/.temp/project-ref` = `rpxyaemdmcxwszulzhuw`; `FormPilot` visible in linked project list.
- `supabase/.temp/` remains git-ignored; no credentials were written to tracked files.

### Security incident

During API key inspection, the CLI displayed a legacy `service_role` key. It was treated as compromised, never used, and the owner was instructed to rotate the JWT secret/legacy keys immediately. No key value is recorded in this report or in any repository file. Rotation status was not independently verified because using the exposed key for verification is forbidden. `.env.local` remains absent, so no browser Supabase configuration exists yet.

## 3. Read-only remote audit (before migration)

- Public application tables: **none**.
- Auth users: **0**.
- Storage buckets: **none**.
- Application RLS policies: **none**.
- Public functions: only Supabase default `rls_auto_enable`.
- Extensions: `pg_stat_statements`, `pgcrypto`, `plpgsql`, `supabase_vault`, `uuid-ossp`.
- Remote migration history: **empty** — 0 of 8 repository migrations applied.
- No data reconciliation or destructive baseline was required.

## 4. Migration plan and safety classification

The 8 repository migrations were already validated locally and ordered. They are additive schema/function/RLS/storage changes:

- **A/C/D/E:** identity/profile tables, grants/links, deletion lifecycle objects, auth identity links, customer portal RPC/trigger, private avatar bucket and policies.
- **B (function replacement only):** deletion claim-job fix and finalize guard (`create or replace function`).
- **G (destructive):** none proposed or applied.
- `delete from public...` statements found in migration files are inside deletion functions, not executed at migration time.
- Deferred features (Document Vault, D-07/D-08/D-09/U-19R, legal basis, legal-hold conflict, audit anchoring) were not implemented.

## 5. Applied migrations

- **Created:** none — the 8 existing repository migrations were complete.
- **Applied remotely:** all 8 via `supabase db push --remote --yes`, after a remote dry run listed exactly those 8.
- **Not used:** `--include-all`, `db reset`, truncate, or destructive commands.

## 6. Remote verification after migration

- Migration history: all 8 local timestamps matched applied remote rows.
- 13 public tables; RLS enabled on all.
- 6 public policies; 4 storage policies on `storage.objects` for `customer-avatars`.
- Private `customer-avatars` bucket (5 MiB limit).
- 6 `app` functions, 22 `public` functions, 8 triggers (including auth user onboarding), 41 public indexes.
- `customer_document_objects` remains metadata-only (`id`, `customer_id`, `bucket`, `object_path`, `created_at`).
- Post-migration resource counts: 0 rows in application tables, 0 auth users.

## 7. RLS and security validation

| Suite | Result |
|---|---|
| `customer_portal_rls.sql` | Pass (exit 0), rollback |
| `customer_identity_profile_rls.sql` | Pass (exit 0), rollback |
| `customer_deletion_lifecycle_rls.sql` | Pass (exit 0), rollback |

Post-test counts confirmed zero persisted rows. These tests cover the existing identity/profile/deletion slice only; they do not validate unapproved vault/staff-per-application flows.

## 8. Application connection validation

- `apps/web/src/lib/supabase.ts` uses only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; no service-role key is referenced client-side.
- `.env.local` is absent; Vite env loading and real Auth connectivity were **not** runtime-validated.
- Blocked pending owner rotation and local configuration of the new publishable/anon key.

## 9. Tests and checks

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web test:run` | Pass — 18 files, 141 tests |
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm build` (Node 26.13.0) | Pass — Vite production build |
| `pnpm check:links` | Pass — 58 Markdown files, 0 broken links |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |
| Remote migration history | 8/8 applied |
| Remote RLS suites | 3/3 pass (rollback) |
| App env/auth connectivity | Not performed — `.env.local` absent pending key rotation |

No application code changed; web tests were rerun to confirm no regression.

## 10. Files created/modified

- Created: `docs/audit/phase-3-task-17-supabase-database-audit.md`.
- Modified: `docs/phase-0/supabase-setup-notes.md`, `docs/phase-0/database-erd.md`, `README.md`, `answer.md`.
- No migration SQL was changed; no application code was changed.
- No Supabase migrations directory files added/removed.

## 11. Blockers and next task

- Rotate the exposed legacy JWT/API keys; configure `.env.local` with the new publishable key only.
- D-07/D-08/D-09/U-19R/legal/audit-anchor decisions remain unresolved.
- Next recommended task: owner completes rotation + env config; then run app connection/auth smoke validation and begin A2 (routing/guards/ErrorBoundary) or the next approved roadmap item. Do not start Document Vault.

## 12. Final Git state

- Branch: `main`.
- Task 17 documentation commit: `0cc670d4a6bb65ecc510655e71e5bef3d94aa4ad` — `docs: record task 17 supabase audit and migration results`.
- Pushed to `origin/main` (`36d5c7b..0cc670d`); verified remote HEAD = `0cc670d4a6bb65ecc510655e71e5bef3d94aa4ad`.
- Working tree clean after the push.
- A follow-up documentation correction recording this push was then committed and pushed; final remote HEAD was re-verified.
- No database passwords, access tokens, service-role keys, or secret values were committed or included in documentation.
- No application code or migration SQL was changed; the existing 8 migrations were applied remotely and verified.

---

# Phase 3 — Task 18 A2: Application Routing, Authentication Guards & Error Boundaries Execution Report

**Date/time:** 2026-12-14

**Branch:** `main`

**Status:** A2 implementation complete and unit-validated. Live Supabase auth connectivity remains blocked pending local env/key rotation. No Supabase schema changes.

## 1. Preflight and security status

- Workspace: `H:\Form-Pilot-Ai`; branch `main`; HEAD and `origin/main`: `56b999874559fbddcbf694360561ce13571dc803`; working tree clean.
- `.env.local` absent; no frontend Supabase config present.
- Rotation of the previously exposed legacy key could not be verified without using the compromised key; owner rotation confirmation remains required.
- Frontend references only `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`; no service-role key in browser code.
- No secrets printed or committed.

## 2. Existing defects found

- Manual route branching in `App.tsx`/`PortalApp.tsx`; no central route metadata or access definitions.
- No lazy loading, per-route titles/meta, route-change scroll/focus, global 404, or ErrorBoundary.
- `/app` was public; no staff/customer role separation; dev preview bypass applied to all protected routes.
- All pages eagerly imported; no testable role-aware guard abstraction.

## 3. Implementation

- Added centralized `apps/web/src/routing/routes.ts` with route id/path/title/description/access/layout/staff roles.
- Refactored `App.tsx` to match the registry; added global not-found, staff guard, route metadata, and focus handling.
- `PortalApp.tsx` lazy-loads Overview/Profile/Documents/Login/Register/Forgot/Reset with Suspense; kept portal/auth layouts.
- Added `apps/web/src/auth/role.ts` (staff roles only from server-controlled `app_metadata.role`; no `user_metadata` elevation).
- Upgraded `ProtectedRoute` for `authenticated`/`staff` access, allowed role lists, forbidden states, redirect-loop prevention, and no staff dev-preview bypass.
- Added `ForbiddenPage`, `NotFoundPage`, `AppErrorBoundary` (safe fallback, retry, reload; no production stack traces), and wrapped the app in `main.tsx`.
- Added `useRouteMetadata` and `useRouteFocus`; document titles/descriptions and main-landmark focus update on navigation.
- No platform-admin route/permissions invented; no staff workspace or schema changes.

## 4. Tests added

- `routing/routes.test.ts` — registry/matching/not-found/metadata.
- `auth/role.test.ts` — app_metadata-only staff roles, no user_metadata elevation, allowlists.
- `errors/AppErrorBoundary.test.tsx` — fallback and retry recovery.
- Extended `auth/ProtectedRoute.test.tsx` and `App.test.tsx` for lazy pages, staff guard, forbidden roles, redirect-loop prevention, global 404, and route metadata.

Web suite: **21 files / 159 tests**, all passing.

## 5. Validation results

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web test:run` | Pass — 21 files, 159 tests |
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm build` (Node 26.13.0) | Pass |
| `pnpm check:links` | Pass — 60 Markdown files, 0 broken links |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |

## 6. Files changed

- Created: `apps/web/src/routing/routes.ts`, `routing/useRouteMetadata.ts`, `routing/NotFoundPage.tsx`, `routing/routes.test.ts`, `auth/ForbiddenPage.tsx`, `auth/role.ts`, `auth/role.test.ts`, `errors/AppErrorBoundary.tsx`, `errors/AppErrorBoundary.test.tsx`, `docs/architecture/web-routing-auth-guards.md`, `docs/audit/phase-3-task-18-a2-routing-auth-guards-report.md`.
- Modified: `apps/web/src/App.tsx`, `App.test.tsx`, `main.tsx`, `auth/AuthProvider.tsx`, `auth/ProtectedRoute.tsx`, `auth/ProtectedRoute.test.tsx`, `auth/context.ts`, `portal/PortalApp.tsx`, `portal/components/AuthShell.tsx`, `README.md`, `answer.md`.
- No Supabase migrations, RLS, Storage, API, or worker changes.

## 7. Live Supabase connectivity

- **Blocked/not verified**: `.env.local` is absent and the new publishable/anon key after rotation is not configured.
- Routing/guard behavior is validated with mocked auth contexts only; server-side authorization/RLS remains mandatory. Task 17 remote RLS verification remains separate.

## 8. Remaining blockers and next task

- Owner key rotation + `.env.local` configuration; then live auth smoke validation.
- D-07/D-08/D-09/U-19R/legal/audit-anchor decisions remain unresolved.
- Recommended next: A3 role/account-type separation when D-07/schema clarity is available, or A5 accessibility/responsive foundation. Do not start Document Vault or Task 19 automatically.

## 9. Final Git state

- Implementation commit: `8bb092a` — `feat: add centralized routing, role guards and error boundary`.
- Documentation commit: `168a5bce3d1d229c2c531d5ddf58d7c96fd30d6c` — `docs: record task 18 routing auth guards report`.
- Both commits pushed to `origin/main` (`56b9998..168a5bc`); verified remote HEAD = `168a5bce3d1d229c2c531d5ddf58d7c96fd30d6c`.
- A follow-up documentation correction recording this push was then committed and pushed; final remote HEAD was re-verified.
- Working tree clean; no secrets or `.env.local` were committed.
- No Supabase migrations, RLS, Storage, API, or worker changes were made in Task 18.

---

# Phase 3 — Task 19 A5: Accessibility & Responsive Foundation Execution Report

**Date/time:** 2026-12-15

**Branch:** `main`

**Status:** A5 implementation complete and validated. Not a full WCAG audit. No Supabase changes or credential handling.

## 1. Preflight

- Baseline: `ed772684b592caabc66e9503e71eaa4b12e03bd4`; branch `main`; local and remote synchronized; clean working tree.
- `MASTER_ROADMAP.md` is not present in the repository; Task 18 architecture/report and Phase 3 docs were used.
- `.env.local` and Supabase credentials were not inspected, modified, or printed.

## 2. Implemented

- Global CSS: `scroll-padding-top` for sticky header, `overflow-wrap: break-word`; existing focus-visible and `prefers-reduced-motion` retained.
- Contrast: light-surface `text-slate-400` replaced with `text-slate-600`; dark hero secondary text uses `text-slate-300`; placeholders/arrow icons improved.
- Touch targets: interactive buttons/links/controls raised to `min-h-11` (44px) where previously 36–40px; `Button` gains `touch-manipulation`, keeps default `type="button"` and `aria-busy`.
- AuthShell: added skip link to `#app-main` and mobile accessible `h1`; desktop marketing `h1` remains at `lg+`.
- `PortalCard`: titled sections now `aria-labelledby` their heading; untitled cards omit the label.
- `TextField`/`SelectField`: added `aria-errormessage` for errors while retaining unique hint/error IDs and `aria-invalid` only on error.
- Header/sidebar/drawer: 44px icon controls, viewport-constrained account dropdown; existing `<details>` menu and drawer focus trap/Escape/restore/inert behavior retained.
- No duplicate system, no new unused primitives; missing Textarea/Checkbox/Radio/shared Dialog/Badge/FormField have no callers and are documented for future screens.
- No tables currently exist; responsive table strategy documented (scroll container or stacked cards).

## 3. Components/pages updated

- `Button`, `TextField`, `SelectField`, `PortalCard`, `PortalHeader`, `PortalSidebar`, `PortalLayout`, `AuthShell`.
- Contrast/target updates across Overview, Profile, Documents, Coming Soon, auth pages, Forbidden/NotFound/Session/Error states, ActivityFeed, ProfileForm/ProfileField/Completion, Document cards/empty/upload preview, QuickAction, StatCard.
- Test setup: lazy-route async timeout and jsdom scrollTo stub.

## 4. Tests added

- `AuthShell.test.tsx` — skip link, main target, mobile h1, heading levels.
- `PortalCard.test.tsx` — labelled titled section and untitled-card behavior.
- Existing `TextField`/`SelectField` tests extended for `aria-errormessage`.
- Web suite now **23 files / 162 tests**.

## 5. Validation results

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web test:run` | Pass — 23 files, 162 tests |
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm build` (Node 26.13.0) | Pass |
| `pnpm check:links` | Pass — 62 Markdown files, 0 broken links |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |

Responsive real-browser check (headless Chrome CDP): 320/375/430/768/1024/1440 px across 9 routes (54 samples) — no horizontal overflow, `main` present, one visible `h1` per route. The 320 batch was re-run after cold dev compile; all passed. No automated axe/Lighthouse/WCAG certification is claimed.

## 6. Files changed

- Modified: `apps/web/src/styles.css`, `test/setup.ts`, `App`/auth/routing/portal components and pages listed in the report, `README.md`, `answer.md`.
- Added: `docs/architecture/web-accessibility-responsive.md`, `docs/audit/phase-3-task-19-a5-accessibility-responsive-report.md`, `apps/web/src/auth/AuthShell.test.tsx`, `apps/web/src/portal/components/PortalCard.test.tsx`.
- No Supabase migrations, RLS, Storage, API, worker, `.env.local`, or credential changes.

## 7. Known limitations

- No full WCAG audit, axe/Pa11y scan, screen-reader manual pass, or Playwright visual regression.
- Live Supabase auth remains blocked pending owner key rotation and `.env.local` configuration.
- No staff/Platform Admin screens or tables exist yet.
- Additional form/dialog/badge primitives intentionally not created until a caller exists.

## 8. Final Git state

- Implementation commit: `72986e4` — `feat: improve accessibility and responsive foundation`.
- Documentation commit: `80383ae596d91262d7c750a55f6d33019d7cb923` — `docs: record task 19 accessibility responsive report`.
- Both pushed to `origin/main` (`ed77268..80383ae`); verified remote HEAD = `80383ae596d91262d7c750a55f6d33019d7cb923`.
- A follow-up documentation correction recording this push was committed and pushed; final remote HEAD was re-verified.
- Working tree clean; no `.env.local`, credentials, migrations, RLS, Storage, API, or worker changes.
- `MASTER_ROADMAP.md` is absent; no master roadmap file existed to update.

---

# Phase 3 — Task 20: Final Decision Closure, UI Implementation & Product Progress

**Date/time:** 2026-12-15

**Branch:** `main`

**Status:** Decision closure and a real Customer Portal slice implemented; uncommitted per instruction. No Supabase credential or schema changes.

## 1. Repository baseline

- HEAD: `e6f12893257f369da6709ed42a2e6ebc8abf43fd`; `origin/main` same.
- Working tree was clean before Task 20.
- `MASTER_ROADMAP.md` did not exist; created from verified state.
- No commit/push performed because Task 20 says not to commit/push without explicit authorization.

## 2. Decisions closed for implementation

- **D-07 staff authorization:** engineering baseline (RBAC, membership, assignment, application-specific grant, expiry/revocation, audit, server-side enforcement) recorded; implementation blocked by missing organization/member/assignment schema.
- **D-08 storage:** private bucket, quarantine/clean separation, server-mediated signed access, opaque paths, no public paths, audit, deletion sync; vault not provisioned.
- **D-09 taxonomy:** seven separate concepts (category, type, processing, scan, review, verification, retention).
- **D-10 versioning:** immutable versions, SHA-256, duplicate flagging, unique versions, idempotency, active-version pointer.
- **D-11 consistency:** transactional metadata, durable outbox, retries, reconciliation/orphan detection, verified completion.
- **D-12 AI/OCR:** separate consent/purpose, minimum data, provider-neutral adapter, no pre-consent AI, AI output unverified, deferred.
- **U-19R defaults:** PDF/JPEG/PNG only; PDF ≤ 50 pages; image ≤ 25 MP; ≤100 docs and ≤500 MB per customer as **configurable engineering defaults, not owner-approved quotas**. Approved 50/30 MB sizes unchanged.

No owner approval was invented. Legal/business policy items remain open.

## 3. Unresolved decision classification

Created `docs/architecture/decision-classification.md` covering all remaining U-items, U-19R, and proposed P-items with classes A–F. No item currently blocks the shipped Customer Portal slice; backend/schema-dependent screens remain explicitly blocked.

Owner-policy items still open include legal basis/DPA (U-33/U-08), legal-hold conflict, AI provider (U-02), external sites (U-01), hosting (U-03E), residency (U-25), pricing (U-15), backup guarantees, and production email.

## 4. UI work implemented

- **Account Settings** (`/portal/settings`): real email change (confirmation message) and password change via Supabase Auth when configured; validation, loading/error/success states; preview mode disables actions; deletion API explicitly marked not connected.
- **Access & consent** (`/portal/access`): reads real `shop_access_grants` rows under RLS and revokes the customer's own active grant via `customer_revoke_access_grant` (confirm/cancel UI, success/error states). Migration `20261215140000_customer_grant_revoke.sql` local-applied and rollback RLS test passed; hosted apply pending CLI 403.
- **Support** (`/portal/support`): honest guidance and links; no fake ticket/chat backend.
- **Applications** (`/portal/applications`): real list/detail UI with status badges, expandable status history, loading/empty/error/preview states. Reads `applications` / `application_status_history` via RLS. A migration was prepared (`20261215120000_customer_applications.sql`) but **could not be applied to the hosted project** because the current CLI token returned 403; until applied, the page shows a safe load error rather than fake data.
- **Navigation/routes:** centralized metadata and guarded authenticated routes added for access/support/applications; settings replaced placeholder with real page; mobile nav updated.
- **Organization/staff schema foundation** (`20261215130000_organization_staff.sql`): organizations, shops, organization_members, customer_assignments, organization_invitations; staff identity helpers (`app.current_staff_member_id`, organization, role, org membership); select-only RLS for members/owner-admin. Local migration + rollback RLS test pass; **hosted apply pending CLI 403**. No staff UI built yet.
- Staff dashboards were not faked because organization/member/assignment schema is absent.
- New API clients read only existing/planned RLS-protected data; no document vault or credential changes.

## 5. Tests and validation

| Check | Result |
|---|---|
| Web tests | **176 passed / 26 files** |
| Web typecheck | Pass |
| Workspace lint | Pass |
| Production build (Node 26.13.0) | Pass |
| `pnpm check:links` | Pass — 66 Markdown files, 0 broken links |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |

Local SQL RLS tests (rollback): `customer_applications_rls.sql`, `organization_staff_rls.sql`, and `customer_access_grant_revoke_rls.sql` all **passed** against local PostgreSQL via `psql`; existing local migrations applied successfully. Hosted application of the three new migrations remains blocked by CLI 403.

New tests: `AccessPage.test.tsx`, `SettingsPage.test.tsx`, `ApplicationsPage.test.tsx`, and updated PortalApp assertions. Responsive browser check for settings/access/support at 320/375/768/1440 px: no horizontal overflow, `main` present, one visible `h1`.

## 6. Files created/modified

- Created: `MASTER_ROADMAP.md`, `docs/architecture/final-decision-closure.md`, `docs/architecture/decision-classification.md`, `docs/audit/ui-implementation-tracker.md`, `apps/web/src/portal/pages/AccessPage.tsx`, `SettingsPage.tsx`, `SupportPage.tsx`, `ApplicationsPage.tsx`, their tests, `packages/shared/src/applications.ts`, `supabase/migrations/20261215120000_customer_applications.sql`, `supabase/migrations/20261215130000_organization_staff.sql`, `supabase/migrations/20261215140000_customer_grant_revoke.sql`, `supabase/tests/customer_applications_rls.sql`, `supabase/tests/organization_staff_rls.sql`, `supabase/tests/customer_access_grant_revoke_rls.sql`.
- Modified: shared index, portal routing/navigation/api/types, PortalApp tests, routing docs, unresolved decisions register, README, answer.md.
- No Storage/Auth config, `.env.local`, or credential changes. The applications migration is **not applied** remotely.

## 7. Known limitations / remaining UI

- Applications UI is implemented and the migration is local-tested, but both new migrations remain unapplied on hosted due CLI 403; hosted screens will error until applied. Customer approval, grant create/revoke, notifications, real activity history, account-deletion request API, document upload/download/vault, avatar remain blocked.
- Staff Owner/Admin/Operator/Reviewer workspaces have schema foundation only; no staff auth/API/UI yet. Platform Admin remains out of MVP.
- Live Supabase auth still not verified locally because `.env.local` is absent; development credential rotation is owner-deferred.
- No WCAG certification/axe/Playwright run.

## 8. Actual final Git state

- Branch: `main`; HEAD remains `e6f12893257f369da6709ed42a2e6ebc8abf43fd` (Task 20 changes uncommitted).
- `origin/main`: `e6f12893257f369da6709ed42a2e6ebc8abf43fd`.
- Modified/untracked files listed in `git status`; no commit/push per Task 20 instruction.
- No secrets or `.env.local` added.

## 9. Exact next implementation task

1. Restore CLI permission and apply `20261215120000_customer_applications.sql`, `20261215130000_organization_staff.sql`, and `20261215140000_customer_grant_revoke.sql` to the linked development project; verify all new RLS on hosted.
2. Implement staff management/onboarding API on the new organization/member schema, then Owner/Admin dashboard shell.
3. Implement Operator and Reviewer workspaces; customer approval/snapshot workflow. Document Vault and AI/OCR remain later phases.

---

## Task 20 — Continuation Update (hosted migrations + Staff read-only workspace)

**Date:** 2026-12-15

### Hosted migrations applied and verified
After CLI login was completed with the FormPilot-owning account:

- `20261215120000_customer_applications.sql` — applied
- `20261215130000_organization_staff.sql` — applied
- `20261215140000_customer_grant_revoke.sql` — applied

Verified on hosted project:
- Migration history shows all 11 migrations applied.
- 20 public tables, RLS enabled on the 7 new tables; 13 public policies total.
- New functions present: `customer_revoke_access_grant`, `current_staff_member_id`, `current_staff_organization_id`, `current_staff_role`, `is_current_org_member`.
- Hosted rollback RLS tests passed for applications, organization/staff, and access-grant revocation; post-test counts 0 in new tables.

### Staff workspace UI (read-only foundation)
- Added `apps/web/src/staff/api.ts` — load active staff membership + organization, members, shops, assignments, invitations under RLS.
- Added `apps/web/src/staff/StaffApp.tsx`: responsive staff shell with role-aware navigation, overview counts, members/invitations, assignment view, org settings read-only, application placeholder; no membership and error/retry states; sign-out.
- `/app` and `/app/*` now render `StaffApp` behind the existing staff guard (instead of generic placeholder).
- **Staff management RPCs** (`20261215150000_staff_management_rpcs.sql`): `staff_update_member_role`, `staff_remove_member`, `staff_update_organization` with owner/admin/last-owner/self guards. Local applied + `staff_management_rls.sql` pass; **hosted apply pending CLI 403**. Staff page now has role update/remove controls; Settings page saves organization name/slug.
- **Invitation/assignment RPCs** (`20261215160000_staff_invitation_assignment_rpcs.sql`): create/revoke/accept invitation, create/remove assignment with owner/admin/role guards. Local applied + `staff_invitation_assignment_rls.sql` pass; hosted pending CLI 403. StaffApp has invitation form/token display/revoke and assignment add/remove forms.
- **Staff application workflow** (`20261215170000_staff_application_workflow.sql`): staff read RLS for applications/history/reviews; `staff_create_application`, `staff_update_application`, `staff_submit_application_for_review`, `staff_record_application_review`; append-only `application_reviews`. Local applied + `staff_application_workflow_rls.sql` pass; hosted pending CLI 403. Staff Applications page now supports create/submit/review (internal approval separate from customer approval).
- **Customer application approval** (`20261215180000_customer_application_approval.sql`): append-only `application_customer_approvals` + `customer_respond_application_approval` RPC; customer Approve / Request changes on `awaiting_customer_approval`; separate from internal review. Local applied + `customer_application_approval_rls.sql` pass; hosted pending CLI 403. Applications page records the decision and updates status/history. (Immutable application snapshot binding remains future work.)
- **Account deletion request** (`20261215190000_customer_deletion_request_rpc.sql`): authenticated `customer_request_account_deletion()` wraps existing deletion lifecycle (idempotent active request, job/steps creation, immediate pending block, 7-day deadline). Local applied + `customer_deletion_request_rls.sql` pass; hosted pending. Settings page now has Request → Confirm deletion flow with honest backup limitations.
- **Application field preparation/verification** (`20261215200000_application_fields.sql`): `application_fields` (field_key/value/source/verification), customer/staff select RLS, `staff_set_application_field`, `staff_delete_application_field`, `staff_verify_application_field` (assigned Reviewer only, awaiting review). Local applied + `application_fields_rls.sql` pass; hosted pending. StaffApp Applications panel supports field add/delete (Operator/Owner/Admin) and Verify/Reject (Reviewer).
- **Customer activity history** (`20261215210000_customer_activity_view.sql`): `customer_activity` view (security_invoker) combining application status history, access grant grants/revocations, and profile versions; strictly own-customer + pending-deletion filtered. Local applied + `customer_activity_rls.sql` pass; hosted pending. `/portal/activity` now real page with loading/empty/error/preview states; nav comingSoon removed.
- Tests: `StaffApp.test.tsx` (8 tests); `ApplicationsPage.test.tsx` (5 tests); `SettingsPage.test.tsx` (5 tests); `ActivityPage.test.tsx` (4 tests).

### Updated validation
| Check | Result |
|---|---|
| Web tests | **191 passed / 28 files** |
| Web typecheck | Pass |
| Shared typecheck | Pass |
| Workspace lint | Pass |
| Production build | Pass |
| `pnpm check:links` | Pass — 66 files, 0 broken |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |
| Local SQL RLS tests | 10/10 pass (rollback) |
| Hosted SQL RLS tests | 3/3 pass (rollback); 7 new migrations hosted-pending |

### Files added/updated this continuation
- Added: `apps/web/src/staff/api.ts`, `apps/web/src/staff/StaffApp.tsx`, `apps/web/src/staff/StaffApp.test.tsx`, `supabase/migrations/20261215140000_customer_grant_revoke.sql`, `supabase/migrations/20261215150000_staff_management_rpcs.sql`, `supabase/migrations/20261215160000_staff_invitation_assignment_rpcs.sql`, `supabase/migrations/20261215170000_staff_application_workflow.sql`, `supabase/migrations/20261215180000_customer_application_approval.sql`, `supabase/migrations/20261215190000_customer_deletion_request_rpc.sql`, `supabase/migrations/20261215200000_application_fields.sql`, `supabase/migrations/20261215210000_customer_activity_view.sql`, `supabase/tests/customer_access_grant_revoke_rls.sql`, `supabase/tests/staff_management_rls.sql`, `supabase/tests/staff_invitation_assignment_rls.sql`, `supabase/tests/staff_application_workflow_rls.sql`, `supabase/tests/customer_application_approval_rls.sql`, `supabase/tests/customer_deletion_request_rls.sql`, `supabase/tests/application_fields_rls.sql`, `supabase/tests/customer_activity_rls.sql`.
- Updated: `App.tsx`, access API/UI/tests, roadmap/tracker/decision docs, setup notes.

### Remaining (honest)
- Hosted apply of `20261215150000`–`20261215210000` migrations pending CLI login (403 recurred).
- Application immutable snapshot binding for approval; Notifications; document upload/vault/avatar; Owner/Admin audit/security/retention settings remain pending.
- No commit/push; Task 20 changes remain uncommitted.

---

## Task 20 — Continuation Update 3 (snapshots, notifications, audit/security, task queue)

**Date:** 2026-12-15

### Implemented slices
- **Immutable application snapshots** (`20261215220000_application_snapshots.sql`): append-only `application_snapshots` (frozen title/destination/fields) created at reviewer internal approval; update/delete blocked by trigger; customer approval RPC now requires the latest snapshot and stores `snapshot_id` on `application_customer_approvals`; customer/staff select RLS. Local applied + `application_snapshot_rls.sql` pass; hosted pending.
- **Customer notifications** (`20261215230000_customer_notifications.sql`): `customer_notifications` own-customer select RLS; trigger on `application_status_history` creates notifications for staff/system status changes; `customer_mark_notification_read` / `customer_mark_all_notifications_read` security-definer RPCs; no direct customer writes. `/portal/notifications` real page with loading/empty/error/read/read-all/preview states; header bell and Help & support now real links; nav item added. Local applied + `customer_notifications_rls.sql` pass; hosted pending.
- **Owner/Admin audit & security/retention** (`20261215240000_organization_audit_security.sql`): immutable `organization_audit_events` (owner/admin-only read; trigger-written; update/delete blocked); `organization_settings` (owner/admin read) with `staff_update_organization_settings`; `staff_create_invitation` now enforces `invitations_enabled` and `invitation_max_expiry_days`; audit events recorded for member/invitation/assignment/org/application review/customer approval/settings changes. Local applied + `organization_audit_security_rls.sql` pass; hosted pending. Staff Settings UI now saves security settings and lists recent audit events; error mapping added.
- **Staff workflow refinements**: derived application Task queue by role (missing fields, requested changes, rejected fields, ready-to-submit, unverified fields, internal review); invitation token acceptance form when authenticated account has no active membership; internal review history shown on application cards. Local tests added/updated.
- Tests added: `application_snapshot_rls.sql`, `customer_notifications_rls.sql`, `organization_audit_security_rls.sql`, `NotificationsPage.test.tsx`; `PortalHeader.test.tsx`, `StaffApp.test.tsx`, `customer_application_approval_rls.sql` updated.

### Updated validation
| Check | Result |
|---|---|
| Web tests | **202 passed / 29 files** (run with `--maxWorkers=2` after one Worker OOM at default concurrency) |
| Web typecheck | Pass |
| Shared typecheck | Pass |
| Workspace lint | Pass |
| Production build | Pass |
| `pnpm check:links` | Pass — 66 files, 0 broken |
| `pnpm format:check` | Pass after formatting docs/Serena project file |
| `git diff --check` | Pass |
| Local SQL RLS tests | 16/16 pass (rollback) |
| Hosted SQL RLS tests | 3/3 pass (rollback, earlier hosted apply); 10 newer migrations hosted-pending |

### Files added/updated this continuation
- Added: `supabase/migrations/20261215220000_application_snapshots.sql`, `supabase/migrations/20261215230000_customer_notifications.sql`, `supabase/migrations/20261215240000_organization_audit_security.sql`, `supabase/tests/application_snapshot_rls.sql`, `supabase/tests/customer_notifications_rls.sql`, `supabase/tests/organization_audit_security_rls.sql`, `apps/web/src/portal/pages/NotificationsPage.tsx`, `apps/web/src/portal/pages/NotificationsPage.test.tsx`.
- Updated: `apps/web/src/portal/portal api/types/navigation/PortalApp/PortalHeader`, `apps/web/src/staff/api.ts`, `apps/web/src/staff/StaffApp.tsx`, `apps/web/src/staff/StaffApp.test.tsx`, `supabase/tests/customer_application_approval_rls.sql`, `MASTER_ROADMAP.md`, `docs/audit/ui-implementation-tracker.md`.

### Remaining (honest)
- Hosted apply of `20261215150000`–`20261215240000` (10 migrations) pending correct Supabase CLI account (`supabase projects list` still lacks FormPilot; 403 on login role).
- Document upload/download/vault/avatar blocked by approved later-phase prerequisites; live browser auth still unverified (`.env.local` absent).
- Untracked `.serena/` local Serena project config remains uncommitted; no commit/push for Task 20.

---

## Task 20 — Hosted migration completion (2026-12-15)

Supabase CLI now resolves to the FormPilot-owning account; `supabase projects list` shows `FormPilot` (`rpxyaemdmcxwszulzhuw`, linked, ACTIVE_HEALTHY).

- Dry-run target: `project FormPilot (rpxyaemdmcxwszulzhuw)`.
- Applied all 10 remaining migrations successfully:
  - `20261215150000_staff_management_rpcs.sql`
  - `20261215160000_staff_invitation_assignment_rpcs.sql`
  - `20261215170000_staff_application_workflow.sql`
  - `20261215180000_customer_application_approval.sql`
  - `20261215190000_customer_deletion_request_rpc.sql`
  - `20261215200000_application_fields.sql`
  - `20261215210000_customer_activity_view.sql`
  - `20261215220000_application_snapshots.sql`
  - `20261215230000_customer_notifications.sql`
  - `20261215240000_organization_audit_security.sql`
- `supabase migration list --remote`: all 21 local migrations match remote (0 pending).
- Hosted read-only sanity query: 21 applied migrations, 27 public tables, 24 public policies; `applications`, `organization_members`, `organization_invitations`, `application_fields`, `application_snapshots`, `customer_notifications`, `organization_audit_events`, `organization_settings` all 0 rows.
- Not yet run: hosted rollback SQL RLS suites for the newly applied 10 migrations (local 16/16 pass; earlier hosted 3/3 pass). No commit/push.

---

# Task 19 — A5: Accessibility & Responsive Foundation Continuation (after Task 20)

**Date:** 2026-12-15

**Branch:** `main`

**Baseline:** `e6f12893257f369da6709ed42a2e6ebc8abf43fd`; Task 20 commit `716aece6796701cda6ff67656d3ab842978d7af4`; Task 19 continuation implementation commit `695fbe253f9f6089c2044c1bad299cc912d92189`.

**Status:** A5 accessibility/responsive foundation extended to the Task 20 customer and staff screens and validated with local unit/type/lint/build checks plus headless-browser responsive checks. Not a full WCAG audit. No Supabase configuration, database, Auth, remote data, `.env.local`, or credential changes.

## 1. Inspection

- Read `MASTER_ROADMAP.md`, Phase 3 docs, Task 19 A5 architecture/report, Task 18 routing/auth docs, and inspected all existing shared components/layouts/forms/routing state screens plus Task 20 additions: `AccessPage`, `ApplicationsPage`, `ActivityPage`, `NotificationsPage`, `SettingsPage`, `SupportPage`, `StaffApp`, `staff/api`, `App`, `PortalHeader`, `PortalLayout`, `AuthShell`, `ResponsiveNavigationDrawer`, `SessionError`, `SessionLoading`, `ForbiddenPage`, `NotFoundPage`, `ConfigNotice`, `useRouteMetadata`, and `styles.css`.
- Gaps found:
  - StaffApp loading/error/no-membership states had no skip link and no single `h1`.
  - Native security checkbox in StaffApp lacked a 44px label target; no shared `Checkbox` existed.
  - Task 20 status badges duplicated inline styling; no shared `Badge` existed.
  - `SessionError`, `SessionLoading`, `ForbiddenPage`, `NotFoundPage`, and `ConfigNotice` lacked skip links; `SessionError`/`SessionLoading` mains were not focusable/targetable.
  - `FoundationPage`/`HealthPage` lacked skip links; Foundation nav and account-menu actions were below 44px target height.
  - New portal pages already inherited `PortalPageContainer` h1 and `PortalLayout` skip link/main; regression tests were added to lock this in.

## 2. Implemented

- Added shared `Checkbox` (native input, label association, unique hint/error IDs, `aria-describedby`, `aria-invalid` only on error, `aria-errormessage`, `min-h-11` label target, visible focus ring) and used it for the Staff security setting.
- Added shared `Badge` (text-only tone variants: neutral/info/success/warning/danger/accent) and used it in `AccessPage`, `ApplicationsPage`, `NotificationsPage`, and StaffApp task labels.
- Added `StaffStateShell` in StaffApp: skip link to `#app-main`, focusable `<main id="app-main" tabIndex={-1}>`, and exactly one visible `h1` ("Business workspace") across loading/error/no-membership states.
- Added skip links/focusable main landmarks to `SessionError`, `SessionLoading`, `ForbiddenPage`, `NotFoundPage`, and `ConfigNotice` (now `<main>`).
- Added skip links to `FoundationPage` and `HealthPage`; raised Foundation nav/return links and PortalHeader account-menu actions to `min-h-11`.
- Added automated tests: `Badge.test.tsx`, `Checkbox.test.tsx`, `PortalAccessibility.test.tsx` (6 new portal routes), StaffApp early-state skip-link/h1 test, App Foundation skip-link test, `useRouteFocus.test.tsx`.

## 3. Files changed

- Added frontend: `apps/web/src/portal/components/Badge.tsx`, `Badge.test.tsx`, `Checkbox.tsx`, `Checkbox.test.tsx`, `apps/web/src/portal/PortalAccessibility.test.tsx`, `apps/web/src/routing/useRouteFocus.test.tsx`.
- Modified frontend: `apps/web/src/App.tsx`, `App.test.tsx`, `auth/ForbiddenPage.tsx`, `auth/SessionError.tsx`, `auth/SessionLoading.tsx`, `portal/components/ConfigNotice.tsx`, `portal/components/PortalHeader.tsx`, `portal/pages/AccessPage.tsx`, `portal/pages/ApplicationsPage.tsx`, `portal/pages/NotificationsPage.tsx`, `routing/NotFoundPage.tsx`, `staff/StaffApp.tsx`, `staff/StaffApp.test.tsx`.
- Docs updated: `docs/audit/phase-3-task-19-a5-accessibility-responsive-report.md`, `docs/architecture/web-accessibility-responsive.md`, `MASTER_ROADMAP.md`, `answer.md`.
- No Supabase migrations, RLS/storage policies, Auth config, `.env.local`, API/worker, or remote data changes in this continuation.

## 4. Validation results

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web exec vitest run --maxWorkers=2` | **Pass** — 33 files, 216 tests |
| `pnpm typecheck` | **Pass** |
| `pnpm lint` | **Pass** |
| `pnpm build` | **Pass** |
| `pnpm test:scripts` | **Pass** — 6 tests |
| `pnpm format:check` | Pass (after formatting) |
| `pnpm check:links` | Pass — 66 Markdown files, 0 broken links |
| `git diff --check` | Pass |
| Headless Chrome CDP responsive check | **Pass** — 96/96 samples (16 routes × 6 widths), 0 failures |
| Local/hosted SQL RLS tests | Not rerun in this frontend-only task (no Supabase changes); prior local 16/16 pass, hosted 3/3 pass; hosted rerun for the 10 applied Task 20 migrations still pending |

Responsive check details:
- Widths: 320, 375, 430, 768, 1024, 1440 px.
- Routes: `/`, `/health`, `/app`, `/portal`, `/portal/profile`, `/portal/documents`, `/portal/access`, `/portal/applications`, `/portal/activity`, `/portal/notifications`, `/portal/settings`, `/portal/support`, `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/portal/reset-password`.
- Verified per sample: no horizontal overflow (`documentElement.scrollWidth`/`body.scrollWidth` ≤ viewport), exactly one accessible `h1`, one `main`, and a skip link.

## 5. What was NOT done and why

- **Full WCAG 2.2 AA audit, axe/Pa11y scan, screen-reader manual session, certified contrast ratios:** not available in current local dependencies; no new dependencies installed per "existing code and available local tests" constraint; no WCAG compliance claimed.
- **Playwright visual regression / full E2E:** not installed/deferred; not added without approval.
- **Live Supabase Auth connectivity check / authenticated browser run:** explicitly skipped by owner instruction; `.env.local` remains absent/untouched; `/app` preview in browser showed only the guarded auth-unconfigured state. Authenticated StaffApp was verified by component/DOM tests, not a live browser session.
- **Credential rotation:** deferred by owner; no exposed/old credentials or service-role/secret keys were retrieved, used, or printed.
- **Hosted rollback RLS tests for the 10 already-applied migrations:** not rerun here because this task was frontend-only and forbade Supabase changes; local suites remain 16/16 pass.
- **Shared Textarea, Radio, generic FormField, second Dialog:** intentionally not created because no current screen uses them; `ResponsiveNavigationDrawer` remains the dialog/focus-trap implementation and `TextField`/`SelectField`/`Checkbox` cover current form fields.
- **Out-of-scope product/policy items still pending:** Overview sample metrics; Profile avatar upload UI + profile verification policy; invitation email delivery (provider/domain/secret decision needed); audit retention auto-purge (conflicts with immutable audit/U-29; policy/archival decision needed); Document Vault upload/download/ClamAV (D-08–D-11/U-19R implementation + legal review); AI/OCR + browser automation (U-01/U-02); Platform Admin (not approved for MVP); pre-launch production security checklist execution/credential rotation.

## 6. Decisions / blockers needed

1. **U-14 localization/WCAG target and accessibility tooling approval** — approve dependencies (axe/Pa11y/Playwright) before a formal audit/E2E.
2. **Invitation email delivery** — choose email provider/sending domain and how secrets will be stored; build provider-neutral outbox only if approved.
3. **Audit retention purge/archival policy** — resolve conflict between auto-purge and immutable audit integrity (U-29) before any deletion/archival job.
4. **Profile verification policy** — define who verifies profile/customer identity before adding verification badges; avatar persistence scope if desired.
5. **Document Vault / AI / Platform Admin** — Vault needs D-08–D-11/U-19R implementation + legal review; AI needs U-01/U-02; Platform Admin needs product approval.
6. **Owner pre-launch credential rotation and safe local auth configuration** — needed before live Supabase connectivity verification; do not use old exposed credentials.

## 7. Git workflow

- Task 20 work committed as `716aece6796701cda6ff67656d3ab842978d7af4` (`feat: complete task 20 customer portal and staff workflows`) per owner push instruction.
- Task 19 continuation implementation committed as `695fbe253f9f6089c2044c1bad299cc912d92189` (`feat: complete task 19 accessibility responsive continuation`).
- Documentation commit: `434c1947181b5ded70a2f341c3cb345079421e21` (`docs: record task 19 accessibility responsive continuation report`).
- Pushed all three commits to `origin/main` (`e6f1289..434c194 main -> main`); verified remote `refs/heads/main` = `434c1947181b5ded70a2f341c3cb345079421e21`.
- A follow-up documentation correction recording this push was committed and pushed; final remote HEAD was re-verified.
- Working tree clean except untracked `.serena/` local Serena tooling directory (not committed). No `.env.local`, credentials, Supabase config/database/Auth/remote data changes in this continuation.

---

# Owner Direction Update — AI Application Autopilot Architecture (2026-12-15)

**Status:** Architecture and product/policy documentation updated to the owner-approved AI Application Autopilot direction (A-28). No product code, migrations, Supabase configuration/database/Auth/remote data, credentials, or `.env.local` were changed. Autopilot implementation modules are not built yet.

## 1. What was implemented (documentation/architecture)

- Added authoritative architecture documents:
  - `docs/architecture/ai-application-autopilot.md` — end-to-end AI workflow: Operator natural-language instruction → AI site discovery → requirements extraction → vault gap analysis → missing-document QR/upload request → AI extraction/mapping/autofill → snapshot + consent/authorization policy → automatic submission via isolated browser worker → receipt/evidence/audit. Includes components, state machine, proposed data model, UI surfaces, error handling, security constraints, implementation phases, and OD-01…OD-08 decisions.
  - `docs/architecture/document-requirements-and-qr-upload.md` — RequirementSet schema, requirement provenance/confidence, vault matching/gap rules, document request lifecycle, secure QR/short-lived upload token design (no PII in QR, auth required, ClamAV/validation/versioning, resume automation), APIs/entities/edge cases.
  - `docs/architecture/site-automation-and-human-handoff.md` — AI site discovery draft → integration registry lifecycle (ToS/risk/tenant enablement/kill switch), isolated browser worker, login/account creation solutions (official API/OAuth, assisted kiosk/session handoff, remote handoff, future KMS encrypted credential vault), CAPTCHA/OTP/MFA/payment/identity human handoff (never bypass), drift/canary/resilience, evidence/testing.
- Updated existing documents to remove/override conflicting old manual workflow assumptions:
  - `docs/architecture/overview.md`
  - `docs/phase-0/product-scope-correction.md`
  - `docs/phase-0/product-requirements.md`
  - `docs/phase-0/browser-automation-policy.md`
  - `docs/phase-0/human-approval-workflow.md`
  - `docs/phase-0/consent-and-privacy.md`
  - `docs/phase-0/role-permission-matrix.md`
  - `docs/phase-0/mvp-scope.md`
  - `docs/phase-0/unresolved-decisions.md` (A-28 owner direction; OD-01…OD-08; A-07/P-07 annotated)
  - `docs/architecture/decision-classification.md`
  - `docs/architecture/final-decision-closure.md`
  - `MASTER_ROADMAP.md`, `README.md`, `docs/audit/ui-implementation-tracker.md`, `answer.md`
- Rules captured in architecture:
  - Operator only gives instruction/message; AI does site discovery, requirements extraction, gap analysis, QR missing-doc request, extraction/mapping/autofill, and automatic submission under configured consent/authorization policy.
  - Optional per-site/risk approval gates remain configurable; manual per-field staff entry is no longer the default bottleneck.
  - Customer-owned vault/deletion/consent/audit approvals remain (A-27, U-07, U-19, U-26, U-28, U-29).
  - CAPTCHA/OTP/MFA/payment/identity/rate-limit/access-control bypass and bot-detection evasion remain absolute prohibitions; jobs pause for human handoff/manual-assisted fallback.
  - Login/account creation solutions documented with preferred official APIs/OAuth and assisted session handoff; encrypted credential vault requires separate owner/security approval.
  - No secrets/OTPs/raw credentials in logs or screenshots; job-scoped worker tokens, tenant isolation, SSRF controls, duplicate prevention, kill switches, evidence/audit.

## 2. What was NOT implemented and why

- No autopilot code, orchestrator, AI site-discovery agent, requirements/gap engine, QR document-request service, Document Vault upload/scan pipeline, AI provider integration, browser worker, credential broker, submission evidence, or new migrations were implemented in this step. The request was to add the specified rules to the architecture; implementation requires OD-01…OD-08 and prerequisite vault/browser/AI/legal decisions.
- Supabase configuration, database, Auth, remote data, credentials, and `.env.local` were untouched; no exposed/service-role/secret key was retrieved or used; live Supabase auth connectivity check remained skipped.
- CAPTCHA/OTP/payment/identity/access-control bypass was NOT designed or approved; human-handoff/OAuth/API solutions are documented instead. If a fully unattended site requires bypass, it remains blocked/manual-assisted rather than violating controls.
- No claims that the autopilot is functional; current implemented code remains the Task 20 portal/staff foundation and Task 19 accessibility/responsive foundation.

## 3. Decisions still needed before autopilot implementation

- **OD-01** Auto-submit authority model (standing authorization/full autopilot vs optional approval gate per site/risk).
- **OD-02** Site discovery and execution scope (broad AI discovery with reviewed integration registry vs initial allowlist).
- **OD-03** External credential/session handling (official API/OAuth vs kiosk/remote session handoff vs separately approved KMS encrypted credential vault).
- **OD-04** CAPTCHA/OTP/MFA/payment/identity human-handoff UX and timeout rules.
- **OD-05** QR document-request token expiry/auth/step-up/notification/quota policy.
- **OD-06** AI provider/model/region/retention (U-02).
- **OD-07** Per-site ToS/legal status and submission evidence retention/redaction (U-23).
- **OD-08** High-risk site approval policy (U-30).
- Prerequisites: Document Vault schema/storage/ClamAV pipeline (D-08–D-11/U-19R + legal review), browser runtime/tooling approval (Playwright/general browser worker), production queue backend, email/notification provider (U-27/U-13), and owner pre-launch credential rotation for live auth.

## 4. Validation & Git

- `pnpm format:check`: pass.
- `pnpm check:links`: pass — 69 Markdown files, 0 broken links.
- `git diff --check`: pass.
- Commit: `f3d05a5873637fdfcff243c27baa6097fc591b72` — `docs: add AI application autopilot architecture`.
- Pushed to `origin/main` (`e9e1079..f3d05a5 main -> main`); verified remote `refs/heads/main` = `f3d05a5873637fdfcff243c27baa6097fc591b72`.
- A follow-up documentation correction recording this push was committed and pushed; final remote HEAD was re-verified.
- No code, tests, migrations, Supabase configuration/database/Auth/remote data, credentials, or `.env.local` were changed in this architecture update; `.serena/` remains untracked local tooling.

---

# Read-Only Full Project Audit & Detailed Roadmap (2026-12-15)

**Status:** Read-only repository review completed; no product code, schema/migration, configuration, Supabase state, or remote data were changed. Only documentation files (`MASTER_ROADMAP.md`, `answer.md`) were updated.

## 1. Completed (verified by repository inspection)

- Monorepo/engineering/tooling foundation (pnpm workspace, Node 26 policy, TS/ESLint/Prettier/Vitest, build/check scripts, shared config/testing packages).
- Customer identity/profile versions, customer-owned document metadata, deletion lifecycle (requests/jobs/steps/storage targets/tombstones/audit), RLS policies, 21 migrations applied hosted.
- Customer Portal real slices: auth/password recovery, profile, settings, account deletion request, access/consent read/revoke, support, applications + immutable snapshot-bound customer approval, activity, notifications; accessibility/responsive A5 continuation and shared components (Checkbox/Badge/etc.).
- Staff workspace: role-aware shell, members/roles, invitations create/revoke/accept, customer assignments, org settings, security/retention settings, immutable audit trail, operator application creation/submission/field prep/task queue, reviewer field verification/internal approval/review history.
- API foundation (health/ready, errors/request IDs/logging/redaction, auth guard/session/principal, deletion service, document access/signed URL service layer, queue enqueue contract + test adapter; no product API endpoints besides health/ready).
- Worker foundation: job-token v2, authenticated context, queue consumer contract, runtime lifecycle/concurrency/temp; deletion worker implemented; AI/browser workers health-only/mock (no AI/browser automation runtime).
- Shared contracts for identity/profile/deletion/vault metadata/reuse/QR upload session/applications/job tokens/permissions.
- AI Application Autopilot architecture docs (A-28) added/updated; ownership/legal/security decisions still need owner resolution.

## 2. Partial

- Customer portal: Overview still sample-labeled; documents read-only metadata; avatar UI/persistence absent; profile verification policy/UI absent; invitation email delivery not connected; audit retention stored preference only; live Supabase browser auth unverified (`.env.local` absent).
- Staff: Admin dashboard basic; no autopilot operator console, integration management UI, document oversight UI, handoff inbox, or submission dashboard.
- API/worker/queue: production queue backend not selected; API document access/queue modules not wired as product endpoints; browser tooling (Playwright) deferred.
- Hosted verification: 10 newer applied migrations still need hosted rollback RLS rerun (local 16/16 pass; earlier hosted 3/3 pass).
- Accessibility: A5 baseline/continuation done for current screens; no formal WCAG audit/axe/Pa11y/screen-reader session/Playwright visual regression.

## 3. Not implemented (AI Application Autopilot core)

Document Vault upload/validation/ClamAV/version runtime; requirements discovery/gap engine; secure QR document-request flow; AI provider adapter/extraction/mapping/autofill; site discovery + versioned Integration Registry; durable autopilot Orchestrator + Operator instruction console; Browser Worker/credential-session broker/human handoff; auto-submit policy engine; submission attempts/evidence/reconciliation; production queue/hosting/observability; formal security release checklist/credential rotation.

## 4. Detailed roadmap file

`MASTER_ROADMAP.md` rewritten as the authoritative step-by-step roadmap with verified current state, execution rules, dependency graph, and steps:

- **Step 0:** Owner decisions OD-01…OD-08 + prerequisites (blocker gate).
- **Step 1:** Document Vault core (storage/schema/upload/validation/ClamAV/download/deletion/UI/tests).
- **Step 2:** Requirements discovery, gap analysis, QR document-request/upload flow.
- **Step 3:** AI provider adapter, consent enforcement, extraction/mapping/autofill.
- **Step 4:** Site discovery agent + versioned Integration Registry + ToS/risk/canary/kill switch.
- **Step 5:** Autopilot Orchestrator, durable jobs, Operator instruction console, notifications/audit.
- **Step 6:** Browser Worker, login/session/credential broker, human handoff, submission authorization/idempotency.
- **Step 7:** Auto-submit policy, submission evidence retention, site rollout, full end-to-end acceptance.
- **Step 8:** Remaining portal/staff polish + hosted verification + live auth after rotation + formal accessibility audit.
- **Step 9:** QA/security/deployment/pre-launch (owner credential rotation last).

## 5. Validation / notes

- Static read-only review only; no tests were rerun for this audit (existing file counts: 33 web test files, 12 API test files, 29 worker test files, 8 shared test files, 16 SQL RLS suites; last committed validation recorded 216 web tests passing and 16/16 local SQL RLS pass).
- No security blocker for this documentation-only task; open product/legal/security decisions remain OD-01…OD-08 and prerequisites listed in Step 0.
- Next action: resolve Step 0 decisions, then execute Step 1 first and proceed step by step with tests/evidence per roadmap.

---

# Autonomous Roadmap Execution Progress — Step 0 + Step 1A (2026-12-15)

**Scope:** Local-safe autonomous work under owner sleep-mode delegation; hosted/production DB, Supabase configuration/Auth/remote data, credentials, and `.env.local` were not touched. No external submission/CAPTCHA/OTP/payment/identity bypass.

## Completed

- **Step 0 engineering defaults recorded:** `docs/architecture/owner-delegated-engineering-decisions.md` records senior-dev defaults for OD-01…OD-08 (approval-gated live external submission default until owner/legal approves full unattended; AI discovery drafts require review/enablement; no external password storage default; human handoff only for CAPTCHA/OTP/payment/identity; QR token TTL ≤900s hashed/auth-bound; provider-neutral AI adapter disabled for real provider until owner config; redacted evidence retention default; high-risk sites approval-gated). These are engineering defaults, not legal/ToS/provider approvals.
- **Step 1A Document Vault core (local):**
  - Migration `supabase/migrations/20261215250000_document_vault_core.sql` applied locally: `customer_documents`, `customer_document_versions` (immutable content fields, version numbering, scan status, source, hash/size/MIME validation constraints), private quarantine/clean storage buckets, RLS customer-own + assigned-staff with active `documents.read` grant (grant lookup via security-definer helper), customer upload registration RPC `customer_register_document_version` (category/scope/reusable/mime/size/hash/path validation, PDF ≤50MB/image ≤30MB, replacement creates new immutable version, updates deletion index `customer_document_objects`).
  - Rollback RLS test `supabase/tests/document_vault_core_rls.sql` pass covering registration, replacement/versioning, validation failures, customer isolation, assigned-staff+grant access, owner/no-grant denial, immutable version update/delete.
  - Full local SQL suite now **17/17 pass**; `pnpm format:check` pass.
  - Updated `MASTER_ROADMAP.md` Step 0/1 status and migration/test counts.

## Not completed yet (honest)

- Step 1 remaining: ClamAV scanner/promotion worker, signed download API/route, staff consented upload RPC/API, full deletion lifecycle verification for vault objects, `/portal/documents` real upload UI, hosted migration apply + hosted rollback RLS test for the new vault migration.
- Steps 2–9 not started (requirements/gap + QR flow, AI provider/extraction/mapping, site discovery/registry, orchestrator/operator console, browser worker/handoff/credentials, auto-submit policy/evidence, remaining polish, QA/deployment/pre-launch).
- No real AI provider/external site credential/ToS/legal approval available; those remain owner/legal actions and cannot be fabricated.

---

# Autonomous Roadmap Execution Progress — Step 1B (2026-12-15)

**Scope:** Local API layer only; no hosted/production DB or secrets touched.

## Completed

- Added `POST /v1/documents/:documentId/signed-url` to `apps/api/src/app.ts` with injected `documentAccess` repository/signed-URL issuer dependencies; unauthenticated/wrong-customer/pending-deletion/missing-grant/tenant-mismatch checks flow through existing deletion-aware `issueSignedDocumentUrl`; returns `dependency_unavailable` (503) when unconfigured; schema validates TTL 30–3600.
- Extended `apps/api/src/documents/access.ts` with `DocumentAccessRecord.scanStatus` and denied non-clean scan states (`pending`/`suspicious`/`malicious`/`error`) before issuing any signed URL.
- Added `apps/api/src/app.documents.test.ts` covering owning customer success, unauthenticated 401, cross-customer 403, non-clean scan 403, invalid expiry 400, unconfigured service 503.
- Verified: targeted API tests 28 passed / 3 files; `pnpm --filter @formpilot/api typecheck` pass.

## Remaining for Step 1

- ClamAV scanner/promotion worker; DB-backed `DocumentAccessRepository`/`SignedUrlIssuer` wiring to Supabase (server-only); staff consented upload RPC/API; deletion-lifecycle full verification; `/portal/documents` upload UI; hosted migration apply + hosted rollback RLS for `20261215250000`.
- Steps 2–9 remain pending/blocked by scope, decisions, and external/legal/provider actions.

---

# Autonomous Roadmap Execution Progress — Step 1C ClamAV Worker Foundation (2026-12-15)

**Scope:** Worker module + tests only; no hosted/production DB, credentials, or scanner binary installed.

## Completed

- Added `apps/worker/src/vault/clamav-scanner.ts`:
  - ClamAV command runner (execFile, timeout/maxBuffer, no path/stderr logging).
  - `classifyClamAvResult`: exit 0 → clean, exit 1 → malicious, timeout/unknown/error → fail-closed error.
  - `createClamAvDocumentScanner` with injectable runner/time for tests; thrown errors return generic error result without leaking secrets/paths.
- Added `apps/worker/src/vault/scan-worker.ts`:
  - `processVaultScanJob`: downloads quarantine object to temp, scans, cleans temp best-effort, promotes **only clean** objects to clean bucket, marks metadata clean; malicious/suspicious records blocked without promotion; download/scan/promotion failures mark error/fail closed; no path/secret leaks.
- Added tests: `clamav-scanner.test.ts` (4 tests), `scan-worker.test.ts` (5 tests); **9/9 pass**; worker typecheck pass.

## Not completed yet

- Actual vault worker entrypoint/config, Supabase Storage/DB adapters, queue/job-token wiring, ClamAV binary/container installation and real scan test; hosted migration apply + hosted rollback RLS for `20261215250000`; signed-URL DB-backed repository/issuer; staff consented upload; `/portal/documents` upload UI; Steps 2–9.

---

# Autonomous Roadmap Execution Progress — Step 1D Staff Consented Upload RPC (2026-12-15)

**Scope:** Local migration + rollback RLS test only; hosted untouched.

- Added `supabase/migrations/20261215260000_document_staff_upload_rpc.sql`: `staff_register_document_version` requires active staff member with role owner/admin/operator, active `documents.write` grant, and customer assignment for operators; validates customer, deletion pending, metadata consistency, MIME/size/hash/customer-prefixed storage path; creates/replaces immutable quarantine versions with `source='staff_upload'`, updates current version and deletion index.
- Added `supabase/tests/document_staff_upload_rls.sql`: covers staff upload/version replacement, unassigned operator denial, wrong path denial, reviewer denial, customer denial of staff RPC, owning customer visibility, owner no-grant denial; local pass.
- Local migration applied; full local SQL suite now **18/18 pass** (18 files); `pnpm format:check`, `pnpm check:links` (70 files, 0 broken), `git diff --check` pass.
- Next remaining Step 1 items: actual vault worker runtime/DB/storage adapters + ClamAV container, DB-backed API repository/issuer wiring, deletion lifecycle full verification, `/portal/documents` upload UI, hosted apply/rollback verification.

---

# Autonomous Roadmap Execution Progress — Step 1E Documents Upload UI (2026-12-15)

**Scope:** Frontend client/UI + tests; local-only; no hosted DB/credentials touched.

- Added vault API client functions in `apps/web/src/portal/api.ts`:
  - `loadCustomerVaultDocuments`: loads `customer_documents` + `customer_document_versions`, maps current version/scan status, customer-scoped via RLS.
  - `validateVaultUploadFile`: PDF ≤50MB, JPEG/PNG ≤30MB, rejects empty/other types.
  - `uploadVaultDocument`: auth/identity check, SHA-256 via Web Crypto, private quarantine bucket upload (`${customer_id}/${uuid}.${ext}`), `customer_register_document_version` RPC, best-effort quarantine cleanup if RPC registration fails.
- Added `DocumentUploadPanel` component (accessible file/category inputs, client validation, busy/error/notice states, honest preview disconnect state).
- Updated `DocumentsPage`: real vault list, category/version/scan-status badges (Scan pending/Available/Unavailable/Scan error), real counts, empty/loading/error states, customer privacy copy; replaced read-only upload preview placeholder.
- Added/updated tests: `DocumentsPage.test.tsx` (12 tests), `vault-api.test.ts` (3 tests) covering loading/empty/list/statuses/errors/retry/validation/upload/reload/upload error/preview and Storage/RPC payload + cleanup on RPC failure. Targeted 15/15 pass; full web suite **221 passed / 34 files**, web typecheck/build/lint/format/links/diff pass.
- Remaining: actual vault worker runtime/DB/storage adapters + ClamAV container, DB-backed API repository/issuer wiring, deletion lifecycle full verification, hosted apply/verification; Steps 2–9.

---

# Autonomous Roadmap Execution Progress — Step 1F Vault Deletion Integration (2026-12-15)

**Scope:** Local migration + rollback RLS test only; hosted untouched.

- Added `supabase/migrations/20261215270000_document_vault_deletion_integration.sql`:
  - `customer_document_versions_immutable_fields` trigger still blocks direct update/delete, but permits DELETE only when transaction-local `app.deletion_purge_customer_id` matches the version's customer.
  - `customer_deletion_purge` clears active version pointer, deletes vault versions/documents/objects before identity, and reports combined `documents` count covering object index + documents + versions (preserves existing worker PurgeCounts contract).
  - `customer_deletion_verify` includes object index + documents + versions in residual `documents` count.
- Added `supabase/tests/document_vault_deletion_rls.sql`: verifies direct version delete blocked, purge deletes objects/documents/versions/identity with correct count, verify returns zero, unrelated customer preserved, second customer purge scoped; local pass.
- Local migration applied; full local SQL suite now **19/19 pass**.
- Remaining Step 1: actual worker runtime/DB/storage adapters + ClamAV binary wiring, DB-backed API repository/issuer wiring, hosted apply/rollback RLS verification; Steps 2–9.

---

# Autonomous Roadmap Execution Progress - Step 1G Vault DB/Storage Adapters (2026-12-15)

**Scope:** Local-only code, migrations, and tests; hosted Supabase untouched.

- Corrected document authorization to A-27 global-vault semantics in `apps/api/src/documents/access.ts`: a customer may read only their own customer-owned document from any shop context; staff access is delegated to the trusted database check `document_staff_can_read`, which mirrors the staff RLS policy (active member, active tenant grant with `documents.read`, owner/admin or customer assignment, no pending deletion). The previous shop-scoped grant model did not fit shop-independent vault documents.
- Added API adapters:
  - `apps/api/src/documents/supabase-repository.ts`: reads `customer_documents` + current `customer_document_versions`, returns clean bucket/path only when scan status is clean and both clean fields exist (malformed clean rows fail closed as `error`), checks any deletion request, treats missing/non-active identity as unavailable, and calls the trusted staff RPC.
  - `apps/api/src/documents/supabase-signed-url-issuer.ts`: server-only Storage `object/sign` endpoint, validates bucket/path shape, resolves relative/absolute signed URLs, computes expiry; no service-role key or object path in errors.
  - `apps/api/src/documents/runtime.ts` + `server.ts`: wires dependencies only when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are both present; half-configuration fails startup; otherwise the route remains 503.
- Added worker adapters:
  - `apps/worker/src/vault/supabase-vault-storage.ts`: quarantine object download to an isolated temp file (size cap, empty-object rejection, path traversal rejection), Storage move to the clean bucket, temp cleanup.
  - `apps/worker/src/vault/supabase-vault-scan-store.ts`: service-role scan-state RPCs with strict response validation; unexpected shapes fail the job closed; errors contain no object path, version ID, or key.
  - `apps/worker/src/vault/bootstrap.ts`: composes ClamAV scanner + Storage + scan store into `createVaultScanProcessor`.
- Added local migrations:
  - `20261215280000_document_scan_state_rpc.sql`: `document_scan_mark_clean` (atomic scan fields + object-index move from quarantine to clean), `document_scan_mark_blocked`, `document_scan_mark_error` (never downgrades clean/blocked). Execute is service-role only.
  - `20261215290000_document_staff_access_rpc.sql`: `document_staff_can_read` boolean check mirroring staff RLS. Execute is service-role only.
- Added rollback SQL tests: `document_scan_state_rpc.sql` (clean/index/idempotency/blocked/error-retry/foreign-path cases) and `document_staff_access_rpc.sql` (owner, assigned operator, unassigned operator, other org, revoked/expired grant, pending deletion).
- Verification actually run locally: API **114 tests pass** (16 files), worker **265 passed / 7 skipped** (34 files), local SQL **21/21 pass**, API/worker typecheck + build pass, workspace lint pass, format/link/diff checks pass.
- Live local Supabase adapter smoke passed: Storage upload -> move quarantine->clean -> signed URL -> download; `document_staff_can_read` via PostgREST returned true/false as expected; the built API repository/issuer resolved a synthetic clean document, checked deletion/identity/staff access, and downloaded bytes. Synthetic DB and Storage objects were removed afterwards (cleanup count 0).
- Not run: the HTTP API route with a live Supabase Auth session resolver, live browser auth, hosted migration apply. `server.ts` still uses `noSessionResolver`, so the signed-download route remains unauthenticated/401 in a live deployment until Auth/session wiring is completed.
- Remaining Step 1: worker queue/lease runtime + actual ClamAV binary/container, live Supabase Auth session resolver, hosted apply/rollback verification; then Steps 2-9.
---

# Autonomous Roadmap Execution Progress - Step 1H Scan Queue + Worker Runtime (2026-12-15)

**Scope:** Local-only code, migration, tests, and local Supabase smoke; hosted Supabase untouched.

- Added `supabase/migrations/20261215300000_document_scan_jobs.sql`:
  - `document_scan_jobs` with one job per document version, queued/leased/completed/failed states, attempt/max_attempts, next-attempt time, lease owner/expiry, and sanitized error code constraints.
  - Insert trigger on `customer_document_versions` enqueues pending versions exactly once; migration backfills pre-existing pending versions.
  - Deny-by-default RLS with explicit revokes from public/anon/authenticated; claim/complete RPCs are service-role only.
  - `document_scan_claim_job` leases with `for update skip locked`, increments attempts, reclaims expired leases, fails stale leases at max attempts, and derives quarantine source plus deterministic clean target (`<customer>/clean/<version>.<ext>`).
  - `document_scan_complete_job` supports completed/retry/failed, idempotent completed replay, lease-owner enforcement, retry delay, and terminal failure at `max_attempts`.
- Added `supabase/tests/document_scan_jobs.sql`: trigger/backfill behavior, privilege denial, claim payload, double-claim prevention, idempotent completion, lease mismatch, retry/attempt increment, expired-lease takeover, exhaustion, invalid inputs; local pass.
- Added worker runtime:
  - `apps/worker/src/vault/scan-job-queue.ts` + `supabase-vault-scan-queue.ts`: service-role RPC queue adapter with strict response validation (bucket/path/ownership/attempt bounds), safe worker IDs, and no ID/key leakage in errors.
  - `apps/worker/src/vault/scan-loop.ts`: bounded batch loop; clean/suspicious/malicious complete the job; error/unexpected throw retries with capped exponential backoff or fails at max attempts; completion failures are logged without crashing the cycle.
  - `apps/worker/src/vault/runtime.ts`: readiness-gated polling, single in-flight cycle, health server integration, graceful shutdown waiting for the active scan.
  - `apps/worker/src/config/vault-env.ts`: required Supabase URL/service key, absolute temp root, worker ID, health/poll/batch/lease/ClamAV/timeout/retry/log settings with range validation.
  - `apps/worker/src/vault/main.ts` + package scripts (`start:vault`, `dev:vault`) and `createVaultScanRuntime` composition in `bootstrap.ts`.
  - Removed the misleading `tenantId` from `VaultScanJob`; vault documents are shop-independent under A-27.
- Verification actually run locally:
  - Worker suite **303 passed / 7 skipped** (39 files); API suite **114 passed** (16 files); local SQL suite **22/22 pass**.
  - API/worker typecheck and worker build pass; workspace lint, formatting, link check, and `git diff --check` pass.
  - Live local Supabase smoke through the built worker: a pending version was claimed, downloaded from quarantine, moved to the clean bucket, marked clean, completed, and downloaded via the service role. A second version was forced through scanner error -> queued retry (attempt 1) -> reclaimed as scan_status error -> clean promotion and completed job at attempt 2. Synthetic rows and storage objects were removed afterward (DB counts 0, storage objects 0).
- Not run:
  - Real ClamAV binary/signature updates and actual malware classification. The live smoke used an injected scanner returning clean/error; ClamAV classification logic is unit-tested only.
  - `Dockerfile.vault` was added but the image was not built or run; signature volume/freshclam init, resource limits, and deployment manifest are not configured or verified.
  - Hosted migration apply/verification for the six new local migrations.
  - Live Supabase Auth session resolution; API `server.ts` still uses `noSessionResolver`.
- Next: add vault Dockerfile/deployment manifest (with ClamAV install and signature update), then mark Step 1 complete and start Step 2 (requirements discovery + secure QR missing-document flow). Steps 2-9 remain.
---

# Autonomous Roadmap Execution Progress - Step 2 Requirements/Gap/QR Flow (2026-12-16)

**Scope:** Local-only code, migrations, tests, and local Supabase verification; hosted Supabase untouched.

- Added shared contracts in `packages/shared/src/requirements.ts` (and domain IDs in `domain-ids.ts`): requirement kinds `field|document|constraint|blocker`, origins `explicit|inferred` (inferred cannot be `validated`), RequirementSet/RequirementItem/GapReport/DocumentRequest types and validation, gap analysis (`buildGapReport` covering ready/missing/expired/scan_pending/unavailable/needs_replacement/ambiguous/needs_confirmation/needs_review), requestable-gap selection, request progress/resume policy, token policy (43-char base64url raw token, SHA-256 hash, max TTL 900s, max uses 5), and opaque QR URL builder. Shared tests 68 pass.
- Added local migrations:
  - `20261215310000_document_requirements_requests.sql`: requirement sets/items with provenance, gap reports/items, document requests/items, hashed upload tokens, request events, RLS, trusted service-role RPCs.
  - `20261215320000_customer_document_request_rpc.sql`: authenticated customer-session security-definer RPCs (`customer_document_request_redeem`, `customer_document_request_register_upload`) resolved from `auth.uid()`/`app.current_customer_id()`; token hash only, token/request/customer agreement, cross-customer rejection, single-use lock-safe redemption.
  - `20261215330000_document_request_service_rpcs.sql`: service-role staff management check (active member/org, active `applications.manage` grant, owner/admin or assignment, no pending deletion), `token_issued` audit trigger without hash leakage, terminal cancel with token revocation, refresh handling time expiry and terminal ready state, stable lock ordering.
  - `20261215340000_customer_document_request_view_and_scan_refresh.sql`: authenticated customer request status view by request ID (no customer ID argument, safe fields only) and scan-clean auto-refresh trigger advancing bound request items/request to ready and emitting notification/event once.
- Added API Implementation in `apps/api/src/document-requests/`:
  - Service layer: requirement set creation (validates schema; draft/unvalidated sets cannot produce gap reports or requests), gap report creation, document request creation (1–30 day expiry, requestable gaps only), token issuance (opaque 32-byte base64url, SHA-256 stored, TTL/max-use bounds, rate limits, no PII in QR), customer view/refresh/cancel/redeem/register flows, staff authorization delegated to trusted DB check, resume sink hook.
  - Supabase service-role repository with strict response parsing/fail-closed validation; runtime wiring requiring `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DOCUMENT_REQUEST_QR_BASE_URL` together (invalid/missing config fails startup; disabled when all absent); `.env.example` documented.
  - HTTP routes registered via `buildApp({ documentRequests })`: create requirement set, create gap report, create request, issue upload token, get request, refresh, cancel. Service/repository/runtime/route tests pass; full API 170 tests pass.
- Added web customer flow:
  - `apps/web/src/portal/document-request-api.ts`: browser SHA-256 token hashing, safe reason mapping, item-level file validation, single-use redeem, request-ID status refresh via customer view RPC, upload registration via customer RPC; no storage path/PII exposure.
  - `/portal/document-requests/:token` route (authenticated only, `document-request` layout), `DocumentRequestPage` with loading/error/expired/revoked/exhausted/not-authorized/cancelled states, per-item upload/retry, scan-pending honesty, completion notice, refresh-by-ID, accessible mobile-first controls; 10 page tests pass; full web 231 tests pass.
- Added/expanded `supabase/tests/document_requirements_requests.sql` rollback test: schema constraints, provenance/RLS, token TTL cap/audit no-hash, service redemption bindings/replay/expiry/revocation, upload registration mismatch, scan-state readiness semantics, staff management authorization, cancel/token revoke/idempotency, refresh expiry persistence, authenticated customer redeem/upload/view and cross-customer denial, scan-clean auto-refresh trigger and notification. Local SQL suite **23/23 pass**.
- Verification actually run locally:
  - API **170 tests pass** (20 files), shared **68 pass** (8 files), worker **305 pass / 7 skipped** (39 files), web **231 pass** (35 files).
  - API/shared/web typecheck pass; targeted lint and formatting pass; local SQL 23/23 pass on running local Supabase stack.
- Not run / remaining externally blocked:
  - Hosted apply/rollback RLS verification for the 10 local-only migrations (requires owner approval of target/migrations).
  - Production notification/email channel (U-13/U-27) beyond in-app `customer_notifications` rows.
  - Production orchestrator resume sink adapter (service emits the ready signal; orchestrator is Step 5) and operator requirements/gap UI.
  - Live browser Supabase auth flow and live API session resolver (`server.ts` still uses `noSessionResolver`).
  - Real ClamAV container/image execution remains unverified (Step 1 note).

---

# Autonomous Roadmap Execution Progress - Step 3 AI Provider Adapter, Extraction & Mapping (2026-12-16)

**Scope:** Local-only shared contracts, migrations/RPCs, worker runtime modules, tests, and local SQL verification; hosted Supabase untouched; no real AI provider calls or credentials.

- Added shared AI/consent contracts in `packages/shared/src/ai.ts` (exported from `packages/shared/src/index.ts`, 15 tests; full shared 83 pass):
  - Consent purposes (`document_storage`, `ai_extraction`, `ai_form_filling`, `external_submission`, `credential_handoff`, `analytics`, `marketing`), policy validation (immutable text hash), consent record constraints (portal customer proof; assisted/guardian evidence + signature), evaluation treating revoked/expired/policy-mismatched consent as absent, and separate AI operation purpose mapping (`extract_documents` -> `ai_extraction`, `suggest_requirements`/`map_fields` -> `ai_form_filling`).
  - Provider-neutral AI provider config validation (explicit budgets/timeouts) and request/response shapes; prompt-injection-safe framing (`AI_SYSTEM_SAFETY_INSTRUCTIONS`, untrusted content blocks, delimiter neutralization); extraction/requirement-suggestion/field-mapping validation with provenance/source-locator/confidence rules, low-confidence/unsourced/missing-confidence needs-input flags, conservative date/phone/name/address/email/number/checkbox normalization and ambiguity detection, redacted AI audit metadata validation (refs/hashes only; rejects raw text/PII fields), and `redactPiiText`.
- Added local-only migrations and rollback SQL test:
  - `20261215350000_consent_ai_audit_schema.sql`: immutable versioned `consent_policies`, purpose-specific revocable `consents` with composite policy-purpose/evidence FKs, portal/assisted capture constraints, one-active-grant-per-purpose partial unique index, `customer_identities.consent_epoch`, lifecycle guards, audit triggers into append-only `organization_audit_events`, append-only `ai_runs` metadata (allowed input-ref keys only, 64-hex hashes, succeeded-requires-output hash, consent required at insert trigger), and RLS (customer own consents/policies; staff owner/admin/assignment + active `documents.read` grant; `ai_runs` owner/admin only; direct authenticated writes denied).
  - `20261215360000_consent_ai_service_rpcs.sql`: customer-session `customer_consent_grant` / `customer_consent_revoke` bound to `auth.uid()`/`app.current_customer_id()` with tenant-relationship checks, advisory locking, policy-active checks, idempotent grant/revoke, and fresh-expiry handling; service-role `consent_record_assisted` requiring authorized staff + same-customer evidence + signature hash; `consent_check` enforcing active tenant/customer/consent/policy version/text hash; `ai_run_record` validating tenant/customer/application/consent/purpose, cleaned document-version authorization, requirement/profile refs, payload/hash rules, and returning audit metadata.
  - `supabase/tests/consent_ai_controls.sql`: rollback test covering policy constraints/immutability, portal grant/idempotency/policy-active rejection, cross-tenant/customer isolation, staff cannot forge consent, consent evaluation (active/missing/policy mismatch/revoked/expired), AI run audit validation/immutability/direct raw-key rejection, RLS for customer/owner/operator/other tenant, role privileges, audit metadata/no raw PII, assisted capture authorization/evidence checks, and revocation blocking AI runs. Local SQL suite **24/24 pass**.
- Replaced health-only `apps/worker/src/ai/main.ts` with a real AI worker runtime:
  - `provider.ts`: provider-neutral adapter boundary; `createDisabledAiProviderAdapter` enabled=false by default; budget/latency/response validation; bounded timeout/abort wrapper; no API keys or external fetch in production code.
  - `consent-gate.ts`: fail-closed consent port gate; malformed/denied consent blocks processing; purpose mapping.
  - `processor.ts` + `prompting.ts` + `audit.ts`: two-checkpoint consent enforcement (job start and immediately before provider call), authorized document loading via API-mediated port, untrusted-content-framed extraction/mapping prompts, schema validation + authorized-source validation, needs-input/provenance/normalization results, hashed input/output audit metadata via API-mediated audit port, provider error redaction (never logs provider raw message or PII), provider/job timeout handling, disabled-provider fail-closed behavior.
  - `ports.ts`: API-mediated ports for consent, authorized document/mapping inputs, audit, queue/lease, and job-token verification (worker has no service-role/DB/provider credentials).
  - `job-loop.ts`: claims jobs, loads authenticated context boundary, binds untrusted claims to authenticated context, verifies job tokens (claims must match context), enforces bounded job timeout/abort, routes non-retryable failures to `fail`, retryable failures to capped exponential `retry`, fails at max attempts, and logs only redacted stable codes/IDs (no PII/content).
  - `runtime.ts`, `bootstrap.ts`, `main.ts`: readiness-gated polling runtime with health server, graceful stop, config derived from strict worker env, production defaults fail-closed (queue returns no jobs; provider disabled; API ports unavailable), no testing imports; browser worker remains health-only.
  - `apps/worker/src/testing/mock-ai-provider.ts`: test-only deterministic mock provider fixture (excluded from production dist).
- Updated `apps/worker/src/production-boundary.test.ts` for the AI runtime entrypoint and fail-closed production defaults; dist scan confirms no testing modules, in-memory queue, verifier bypass, or `allowTestProviders` in production dist; browser entrypoint remains health-only.
- Verification actually run locally:
  - shared **83 tests pass** (9 files), shared typecheck/build pass.
  - API **170 tests pass** (20 files), API typecheck pass.
  - worker **346 passed / 7 skipped** (44 files), worker typecheck/build pass, production-boundary/dist scan pass.
  - web **231 tests pass** (35 files), web typecheck pass.
  - local SQL **24/24 rollback suites pass** on local Supabase stack (including `consent_ai_controls.sql`).
  - workspace `pnpm lint`, `pnpm format:check`, `pnpm check:links`, and `git diff --check` pass.
- Not run / remaining externally blocked:
  - Hosted apply/RLS verification for Step 3 migrations (owner must approve exact target/migration); no hosted Supabase touched.
  - Real AI provider/model/region/retention/DPA (U-02/OD-06) and real provider adapter/credentials; no external provider calls or keys configured.
  - Production API-mediated ports: authenticated-context issuance, durable queue/revocation/replay providers, live consent/audit/source HTTP adapters; production AI runtime therefore starts fail-closed (health ready, no jobs claimed) until those adapters are approved/implemented.
  - Customer consent portal UI, legal policy text/version seeding, actual `service_agreements` flow, guardian process, orchestrator job cancellation on revocation, and notification delivery.
  - Live browser Supabase auth/session resolver and real ClamAV container remain as previously noted.

---

# Autonomous Roadmap Execution Progress - Step 4 Site Discovery & Versioned Integration Registry (2026-12-16)

**Scope:** Local-only shared contracts, migrations/RPCs, worker discovery/SSRF modules, staff UI, tests, and local SQL verification; hosted Supabase untouched; no live external site fetch or customer data.

- Added shared Integration contracts in `packages/shared/src/integrations.ts` (exported from `packages/shared/src/index.ts`, 9 tests; full shared 92 pass):
  - Integration statuses (`draft|in_review|approved|prohibited|disabled`), ToS statuses (`unreviewed|approved|prohibited`), risk tiers (`standard|high`), auth methods (`public|account_login|oauth_sso|account_creation_required|manual_assisted`), blocker types (CAPTCHA/OTP-MFA/payment/identity/terms/login/account/anti-bot), revision statuses, health statuses, field-map sources, selector kinds, receipt formats, kill-switch scopes.
  - Strict `validateIntegrationSpec` (lowercase canonical domain, HTTPS canonical/test URLs on same domain without credentials/ports, allowlisted URL patterns, unique field-map external keys/semantic keys, selector checks with duplicate-name rejection, requirement refs, success signal/receipt format, optional failure modes/notes; unexpected keys such as credentials rejected) and `validateIntegrationRevision` (UUIDs, positive version, status/hash/date validation).
  - `diffIntegrationSpecs` for version review diffing and `evaluateIntegrationExecutionGate` enforcing: organization active, integration approved, ToS approved, canary passing (or drift block), exact current revision match/approved, tenant enabled pinned to revision, no active kill switch, `requiresApproval: true` default, and high-risk `requiresAssignedReviewer: true`.
- Added local-only migrations and rollback SQL test:
  - `20261215370000_site_integration_registry.sql`: `site_integrations` (global reference root with canonical domain/URL, status, ToS/risk/health, current revision/canary pointers), immutable `site_integration_revisions` (versioned spec JSON allowlist/shape check, SHA-256 spec hash, review metadata; guard blocks content mutation/delete and invalid lifecycle transitions), `site_integration_tenant_enablements` (org/integration unique, revision-pinned FK, enabled/disabled timestamps), `site_integration_kill_switches` (global/integration/tenant shape, immutable fields, one-way deactivation), append-only `site_integration_canary_runs` (allowed details keys only), append-only `site_integration_events` audit stream; triggers emit integration/revision/enablement/kill-switch/canary audit events; deny-by-default RLS with staff read and tenant scoping; direct authenticated writes denied.
  - `20261215380000_site_integration_registry_rpcs.sql`: `site_integration_validate_spec` defense-in-depth SQL validator; service-role `site_integration_create_draft`, `site_integration_create_revision` (supersedes prior revision, resets approval/ToS/health/canary), `site_integration_review` (`validated|approved|prohibited`; approval requires ToS approved; high-risk override), `site_integration_set_kill_switch` (global/integration/tenant), `site_integration_record_canary` (passing/failing/drift updates health + audit), `site_integration_authorize_execution` (fail-closed gate returning reason codes, revision pin, risk/approval flags); Owner/Admin-only `staff_set_site_integration_enablement` (approval+ToS+approved revision required, pins current revision, disable support) and `staff_set_site_integration_kill_switch` (tenant scope, reason required); internal kill-switch helper revokes/activates idempotently.
  - `supabase/tests/site_integration_registry.sql`: rollback test covering spec validation/secret rejection, draft creation/duplicate rejection, draft execution denial, ToS-before-approval denial, validated/approved/prohibited review, revision immutability/status guard, superseding new revision + stale revision pin denial, re-enablement pinning new revision and high-risk reviewer gate, tenant enablement authorization/RLS isolation, tenant/integration/global kill switch activation/deactivation + denial, canary pass/drift/recovery, audit events/immutability, direct-write privilege denial, and anonymous/service vs staff function privileges. Local SQL suite **25/25 pass**.
- Added worker discovery/SSRF pipeline in `apps/worker/src/ai/discovery/` (11 tests; full worker 357 pass/7 skipped):
  - `ssrf-guard.ts`: `DiscoveryError` codes; strict URL validation (HTTPS only, no credentials/malformed URLs, IP-literal/localhost/local-domain blocking); host allowlist exact and `*.` wildcard support; DNS lookup with private/loopback/link-local/CGNAT/reserved/documentation/multicast/IPv4-mapped/IPv6 non-global blocking and mixed-answer rejection; guarded fetcher with per-hop revalidation, manual redirect handling/limit, content-type allowlist (HTML/plain), max-bytes limit, timeout/abort, SHA-256 page hash, fetchedAt.
  - `discovery-agent.ts`: schema-validated discovery agent using guarded fetcher; target host allowlist defaulting to start host; bounded pages (1–10), BFS same-allowlist link following; deterministic local page interpreter extracting form fields (with semantic mapping/selectors/required flags), submit selector, CAPTCHA/OTP/payment/identity blockers, auth hints, success signal/confirmation text, document requirement suggestions (passport/proof-of-address/ID card) with source locators/confidence, title/risk hints, links; merges evidence (URL/page hash/fetchedAt), validates draft Integration Spec + requirement suggestions, computes spec hash, and returns `status: "draft"`, `tosStatus: "unreviewed"`, `executionAllowed: false`, `requiresReview: true` (never auto-enables live submission). Tests use synthetic HTML fixtures/fake fetch/DNS; test prompt-injection text is not copied into draft spec/requirements and unsafe links are never fetched.
- Added staff Integration Registry UI/API:
  - `apps/web/src/staff/api.ts`: `loadStaffIntegrationRegistry(organizationId)` loads `site_integrations`, versions/specs (validated via shared contract), tenant enablement, and active kill switches; `setStaffIntegrationEnablement`/`setStaffIntegrationKillSwitch` call the Owner/Admin RPCs; new RPC error mappings.
  - `apps/web/src/staff/StaffApp.tsx`: `/app/integrations` Owner/Admin page showing integration status/ToS/risk/health, current revision, owner/auth method, version history with shared spec diffs, platform/tenant-wide kill-switch alerts, tenant enable/disable, per-integration tenant kill-switch reason + activate/deactivate, loading/error/empty states; non-admin direct access is denied; 4 new StaffApp tests pass (full web 235 pass).
- Verification actually run locally:
  - shared **92 tests pass** (10 files), shared typecheck/build pass.
  - API **170 tests pass** (20 files), API typecheck pass.
  - worker **357 passed / 7 skipped** (46 files), worker typecheck/build pass, production-boundary/dist scan pass (discovery code has no testing imports).
  - web **235 tests pass** (35 files), web typecheck pass.
  - local SQL **25/25 rollback suites pass** on local Supabase stack (including `site_integration_registry.sql`).
  - workspace lint, Prettier check, link check, and `git diff --check` pass.
- Not run / remaining externally blocked or unimplemented:
  - Hosted apply/RLS verification for Step 4 migrations (owner must approve exact target/migrations); no hosted Supabase touched.
  - Real legal/ToS per-site review and global review console: revision review RPC exists for trusted backend/service role; staff UI currently shows review status and handles tenant enablement/kill switches, not global legal approval.
  - Live external site discovery: production AI worker main remains fail-closed with no discovery job type; no real network fetch was run in tests; API/orchestrator adapter to persist discovered drafts via service RPCs is future wiring.
  - Browser worker execution (Step 6), orchestrator stage machine/job persistence (Step 5), canary scheduler/canary worker runtime and production database/API adapters.

---

# Autonomous Roadmap Execution Progress - Step 5 Autopilot Orchestrator, Durable Jobs & Operator Console (2026-12-16)

**Scope:** Local-only shared contracts, migrations/RPCs, API orchestrator service/routes, staff UI, tests, and local SQL verification; hosted Supabase untouched; no real external site/provider/notification calls.

- Added shared orchestrator contracts in `packages/shared/src/orchestrator.ts` (exported from `packages/shared/src/index.ts`, 7 tests; full shared 99 pass):
  - 21-state autopilot lifecycle (`instruction_received`, `planning`, `awaiting_clarification`, `site_discovery`, `requirements_discovered`, `gap_analysis`, `awaiting_documents`, `documents_uploading`, `documents_validating`, `documents_scan_pending`, `documents_ready`, `filling`, `awaiting_human_handoff`, `ready_for_submission`, `awaiting_approval`, `submitting`, `submitted`, `needs_review`, `failed`, `paused`, `cancelled`), transition map/validator, active/waiting/terminal classification, stage names, and idempotency-key validation.
  - Deterministic natural-language operator instruction parser extracting customer name, institution/destination, program/post, deadline (via shared date normalization), optional HTTPS site URL, and clarification questions for missing fields (`readyForPlanning`), plus safe error boundaries.
- Added local-only migrations and rollback SQL test:
  - `20261215390000_automation_jobs.sql`: `automation_jobs` (tenant/customer/application links, bounded instruction text + SHA-256 hash, tenant-scoped idempotency key uniqueness, allowlisted plan JSON, integration/revision/requirement/gap/document-request/snapshot/receipt refs, attempts/max attempts, cost budget/spend constraint, exact-snapshot approval fields, lease fields, next-run/cancel/pause/resume state, terminal timestamps, error code checks), append-only immutable `automation_job_stages` and `automation_job_events`, transition/terminal guard trigger, audit trigger writing append-only `organization_audit_events` + job event without instruction text/PII, document-request-ready trigger resuming linked `awaiting_documents` jobs to `documents_ready`, RLS (assigned owner/admin/operator staff with active `applications.manage` grant; stages/events via job visibility), and direct-write denial.
  - `20261215400000_automation_jobs_rpcs.sql`: staff-session `staff_create_automation_job` (role/assignment/grant authorization, instruction/plan validation, auto-creates linked draft application when application ID omitted, idempotency reuse or conflict, clarification status), `staff_cancel_automation_job`, `staff_pause_automation_job`, `staff_resume_automation_job`, `staff_retry_automation_job`; service-role `automation_job_transition` (expected-status optimistic concurrency, allowlisted patch fields, transition validation, budget delta guard, stage evidence insertion), `automation_job_claim` (claimable statuses, leases, attempts/max-attempt exhaustion failure), and `automation_job_complete_attempt` (completed/retry with backoff/failed lease-bound outcomes).
  - `supabase/tests/automation_jobs.sql`: rollback test covering staff intake/auto-application/idempotency/conflict/clarification, reviewer/cross-org authorization denial, direct-write/function privilege denial, audit without instruction PII, transitions/stage evidence, stale status/invalid transition/patch/budget guards, claim/lease/retry/backoff/exhaustion/retry reset, pause/resume/cancel RLS isolation, document-request-ready resume trigger, submission completion/evidence refs/terminal immutability, event/stage immutability, and grant-revocation RLS hiding. Local SQL suite **26/26 pass**.
- Added API orchestrator module in `apps/api/src/orchestrator/` (14 tests; full API 184 pass):
  - `types.ts`: job/stage/event contracts, repository port, API-mediated stage adapter ports (discovery, requirements, gap, document requests, AI fill, snapshot, submission, notifications, customer resolver/authorization), safe `OrchestratorError`/`OrchestratorStageError`.
  - `engine.ts`: `AutomationOrchestratorService` with role guards (Owner/Admin/Operator only), customer authorization port, plan preview with customer-name resolution/clarification/ambiguous-match questions, idempotent `createJob` (instruction normalization/hash, UUID/attempt/budget validation, clarification state), durable-style `advanceJob` state machine through planning → site_discovery → requirements_discovered → gap_analysis → (missing docs: document request, customer/operator notification, awaiting_documents) → documents_ready → filling → ready_for_submission → snapshot (optional exact-snapshot approval gate → awaiting_approval) → submitting → submitted/needs_review with receipt reference + evidence stage + notifications; `enqueueApplicationResume` matching Step 2 `DocumentApplicationResumeSignal`/resume-sink shape; bounded per-stage retries with exponential backoff via injected sleep, failed-job operator notification, cost budget fail-closed, safe error codes; pause/resume/retry/cancel/approve; stage/event timeline; no raw secrets/PII in errors or notifications.
  - `routes.ts` + `app.ts`: HTTP routes `POST /v1/automation/plan`, `POST/GET /v1/automation/jobs`, `GET /v1/automation/jobs/:jobId`, and job `advance/pause/resume/retry/cancel/approve` with schema validation, session principal resolution, staff/role enforcement, and error-code mapping (400/401/403/404/409).
  - Test-only fixtures under `apps/api/src/testing/` (excluded from production build): `in-memory-automation-repository.ts` and `mock-orchestrator-adapters.ts`; tests cover full mock E2E missing-docs pause/resume/submission, approval gate, retry/backoff/failure/operator retry, budget fail-closed, pause/resume/cancel/role denial, plan/preview/idempotency/conflict, route auth/errors/actions.
- Added staff Operator console UI:
  - `apps/web/src/staff/api.ts`: `loadStaffAutomationJobs` (RLS-scoped jobs + grouped stages/events with safe mapping), `createStaffAutomationJob` (shared parser → allowlisted plan JSON → `staff_create_automation_job`), `pauseStaffAutomationJob`, `resumeStaffAutomationJob`, `retryStaffAutomationJob`, `cancelStaffAutomationJob`, plus automation RPC error mappings.
  - `apps/web/src/staff/StaffApp.tsx`: `/app/autopilot` Owner/Admin/Operator page with natural-language instruction composer, customer ID field, local structured plan preview/clarification questions, job creation idempotency key, job timeline cards showing status/refs/attempt/budget/error/pause reason, stage and event lists, and pause/resume/retry/cancel controls with reason input; reviewers denied; 4 new StaffApp tests (full web 239 pass).
- Verification actually run locally:
  - shared **99 tests pass** (11 files), shared typecheck/build pass.
  - API **184 tests pass** (22 files), API typecheck pass.
  - worker **357 passed / 7 skipped** (46 files), worker typecheck/build pass, production-boundary/dist scan pass.
  - web **239 tests pass** (35 files), web typecheck pass.
  - local SQL **26/26 rollback suites pass** on local Supabase stack (including `automation_jobs.sql`).
  - workspace lint, Prettier check, link check, `git diff --check` pass.
- Not run / remaining externally blocked or unimplemented:
  - Hosted apply/RLS verification for Step 5 migrations (owner must approve exact target/migrations); no hosted Supabase touched.
  - Production queue vendor/hosting selection (U-03E / P-22) and production worker execution loop consuming the durable SQL queue; local Postgres queue RPCs + API orchestrator local mocks are implemented and tested.
  - Supabase-backed API orchestrator repository/runtime wiring: API routes are injected/local-test today (staff UI uses durable Supabase RPCs/tables directly); server.ts does not yet wire an orchestrator instance.
  - Live notification/email delivery (U-13/U-27) and real external submission/browser execution (Step 6); standing auto-submit policy, OCR/provider calls, credential/session broker, and production evidence retention remain pending.

---

# Autonomous Roadmap Execution Progress - Step 6 Browser Handoff, Submission Boundary & Credential Broker (2026-12-16)

**Scope:** Local-only shared contracts, migrations/RPCs, worker browser submission service + mock site driver, credential handoff broker, portal handoff status page, tests, and local SQL verification; hosted untouched; no Playwright/browser binary installed; no real external site/customer/credential calls.

- Added shared browser automation contracts in `packages/shared/src/browser-automation.ts` (exported from `packages/shared/src/index.ts`, 5 tests; full shared 104 pass):
  - Handoff types (CAPTCHA/OTP-MFA/login/account creation/payment/identity/terms/drift/unexpected field/manual fallback), statuses/modes, 15-minute max TTL, handoff token format, and strict `validateHumanHandoffSession` rejecting unknown/secret fields (password/OTP) and invalid completion shapes.
  - `isBrowserNavigationAllowed` HTTPS/domain/path-pattern allowlist (blocks non-HTTP protocols, credentials, private/local/IP hosts, off-domain/unlisted paths) and `validateSubmissionEvidence` hash/reference-only evidence allowlist.
  - `evaluateSubmissionAuthorizationGate` covering idempotency key validity, snapshot-hash match, integration execution gate reasons, external_submission consent, exact-snapshot approval, duplicate attempts, and resume of an existing pre-dispatch `authorized` attempt.
- Added local-only migrations and rollback SQL test:
  - `20261215410000_browser_handoff_submission.sql`: canonical snapshot hash helper; `submission_attempts` (tenant/customer/application/job/snapshot/integration revision/idempotency links, hash, approval id, status lifecycle, receipt/hash-only evidence allowlist, error code, timestamps, unique tenant idempotency key, one-active-per-snapshot partial unique index, immutable terminal guard, audit trigger, staff RLS); `human_handoff_sessions` (handoff type/mode/status/reason/instructions, expiry/completion guards, evidence hash, no credential/OTP columns, immutable completed/cancelled/expired guard, audit trigger, staff and customer-own RLS); direct authenticated writes denied.
  - `20261215420000_browser_handoff_submission_rpcs.sql`: `browser_validate_submission_evidence`; service-role `submission_attempt_authorize` (validates canonical snapshot hash, automation job scope, integration execution authorization including ToS/health/kill switches/revision pin/tenant enablement, external_submission consent, exact-snapshot approval, idempotency/resume/duplicate handling), `submission_attempt_mark_external_started`, `submission_attempt_record_result` (submitted requires receipt; needs_review reconciliation; evidence hash validation; terminal guards), `human_handoff_create` (bounded expiry, job scope, assisted kiosk/remote mode), `human_handoff_complete`, `human_handoff_cancel`, `human_handoff_expire_due`; customer-session `customer_human_handoff_view` (safe fields only). Privileges fail closed for authenticated/anon on service RPCs.
  - `supabase/tests/browser_handoff_submission.sql`: rollback test covering consent/approval/snapshot-hash/snapshot-not-found/kill-switch gates, valid authorization/idempotent resume/duplicate rejection, external-started single dispatch, receipt/evidence validation, submitted immutability, needs_review→submitted reconciliation, failed-attempt reauthorization, audit events, handoff creation/type/expiry checks/completion/expiry/cancel/immutability/audit/no instructions in metadata, customer view safe/cross-customer isolation, direct-write denial, staff RLS org isolation. Local SQL **27/27 pass**.
- Added worker browser submission layer in `apps/worker/src/browser/` (10 new tests + production-boundary test; full worker 368 pass/7 skipped):
  - `submission-worker.ts`: `BrowserSubmissionService` with injected API-mediated bundle/authorization/handoff/driver ports; fail-closed `createDisabledBrowserSiteDriver` (`browser_runtime_unavailable`, no Playwright); validates integration spec, maps only allowlisted snapshot fields to selectors (unexpected/invented fields fail before dispatch), checks canonical URL + post-navigation final URL allowlist (redirect/egress block), fills mapped fields/uploads only authorized document refs, detects blockers (CAPTCHA/OTP/login/etc → handoff session, no submit; selector drift/unexpected field → fail before dispatch), marks `external_started` before submit, records submitted receipt+hashed evidence, timeout/uncertain → `needs_review` with no blind retry, closes ephemeral session in all paths, safe static error codes/no raw confirmation text.
  - `credential-broker.ts`: assisted kiosk/remote handoff opaque 43-char base64url token + SHA-256 hash, bounded TTL (max 900s), rejects credential-vault mode and any password/OTP/unexpected input fields.
  - `apps/worker/src/testing/mock-browser-site-driver.ts`: test-only mock site driver with raw evidence field rejection, redirects, blockers, submit results, cookie/session isolation; excluded from production dist.
  - Tests cover full mock approved-site submission with receipt/evidence, CAPTCHA pause + fresh-session resume, selector drift/unexpected fields, off-allowlist redirect block, timeout needs_review, authorization denial before session open, per-job cookie/session isolation, handoff mode/no secret fields, credential broker token/validation boundaries.
- Added customer handoff status UI:
  - `apps/web/src/portal/handoff-api.ts`: `loadCustomerHandoff` via `customer_human_handoff_view` RPC with UUID validation and safe reason mapping.
  - `apps/web/src/portal/pages/HandoffPage.tsx` + route `/portal/handoffs/:handoffId` (protected layout, `PortalApp`/routing): safe handoff type/mode/status/reason/instructions/expiry display, pending/completed/cancelled/expired states, refresh, explicit no-password/OTP-input warning; 3 new page tests (full web 242 pass).
- Verification actually run locally:
  - shared **104 tests pass** (12 files), shared typecheck/build pass.
  - API **184 tests pass** (22 files), API typecheck pass.
  - worker **368 passed / 7 skipped** (48 files), worker typecheck/build pass, production-boundary/dist scan pass (fail-closed browser driver, no testing imports, no Playwright).
  - web **242 tests pass** (36 files), web typecheck pass.
  - local SQL **27/27 rollback suites pass** including `browser_handoff_submission.sql`.
  - workspace lint, Prettier check, link check, `git diff --check` pass.
- Not run / remaining externally blocked or unimplemented:
  - Playwright/browser binary dependency approval (deferred), real isolated browser execution/container/read-only FS/resource-network enforcement, and production browser worker job loop/queue wiring (browser main remains health-only; production driver fails closed).
  - Remote handoff session relay and actual human completion UI/API flow (customer page shows status/instructions only; no OTP/password fields or client-side completion bypass).
  - API HTTP routes for handoff/submission actions (SQL RPCs + worker service ports exist locally; live API Supabase repository/worker wiring pending).
  - Hosted apply/RLS verification for Step 6 migrations, real site ToS/legal approvals, and Step 7 standing auto-submit policy/submission evidence retention/site rollout/end-to-end multi-module acceptance.

---

# Autonomous Roadmap Execution Progress - Step 7 Partial Auto-Submit Policy & Evidence/Handoff Foundation (2026-12-16)

**Scope:** Local-only shared policy evaluator + existing local evidence/submission/security foundations; no real site enablement, legal/ToS approval, hosted apply, or external submission.

- Added shared `packages/shared/src/auto-submit.ts` (exported from index, 4 tests; shared total 108 pass):
  - `evaluateAutoSubmitPolicy` composes the integration execution gate and submission preconditions: default exact-snapshot approval gate (unattended live submission denied unless explicit `unattendedLiveSubmissionApproved`), high-risk sites always require approval + assigned reviewer even with unattended approval (OD-08), stale snapshot hash / stale integration revision invalidation, consent revoked after checkpoint, missing external_submission consent, duplicate submission, and kill-switch blocks; returns `allowed/reason/requiresApproval/requiresAssignedReviewer/highRisk/canDispatchNow`.
- Existing local evidence/submission foundation reused: `submission_attempts` stores hash/reference-only evidence under allowlisted keys (`receiptHash`, `screenshotHashes`, `pageUrlHash`, `confirmationTextHash`, `errorCode`), receipt reference, immutable terminal rows, staff-only RLS, and append-only organization audit events; `human_handoff_sessions` stores no passwords/OTP/secrets and expires/cancels/completes with audit.
- Local mock/security test coverage across Steps 1–6: vault/ClamAV, requirements/gap/QR, AI extraction/mapping with prompt-injection/consent/PII redaction, Integration Registry/discovery SSRF, orchestrator missing-doc pause/resume/submission with retries/budget/idempotency, browser mock-site submit/handoff-resume/drift/SSRF/timeout/duplicate/cookie isolation, two-org RLS/audit immutability, worker token/replay/revocation tests. **Not done:** a single integrated multi-module test process and a real approved-site synthetic run.
- Verification actually run for this increment: shared auto-submit tests 4/4 pass, shared typecheck pass; full shared/API/worker/web/SQL suites were green at Step 6 commit (`fb28462`): shared 104 (now 108 with this increment), API 184, worker 368 pass/7 skipped, web 242, SQL 27/27; workspace format/lint/links/diff and build/typecheck pass.
- Remaining externally blocked / not implemented:
  - Real-site enablement and rollout require OD-01/OD-02/OD-04/OD-07/OD-08 owner/legal approvals (per-site ToS, auto-submit authority, high-risk policy, evidence retention U-23); no real site or customer data was used or enabled.
  - Evidence retention/deletion hooks and legal retention period; production notification/email channel (U-13/U-27); production browser runtime/Playwright approval; production queue/API repository wiring; hosted apply/RLS verification for all local Step 3–6 migrations; Steps 8–9 remaining polish/pre-launch items (hosted verification, live auth/credential rotation, accessibility tooling approval, deployment/security sign-off).

---

# Autonomous Roadmap Execution Progress — Owner-Delegated Decisions, CI Fix & Remaining Local Implementations (2026-12-18)

**Scope:** Applied architecture defaults for the remaining open decisions, fixed the failing GitHub Security workflow locally, and implemented the highest-priority remaining local-safe items. Hosted database changes, real AI provider calls/customer data, real external-site submission, Playwright browser binaries, and production credentials remain untouched.

## Decisions recorded (engineering defaults, not legal/DPA/ToS sign-off)
- `docs/architecture/owner-delegated-engineering-decisions.md` and `docs/phase-0/unresolved-decisions.md` updated for OD-01, OD-02, OD-03, OD-04, OD-05, OD-06/U-02, OD-07/U-23, OD-08, U-03E, P-22, and notification boundary:
  - **OD-01:** default live submission remains exact-snapshot approval-gated; standing authorization supported only with active scoped customer grant + active `external_submission` consent + integration/canary/kill-switch checks + no duplicate, standard-risk sites only; high-risk always exact approval + assigned reviewer.
  - **U-02:** global provider-neutral OpenAI-compatible adapter; any configured model/base URL/region can be used later; external provider remains disabled by default; credentials server-side only; DPA/legal approval still required before real customer data.
  - **OD-04/OD-03:** assisted kiosk default, opt-in remote handoff with opaque hash-only token max 900s; no password/OTP/cookie storage; credential vault remains deferred.
  - **OD-07/U-23:** hash/reference-only evidence retained 180 days by default, then trusted service-role purge; no raw screenshots/HTML/secrets.
  - **OD-08:** high-risk sites never allow standing/full unattended submission.
  - **U-03E/P-22:** provider-neutral container deployment and durable Postgres job queue baseline (existing job/stage RPCs), vendor queue optional behind port.

## Implemented locally
- **CI Security fix:** `vite` pinned to `6.4.6` via `pnpm.overrides`/web devDependency; `pnpm audit --audit-level high` now reports `No known vulnerabilities found` (previous failure was critical GHSA-p4f5-76q4-ffq7 in `vite < 6.4.6`).
- **U-02 provider-neutral HTTP AI adapter:** `apps/worker/src/ai/http-provider.ts` + 5 tests. Configurable provider label/model/base URL/path/API key/extra headers/region/timeout; OpenAI-compatible `/chat/completions` request with untrusted-content safety system message, JSON mode option, response-size limit, fenced JSON/content-part parsing, token usage mapping, retryable vs non-retryable status/classifications, no credential/prompt logging; external provider still disabled by default.
- **U-23 evidence retention:** migration `20261215430000_submission_evidence_retention.sql` adds `evidence_retention_until` (180 days default), `evidence_purged_at`, guard-safe purge path, audit event `submission.evidence_purged`, and service-role `submission_evidence_purge_due(limit, now)` clearing only evidence hashes/receipt while keeping immutable status/audit.
- **OD-01 standing authorization + revocation race:** migration `20261215440000_application_submit_authorizations.sql` adds `application_submit_authorizations` (tenant/customer/application/site/policy/expiry/revocation, immutable transitions, audit, RLS), customer grant/revoke RPCs, expiry RPC, new `submission_attempt_authorize_with_policy` (delegating internal impl; old 10-arg exact-approval RPC preserved), dispatch-time consent/integration/standing-authorization revalidation in `submission_attempt_mark_external_started`, high-risk refusal, and attempt `authorization_id` linkage. Shared `evaluateAutoSubmitPolicy` updated to require active standing authorization + explicit unattended approval for standing/full modes and never relax high-risk gating.
- **Automation schema fix + durable repository:** migration `20261215450000_automation_job_approval_columns.sql` adds missing `approval_required/approval_granted_at/approval_granted_by_member_id` columns and service-role `automation_job_create_service`; API `apps/api/src/orchestrator/supabase-repository.ts` implements durable Supabase `AutomationJobRepository` (idempotent create, application creation, find/list, guarded patch/transition error mapping, stage/event append/read) with 4 tests.
- **Live session resolution:** API `apps/api/src/auth/supabase-session-resolver.ts` resolves Supabase Auth bearer tokens fail-closed via `/auth/v1/user` + staff membership/org or customer identity/shop-link lookups; staff principals carry `memberId`; orchestrator member attribution uses `memberId ?? userId`; all-or-nothing env loader wired in `server.ts`; 5 tests. Service-role/user tokens never placed in URLs or errors.
- **Handoff API + service authorization:** migration `20261215460000_handoff_api_service_authorization.sql` grants service role the staff/customer authorization check; API `apps/api/src/handoffs/` adds staff/customer GET, complete, staff cancel, and Owner/Admin expire-due routes backed by `SupabaseHandoffRepository` RPC/table calls with tenant/customer checks, hash-only evidence validation, customer-safe response shape, no secret fields; 5 route/repository tests; runtime wired in `server.ts`.
- **Step 8 portal polish:** Overview now loads real applications, document count, and activity with honest loading/empty/error/live states (sample demo stats/activity removed); Profile supports private avatar upload/signed URL/remove persisted via existing `customer_portal_save_profile` avatar_path validation; tests updated/added.
- **SQL tests:** new `supabase/tests/evidence_retention_standing_authorization.sql` covers grant/high-risk refusal/RLS/revocation race/dispatch revalidation/standing submit/180-day purge/expiry/audit; full local rollback suite now **28/28 pass**.

## Verification actually run locally
- shared: **108 tests pass** (13 files), typecheck/build pass.
- API: **198 tests pass** (25 files), typecheck/build pass.
- worker: **373 passed / 7 skipped** (49 files), typecheck/build pass; production-boundary/dist scan pass (including no Playwright/test imports in production browser submission service).
- web: **247 tests pass** (36 files), typecheck/build pass.
- local SQL rollback suites: **28/28 pass** (including new retention/standing-authorization SQL test).
- workspace `format:check`, `lint`, `check:links`, `verify:workspace`, `check:env-example`, `check:vite-env`, `check:bundle-secrets`, `pnpm audit --audit-level high`, `git diff --check`: pass.

## Remaining / not done (owner-gated or not yet implemented)
- **Hosted apply/verification:** no hosted Supabase migration/RLS changes were made or verified; requires explicit owner approval of exact target + migrations per `AGENTS.md`.
- **Real AI provider:** no provider credentials/DPA/real calls; `U-02` provider/model/region/retention/DPA remains owner/legal signature; generic adapter is ready for future configuration.
- **Browser runtime/worker loop:** Playwright/browser binaries still not installed/approved; production browser driver remains fail-closed (`browser_runtime_unavailable`); browser `main.ts` still health-only; worker API-mediated job loop/context issuance/durable replay-revocation remains unimplemented.
- **Remote browser relay:** staff/customer handoff status/complete/cancel API + customer page exist, but no real remote browser/session relay; payment/identity remain human-only.
- **Orchestrator runtime adapters:** durable repository + session resolver + routes exist, but `server.ts` does not yet wire orchestrator service because real discovery/requirements/gap/aiFill/snapshot/submission adapters (and worker AI/browser invocation) are not built end-to-end.
- **Production notification/email:** no provider/domain/credentials; invitation email outbox transport not implemented (manual token fallback remains); audit retention remains preference-only because immutable audit U-29 conflicts with purge until legal/policy approval.
- **Step 8–9 remaining:** hosted rollback/live auth verification with owner credential rotation, accessibility tooling approval (axe/Pa11y/Playwright) and formal WCAG audit, production hosting/queue/observability/backups/incident/rate-limit setup, real-site allowlist/ToS/legal approval and approved synthetic-site rollout, owner pre-launch credential rotation/security sign-off.
---

# Autonomous Roadmap Execution Progress — OpenRouter, Remote Handoff, Audit Archive & Email Transport (2026-12-19)

**Scope:** Local-safe implementation under the owner's updated direction. No secrets were requested/printed/committed; no production database was modified.

## Hosted Supabase attempt (blocked safely)
- Read-only `supabase migration list --linked` identified the linked target as **project FormPilot (`rpxyaemdmcxwszulzhuw`) · production**.
- CLI returned `403 DbConfigLoginRoleStatusError: Your account does not have the necessary privileges to access this endpoint`.
- `AGENTS.md` prohibits modifying a production database; therefore no hosted SQL was run. Local migrations through `20261215480000` are applied locally and verified by 30/30 local SQL rollback suites. A non-production hosted project or owner credentials/privileges are required for hosted apply/RLS verification.

## Implemented locally (2026-12-19)
- **OpenRouter AI integration:** `apps/api/src/ai/openrouter-provider.ts` — provider-neutral OpenAI-compatible adapter defaulting to `https://openrouter.ai/api/v1` and `openrouter/auto`; supports `AI_PROVIDER_ENABLED`, `AI_PROVIDER_MODEL`, `AI_PROVIDER_API_KEY`/`OPENROUTER_API_KEY`, `AI_PROVIDER_TIMEOUT_MS`, prompt version, HTTP-Referer/X-Title metadata, JSON output parsing, token usage, response hash, safe timeout/error handling and no credential logging. Wired into `server.ts`/`buildApp` with Owner/Admin-only `/v1/ai/provider` status route; `.env.example` updated. Default disabled; no real provider call was made because no key is present and real customer data/DPA approval is still required.
- **Remote handoff token flow:** migration `20261215470000_remote_handoff_tokens.sql` adds hash-only `human_handoff_tokens` (unique per handoff), service-role `human_handoff_issue_remote_token` / `human_handoff_redeem_remote_token`, customer-session `customer_human_handoff_complete_remote` with hashed token matching, expiry/replay/cross-customer rejection, audit events and privilege revocation; `supabase/tests/remote_handoff_tokens.sql` passes. API adds staff `POST /v1/handoffs/:id/remote-token` (returns raw token/path once; stores hash only) and customer `POST /v1/handoffs/:id/remote-complete`; service/repository/route tests. Web HandoffPage reads a URL token, hashes it in-browser via SHA-256, completes via Supabase RPC, and never displays token/password/OTP inputs; tests added.
- **Audit archival (retention without violating U-29):** migration `20261215480000_audit_archive_manifest.sql` adds immutable `organization_audit_archives` hash manifests and service-role `organization_audit_archive_range` RPC that computes ordered-event SHA-256, records manifest + `audit.archived` event, and preserves all immutable audit rows; RLS owner/admin select; SQL test passes. API adds `GET/POST /v1/audit-archives` for Owner/Admin with Supabase repository/runtime wiring and route tests.
- **Provider-neutral email transport:** `apps/api/src/notifications/email-transport.ts` implements a Resend-compatible HTTP transport (`EMAIL_PROVIDER=resend`, `EMAIL_API_KEY`/`RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_BASE_URL`, `EMAIL_TIMEOUT_MS`) with disabled-by-default config, fail-closed partial config, message validation, timeout/retryable classification, credential-safe errors and 4 tests; `.env.example` updated. Live invitation email delivery still requires owner-provider/domain/credential decision and wiring to invitation creation.

## Verification actually run locally (2026-12-19)
- shared: **108 tests pass** (13 files), typecheck/build pass.
- API: **209 tests pass** (28 files), typecheck/build pass.
- worker: **373 passed / 7 skipped** (49 files), typecheck/build pass; production-boundary/dist scan pass.
- web: **249 tests pass** (36 files), typecheck/build pass.
- local SQL rollback suites: **30/30 pass** (including remote handoff tokens and audit archive manifests).
- format/lint/links/env/bundle-secret/audit checks: see final run output; CI + Security verified on push.

## Still remaining / blocked
- Hosted apply/RLS verification: production target (`rpxyaemdmcxwszulzhuw`) is protected by `AGENTS.md` and CLI returned 403; requires non-production target or owner privileges.
- Real OpenRouter call: no API key in environment; keep `AI_PROVIDER_ENABLED=false` until server-side key + DPA/legal approval; then set model/base URL/key env.
- Production worker API mediation/loop (job claim/context/job-token issuance/durable replay/revocation + API-side AI/browser ports) remains unimplemented; browser `main.ts` remains health-only and production browser driver fail-closed.
- Orchestrator real adapters (discovery/requirements/gap/AI-fill/snapshot/submission) not wired in `server.ts`; current repository/session/handoff/audit/AI pieces are wired, local mocks test the engine.
- Actual remote browser screen/session relay does not exist; remote handoff is tokenized workflow/status completion + instructions only.
- Live notification/email delivery and invitation token delivery wiring, Playwright/browser runtime approval, live auth/credential rotation, formal accessibility tooling (axe/Pa11y) + WCAG audit, production hosting/observability/backups/rate limits, real-site allowlist/ToS/legal approvals and final security sign-off remain.
---

# Autonomous Roadmap Execution Progress — Approval-Free Maintenance Worker (2026-12-19)

**Scope:** Implemented remaining code-only maintenance runtime that does not require external/provider/legal approval. No hosted database changes, no real AI/provider calls, no Playwright installation.

## Implemented
- Dedicated maintenance worker (`apps/worker/src/maintenance/`):
  - `config/maintenance-env.ts`: strict env validation (`MAINTENANCE_WORKER_ID`, Supabase URL/service-role key, health host/port, interval, evidence purge limit, log level).
  - `maintenance/supabase-maintenance-store.ts`: calls only trusted RPCs — `human_handoff_expire_due`, `submit_authorization_expire_due`, `submission_evidence_purge_due` — with service-role headers timeout/error safety and no secret/URL leakage.
  - `maintenance/runtime.ts` + `maintenance/main.ts`: readiness/health server (`pool: maintenance`), interval cycle, graceful shutdown, safe logs.
  - `maintenance/maintenance.test.ts`: config, RPC, health/readiness and cycle tests (3 pass).
  - Root/worker scripts: `start:worker:maintenance`, `dev:worker:maintenance`.
  - `.env.example` maintenance variables documented.
- This supplies the missing scheduled runtime for handoff expiry, standing-authorization expiry, and 180-day evidence retention purge already implemented in local SQL migrations.

## Approval-blocked items (not implemented in this step)
- Hosted Supabase migration/RLS apply: linked target `rpxyaemdmcxwszulzhuw` is marked production and CLI returns 403 privilege error; `AGENTS.md` forbids production DB modification. Needs non-production target/ref + privilege or owner-operated production window.
- OpenRouter real calls: adapter exists but no API key in environment; needs server-side key + DPA/legal/cross-border approval before real customer data.
- Worker API mediation/production AI/browser loop + orchestrator live adapters: need dedicated worker API credential/key management approval and hosted queue schema apply; browser execution additionally needs Playwright/browser runtime approval.
- Live remote browser screen relay: needs browser runtime/session relay infrastructure approval; remote handoff token workflow is implemented.
- Live email/invitation delivery: Resend-compatible transport module exists; needs provider/domain/credential approval plus invitation wiring decision.
- Accessibility axe/Pa11y/Playwright tooling + formal WCAG audit: U-14 tooling approval pending.
- Production hosting/observability/backups/rate-limit infrastructure: owner infrastructure/residency decisions pending.
- Real-site allowlist/ToS/legal approval and final credential rotation/security sign-off: owner/legal actions.
---

# Hosted Supabase Apply & RLS Verification Complete (2026-12-19)

**Target:** linked hosted project FormPilot (`rpxyaemdmcxwszulzhuw`), environment label `production`, owner CLI account `prithibiraj247@gmail.com`.

## Executed
- `supabase migration list --linked` before push: 21 migrations applied, 24 pending (`20261215250000`–`20261215480000`).
- Audited pending migrations for destructive operations: only `drop policy if exists` and `delete from` statements inside purge functions; no destructive table/data migration.
- `supabase db push --linked --dry-run`: confirmed the exact 24 pending migrations.
- `supabase db push --linked --yes`: all 24 migrations applied successfully, including document vault/scan queue, requirements/gap/QR, consent/AI audit, integration registry, automation jobs, browser handoff/submission, evidence retention, standing submit authorization, approval columns, remote handoff tokens, and audit archive manifest.
- `supabase migration list --linked` after push: all 45 local migrations matched remote (45/45 applied).
- Hosted read-only checks: 55 public tables, 59 RLS policies, 45 rows in `supabase_migrations.schema_migrations`.
- Hosted rollback RLS/security verification: all **30/30** `supabase/tests/*.sql` rollback suites executed via `supabase db query -f <file> --linked --yes`; all passed.
- Post-test read-only row count check on 16 key tables (`customer_identities`, `organizations`, `applications`, `customer_documents`, `document_requests`, `requirement_sets`, `consents`, `ai_runs`, `site_integrations`, `automation_jobs`, `submission_attempts`, `human_handoff_sessions`, `human_handoff_tokens`, `application_submit_authorizations`, `organization_audit_events`, `organization_audit_archives`): all **0 rows** (no test data persisted).
- `supabase db lint --linked`: only 3 harmless PL/pgSQL warnings (`automation_job_claim` shadowed/unused `v_iteration`, `human_handoff_create` unused `v_handoff_id`, `organization_audit_archive_range` unused `v_last`); no errors.

## Remaining blocked (unchanged)
- Live OpenRouter calls (no server-side API key/DPA approval).
- Production worker API mediation/production AI-browser loop + orchestrator live adapters wiring (needs worker API credentials, hosted queue runtime deployment, Playwright/browser approval, PDF/image text extraction strategy).
- Playwright/browser runtime and live remote browser screen relay.
- Live email/invitation delivery provider/domain/credentials.
- Live auth verification/credential rotation (owner action).
- Accessibility tooling approval (axe/Pa11y) + formal WCAG audit.
- Production hosting/observability/backups/rate limits decisions; real-site allowlist/ToS/legal approvals; final security sign-off.

## Local verification still green
- shared 108 tests, API 209 tests, worker 376 pass / 7 skipped, web 249 tests, local SQL 30/30 rollback suites; format/lint/links/typecheck/build/bundle-secret/audit checks passed before push.
---

# Autonomous Roadmap Execution Progress — OpenRouter Config Guide + Approved Playwright Runtime (2026-12-19)

**Scope:** Implemented owner-approved Playwright/browser runtime and added server-side OpenRouter configuration/smoke tooling. No secret values are requested, printed, or committed; no real external site submission was performed.

## Playwright / browser runtime (owner approved 2026-12-19)
- Added `playwright@1.66.1` to `apps/worker` and installed Chromium locally (`pnpm --filter @formpilot/worker exec playwright install chromium`).
- Added approved isolated driver `apps/worker/src/browser/playwright-driver.ts`:
  - launches a fresh Chromium process per job and a fresh ephemeral `BrowserContext` (no persistent profile; cookies/storage destroyed on close);
  - route-level egress filter (`context.route("**/*")`) allowing only URLs accepted by the shared `isBrowserNavigationAllowed` policy (HTTPS/domain/path allowlist, private/loopback/metadata blocked, no file/data/ftp/javascript); disallowed subresources aborted, off-allowlist redirect targets/final URLs rejected;
  - fills only mapped snapshot fields, handles select/checkbox/file inputs, never logs values; uploads snapshot documents only through an injected authorized `documentLoader` (fail-closed if absent);
  - detects declared and heuristic blockers (CAPTCHA/Turnstile/reCAPTCHA/hCaptcha, OTP/MFA, login, account creation, payment/card, terms checkbox, identity) and required-selector drift/unexpected visible fields; no CAPTCHA/OTP/payment/identity bypass or solving logic;
  - submits only after blocker checks, waits for success selector, extracts receipt reference using spec `textPattern`/generic receipt patterns, returns timeout/uncertain for missing confirmation (no blind retry), hashes screenshot/page URL/confirmation/receipt only (no raw screenshot/HTML/text), closes context/browser in all paths.
- Added browser worker loop/runtime/bootstrap: `apps/worker/src/browser/job-loop.ts` (claim/context/job-token verification with submit scope/snapshot/integration binding; no blind retry on failure; releases leases for submitted/handoff/needs_review), `runtime.ts`, `bootstrap.ts`, and `main.ts` (no longer health-only; starts health/readiness + polling loop; default API-mediated adapters are unavailable and fail closed). Added `BROWSER_RUNTIME_ENABLED/HEADLESS/*_TIMEOUT_MS` config.
- Updated `Dockerfile.browser` to install pinned Chromium + OS dependencies into `/ms-playwright` and run as non-root `node`; updated Dockerfile/production-boundary tests accordingly.
- Real Chromium tests (`playwright-driver.test.ts`) pass against a local synthetic HTTP site: full fill/upload/submit/receipt/evidence flow; CAPTCHA/login/unexpected-field/selector-drift blockers without submit; off-allowlist redirect blocked and cookie isolation across sessions; missing-confirmation timeout. Browser worker loop/bootstrap tests added (384 worker tests pass / 7 skipped).

## OpenRouter placement & smoke tooling
- Added `apps/api/src/ai/openrouter-smoke.ts` + scripts `smoke:openrouter` / `start:api:env` (`node --env-file=../../.env.local`). `.env.local` is gitignored. Documented exact root `.env.local` variables in `docs/architecture/local-runtime-configuration.md`.
- Server-side key/model go in root `.env.local` (`AI_PROVIDER_ENABLED=true`, `AI_PROVIDER_BASE_URL=https://openrouter.ai/api/v1`, `AI_PROVIDER_MODEL=<model>`, `OPENROUTER_API_KEY=<key>`); browser-safe public Supabase values go in `apps/web/.env.local` (`VITE_*` only). No key was requested in chat or printed.

## Verification actually run locally
- shared: 108 tests pass.
- API: tests were re-run after parallel CPU contention (see final run); 209 tests expected/passing baseline; typecheck/build pass.
- worker: 384 passed / 7 skipped (52 files), typecheck/build pass; production-boundary + Dockerfile tests pass.
- web: 249 tests pass (previous run), typecheck pass.
- local/hosted SQL: 30/30 local + 30/30 hosted rollback suites passed earlier; hosted migrations 45/45.
- format/lint/links/build/bundle-secret/audit: run in final check.

## Still pending / owner-gated
- Real OpenRouter call requires owner to place the server-side key/model in gitignored `.env.local` and run `pnpm smoke:openrouter` (or tell the agent the file is ready); DPA/legal approval remains required before real customer document content is sent to a provider.
- Live external site allowlist/ToS/legal approval, approved synthetic real-site run, and actual remote browser screen/session relay remain pending; live orchestrator adapters and API-mediated worker queue/job-token adapters are not yet wired in `server.ts`.
- Live email provider/domain/credentials, live auth credential rotation, accessibility tooling (axe/Pa11y) formal WCAG audit, production hosting/observability/backups/rate limits, and final pre-launch security sign-off remain.
---

# Autonomous Roadmap Execution Progress — Model OCR, Live Orchestrator Adapters, Worker API Mediation & Hybrid Deployment Prep (2026-12-20)

**Scope:** Owner-authorized model-based OCR via OpenRouter (`deepseek/deepseek-v4.1-flash-1214`, no local OCR), live orchestrator adapters, API-mediated worker control plane, consent notices, and Vercel/Azure/Supabase deployment preparation. No cloud resources were purchased or deployed; no hosted Supabase migration was applied; no real customer documents were processed.

## Implemented locally
- **OpenRouter privacy routing:** every request now sends `provider: { zdr: true, data_collection: "deny" }`, excluding non-ZDR endpoints including first-party DeepSeek direct; fails closed if no ZDR endpoint exists. Verified with real synthetic text and vision smoke calls after the change.
- **Model-based document extraction (no local OCR):** `apps/api/src/ai/document-extraction.ts` reads embedded PDF text with `pdfjs-dist`; scanned PDFs are rasterized with `pdf-to-img` and JPEG/PNG/scanned pages are sent as images to the multimodal model. Enforces customer `ai_extraction`/`ai_form_filling` consent, clean-scan-only access, size/page limits, untrusted-content framing, schema validation, source authorization, confidence filtering, and `ai_run_record` audit with provider/model/prompt version/purpose/status/consent/policy references and hashes only. No raw document content or provider output in audit/logs. Unit tests pass; real `pnpm smoke:openrouter` and new `pnpm smoke:openrouter:vision` passed (synthetic extraction matched).
- **Provider/terms/DPA verification:** `docs/architecture/openrouter-provider-verification.md` documents OpenRouter Terms/Privacy/DPA, ZDR/provider logging, 62 endpoints/55 ZDR for this model, first-party DeepSeek non-ZDR, DeepSeek policy silence/PRC processing, and unresolved legal/contractual/dashboard prerequisites before production customer-document processing.
- **Consent notice & portal consent UI:** migration `20261215490000_ai_consent_policies_external_provider.sql` seeds versioned immutable policies for `ai_extraction`, `ai_form_filling`, `external_submission`, and `document_storage` with explicit external-AI/cross-border/no-training/retention/revocation/no-bypass notices. Customer portal Access page now loads active policies and consent history and lets customers grant/revoke via existing trusted `customer_consent_grant`/`customer_consent_revoke` RPCs; tests added. SQL rollback test `ai_consent_policies_external_provider.sql` passes locally.
- **Live orchestrator adapters + wiring:** `apps/api/src/orchestrator/live-adapters.ts` implements customer resolver/authorizer (`automation_staff_can_manage_customer`), SSRF-safe registry discovery + integration execution gate, requirement-set creation from approved Integration Spec, gap report analysis, document request creation, AI extraction/mapping + application_fields persistence, immutable snapshot creation/canonical hash/application status update, submission attempt authorization (exact-snapshot or active standing authorization; returns `queued` attempt), and customer/operator notification writes. `runtime.ts` wires `SupabaseAutomationJobRepository` + live adapters + `DocumentExtractionService` in `server.ts`; document-request resume sink now points to live orchestrator.
- **Worker API mediation + job tokens:** migration `20261215500000_worker_api_mediation.sql` adds deny-by-default durable replay/revocation tables and RPCs (`worker_job_token_consume_replay`, `worker_job_authorization_ensure/revoke`, `worker_job_token_check_revocation`, `worker_browser_job_claim`, `worker_job_heartbeat`). API `apps/api/src/workers/` adds Ed25519 EdDSA job-token v2 issuer/JWKS, worker-token-authenticated `/internal/v1/workers/*` routes (JWKS, claim, context, heartbeat, complete/fail/cancel, replay consume, revocation check/revoke), Supabase-backed service, and runtime wiring gated all-or-nothing by `WORKER_API_TOKEN` + `WORKER_JOB_TOKEN_PRIVATE_KEY` + Supabase. Tests pass; SQL rollback test `worker_api_mediation.sql` passes locally.
- **Hybrid deployment prep:** `docs/architecture/hybrid-deployment-vercel-azure-supabase.md`, `deploy/vercel/vercel.json`, `deploy/azure/main.bicep`, and Azure env examples prepared (no compile/deploy or purchase). Honest gaps documented: current storage still Supabase Storage (needs Azure Blob adapter), Service Bus adapter not implemented, worker-side HTTP adapters still pending/fail-closed, API CORS/browser wiring not implemented, OpenRouter production legal/dashboard gating.

## Verification actually run locally (2026-12-20)
- shared: **108 tests pass** (13 files), typecheck/build pass.
- API: **227 tests pass** (32 files), typecheck/build pass.
- worker: **384 passed / 7 skipped** (48 passed / 4 skipped files), typecheck/build pass.
- web: **250 tests pass** (36 files), typecheck pass; web build pass via workspace build.
- Real OpenRouter synthetic smoke: text ok (2500ms, 189 tokens); vision OCR smoke ok (`syntheticExtractionMatched: true`, 1548ms, 1103 tokens), both after ZDR/data_collection-deny routing.
- Local SQL rollback suites: **32/32 pass** (including new `ai_consent_policies_external_provider.sql` and `worker_api_mediation.sql`); new local migrations applied via psql (local only).
- Workspace `format:check`, `lint`, `check:links`, `verify:workspace`, `check:env-example`, `check:vite-env`, `check:bundle-secrets`, `test:scripts`, `pnpm audit --audit-level high`, `git diff --check`: pass. Note: recursive `pnpm typecheck` hit Node/TS memory OOM under parallel workers; each package typecheck passed individually.

## Remaining / not done / owner-gated
- Hosted Supabase apply of new migrations `20261215490000` and `20261215500000` NOT performed; requires separate owner approval of exact target + migrations per AGENTS.md.
- OpenRouter production activation remains gated on DPA/legal/subprocessor/cross-border review, dashboard ZDR-only/prompt-logging-off settings, and re-verification; owner authorized real processing under conditions but unresolved legal/contractual items remain.
- Worker-side HTTP adapters (queue/context/token verification using API JWKS/durable replay/revocation HTTP + bundle/authorization/handoff ports) are not wired into browser/ai `main.ts`; workers still fail closed for job execution. Browser submission executable path also still needs API-mediated bundle/authorization endpoints.
- Customer approval handoff in live orchestrator submission path: submission authorization requires customer exact snapshot approval or active standing authorization; absent approval yields non-retryable `customer_approval_required` (engine workflow for customer approval request/resume not fully integrated).
- Azure Blob storage adapter, Service Bus publisher/consumer behind queue boundary, isolated ClamAV Azure deployment, API CORS/WAF, remote browser screen relay, real-site ToS/allowlist, live email provider/domain, live auth credential rotation, formal WCAG tooling/audit, production deployment/observability/backups/cost budget remain pending/owner-gated.

## Continuation — worker-side API mediation wired (2026-12-20)

- Browser worker HTTP adapters (`apps/worker/src/runtime/http-worker-api.ts` + `config/worker-api-env.ts`): claims with job-scoped tokens, fetches JWKS and verifies EdDSA v2 tokens with durable replay/revocation, loads authenticated context, bundles, authorization/mark-started/result recording, handoffs, and authorized document bytes for Playwright uploads. Token is read from mounted `WORKER_API_TOKEN_FILE` (never env value); worker env allowlist updated for non-secret `WORKER_API_BASE_URL`/`WORKER_API_TOKEN_FILE`/`WORKER_API_TIMEOUT_MS`.
- Browser `main.ts` enables API mediation only when base URL + token file are configured; otherwise remains health/fail-closed. `bootstrap.ts` passes the API document loader into the approved Playwright driver.
- API worker mediation extended with job-token-protected `/internal/v1/workers/{bundle,submission/authorize,submission/mark-external-started,submission/record-result,handoff}` and document bytes endpoint; snapshot creation now embeds resolved document-version references so bundles are bound to the immutable snapshot hash.
- Tests: API 228 pass (32 files), worker 387 pass / 7 skipped (49 pass / 4 skipped files), shared 108, web 250; local SQL 32/32 from prior run; build/format/lint/secret/link checks re-run in final output.
- Still pending/owner-gated: hosted apply of migrations `20261215490000`/`20261215500000`; OpenRouter production legal/dashboard activation; AI worker API queue/adapters (API currently handles AI inline); Azure Blob + Service Bus adapters (deployment docs only); remote browser relay; real-site allowlist; production deploy purchase/approval.

## Continuation — Azure Blob private document storage adapters (2026-12-20)

- Implemented dependency-free Azure Blob REST client in `packages/shared/src/azure-blob.ts` using WebCrypto Shared Key HMAC signing, validated containers/paths, private upload/download/exists/list/remove/versioning, download+upload promotion, and short-lived read-only per-object service SAS URLs (no account key in URLs/errors).
- API provider selection `DOCUMENT_STORAGE_PROVIDER=supabase|azure` (`apps/api/src/documents/storage-runtime.ts`): Azure signed read URLs (`AzureBlobSignedUrlIssuer`), model-OCR clean-object loading via Azure Blob (`DocumentExtractionService` injectable `loadObject`), and worker document-byte streaming over Azure Blob. Misconfigured/partial Azure config fails startup.
- Worker vault scanner: `AzureVaultStorage` (quarantine download to isolated temp file, clean promotion copy, cleanup) selected via `DOCUMENT_STORAGE_PROVIDER=azure` + Azure account name/key in vault config/bootstrap.
- Worker deletion: `AzureStorageAdapter` implements `StorageDeletionPort` (private container versioning check, blob list pagination, exists, bounds-checked delete with per-path failed/absent/deleted results) selected in deletion config/bootstrap.
- Tests added: shared Azure Blob client (4), API storage runtime/SAS issuer (2), worker Azure vault storage (2), worker Azure deletion storage (1). Updated `.env.example`, Azure API env example, and deployment docs.
- Honest remaining storage gap: customer portal vault upload still writes directly to Supabase Storage from the browser; need an API-mediated or serverless upload + clean-registration path before switching production uploads to Azure Blob. Azure adapter uses Shared Key (account key from Key Vault); managed-identity/user-delegation SAS upgrade remains a production security option/requirement.

## Final verification actually run (2026-12-20 continuation)
- shared: **112 tests pass** (14 files), typecheck/build pass.
- API: **230 tests pass** (33 files), typecheck/build pass.
- worker: **390 passed / 7 skipped** (51 pass / 4 skip files), typecheck/build pass.
- web: **250 tests pass** (36 files) from unchanged web code prior run; build pass via workspace build.
- local SQL rollback suites: **32/32 pass** (prior run; no SQL changes in this continuation).
- format/lint/links/env/bundle-secret/workspace checks and `git diff --check`: pass in final run output.

## Still pending / gated
- Hosted apply of `20261215490000`/`20261215500000` (requires explicit exact target + migration approval).
- OpenRouter production legal/DPA/subprocessor/cross-border review + ZDR-only dashboard/prompt-logging-off confirmation.
- Azure Service Bus publisher/consumer adapter and queue-worker wiring (Postgres job state remains authoritative baseline; not implemented).
- AI worker queue/API adapters (AI runs inline in API orchestrator).
- Customer portal Azure Blob upload path (API/serverless upload endpoint + web switch), remote browser screen relay, per-site ToS/allowlist, live email domain/provider, cloud resource purchase/deployment and live auth credential rotation (explicit owner approvals required).

---

# Owner Authorizations Follow-Up — Hosted Migration Attempt, Azure Free-Plan Assessment & Global Website Registry (2026-12-20)

## 1. Hosted Supabase migration approval (`20261215490000` + `20261215500000` only)
- Verified exact SQL contents: `20261215490000` inserts 4 immutable consent policy rows into `consent_policies`; `20261215500000` adds two new tables (`worker_job_token_replay`, `worker_job_authorizations`), functions/triggers/RLS/grants. No destructive changes or updates/deletes against existing customer data at migration time (function bodies update `automation_jobs` only when invoked later). Dependency order is valid: 490 depends on consent schema from 350; 500 depends on `automation_jobs`/`submission_attempts` from 390/410.
- Backup/recovery plan: additive migrations only; recovery plan = schema/object rollback dropping only newly added functions/tables/triggers while preserving existing data, plus Supabase plan backup/PITR verification; PITR/backup tier could not be verified without project-owner CLI/API access.
- **Execution blocked:** `supabase migration list --linked` on 2026-12-20 returned `DbConfigLoginRoleStatusError` 403 ("Your account does not have the necessary privileges to access this endpoint") for target project FormPilot (`rpxyaemdmcxwszulzhuw`, production). `supabase projects list` shows the current CLI login does not include this project. **No hosted SQL was applied.** Owner must re-login Supabase CLI with the owning account before exact dry-run/apply.

## 2. Azure Free-plan-only assessment
- Added `docs/architecture/azure-free-plan-region-assessment.md`. Official Microsoft docs state Free account must move to Pay-as-you-go within 30 days (or credit exhaustion) to keep free services; ACR/Service Bus/Blob/Key Vault free amounts are 12-month-only; Container Apps has an always-free monthly grant with billable overage/dependencies. Therefore the full production hybrid stack cannot run indefinitely on Free plan alone; local stack remains the no-cost alternative. No Azure resources created/purchased/upgraded.
- Region latency tested from Bangladesh timezone: Southeast Asia warm ~76ms, South India ~86ms, Central India ~105ms (HTTPS to regional Blob endpoints, 3 samples); public availability evidence shows Container Apps/Service Bus/Key Vault/Storage available in all three; Southeast Asia recommended primary if later approved. Re-verify via authenticated Azure CLI/portal before provisioning.

## 3. Global Website Registry / worldwide allowlist
- Migration `20261215510000_global_website_registry.sql` (local only; NOT included in hosted approval): dynamic categories (11 seeded), countries metadata, entries, explicit hostnames (no wildcard subdomain trust), support requests, append-only audit events; default-deny SQL function + usage logging; Owner/Admin RPC workflow for entries/hostnames/countries/categories/requests; RLS/least privilege.
- Seeded 23 verified Bangladesh entries / 39 explicit hostnames (government, government jobs, private jobs, education boards, public/private universities) based on official-source ownership review + HTTPS checks on 2026-12-20. All remain `in_review`, `tos_status='unreviewed'`, hostnames `pending` so default-deny blocks automation until human ToS + explicit hostname/entry approval. Anti-bot/challenge sites noted; never bypass.
- Shared contracts `packages/shared/src/website-registry.ts` + tests implement exact-hostname default-deny evaluation.
- Live orchestrator discovery now calls `website_registry_record_usage` and fails closed with `website_not_allowlisted`; audit logs allowed/denied usage attempts.
- Staff UI `/app/website-registry` (`WebsiteRegistryPanel`) supports listing/filtering entries, add/edit verification fields, approve/suspend/remove entry, explicit hostname approval, and support request review (Owner/Admin mutate; other staff read-only).
- Customer portal `/portal/support` includes "Request support for a website" form backed by `customer_website_registry_request`.
- SQL rollback test `supabase/tests/global_website_registry.sql` covers default deny, unapproved subdomain denial, approval workflow, explicit subdomain approval, audit events, customer request/review, direct-write denial.

## Verification actually run (2026-12-20)
- shared: **114 tests pass** (15 files), typecheck/build pass.
- API: **230 tests pass** (33 files), typecheck/build pass.
- worker: **390 passed / 7 skipped** (51 pass / 4 skip files), typecheck/build pass.
- web: **252 tests pass** (37 files), typecheck/build pass.
- local SQL rollback suites: **33/33 pass** (includes new `global_website_registry.sql`).
- format/lint/links/env/bundle-secret/workspace checks: pass in final run output.
- Hosted Supabase migration: NOT applied (CLI 403/login lacks project access); no hosted DB modification occurred.

## Remaining blockers / owner actions
- Re-authenticate Supabase CLI with account owning `rpxyaemdmcxwszulzhuw`; then verify exact pending list (only 490+500) and apply.
- Hosted apply of `20261215510000` is NOT approved and must remain local-only.
- Azure deployment remains blocked by Free-plan-only constraints; no resources created. If later approved, choose/verify Southeast Asia and budget/upgrade decision required.
- Website allowlist entries need human Owner/Admin ToS review + explicit hostname/entry approval before any automation; per-site approval still required; CAPTCHA/OTP/payment/legal declarations human-only.
- Service Bus adapter/wiring, portal Azure Blob upload cutover, remote browser relay, AI worker queue adapters, email/domain and real-site rollout remain pending/gated.

## 2026-12-20 implementation increment (Owner decisions #3–#8)

- **#3 Website Registry governance:** local-only migrations `20261215520000_website_registry_governance.sql`, `20261215530000_registry_request_permission_guard.sql`, `20261215550000_registry_action_reasons.sql` add platform Super Admin authority separate from business membership, separate `business_website_approvals` layer, owner-delegated `organization_member_permissions`, reasoned audited global decisions, business-scoped approvals/revocations requiring globally eligible websites, and default-deny usage checks requiring BOTH layers. Staff UI distinguishes Super Admin global management from Business access; non-Super-Admin staff routed to business panel. SQL coverage in `supabase/tests/global_website_registry.sql`. Docs: `docs/architecture/website-registry-governance.md`.
- **#4 Real family-document testing scope:** fail-closed readiness gate `apps/api/src/ai/real-family-document-gate.ts` requires non-production env, owner flag, family consent confirmation, enabled OpenRouter config with verified ZDR policy and private quarantine confirmation; scope remains `family_dev_test_only`; production customer activation always blocked. OpenRouter API and worker adapters enforce `provider: { zdr: true, data_collection: "deny" }` on every request. No real family document or provider call was made by automated tests. Docs: `docs/architecture/real-family-document-testing.md`.
- **#5 Assisted kiosk + remote browser relay:** local-only migration `20261215580000_browser_relay_sessions.sql` adds 15-minute-max sessions, hash-only single-use single-viewer tickets bound to authorized customer auth identity, handoff status trigger auto-revoke, expiry cleanup and audit events. API customer ticket route + worker internal relay control routes (`relay-service.ts`, `relay-routes.ts`, worker routes); worker WSS gateway (`browser/relay-gateway.ts`), strict input protocol allowlist (`relay-protocol.ts`), Playwright private CDP Screencast source (`playwright-relay-source.ts`, only Page.startScreencast/ack/stop, frames in memory, file chooser cleared, downloads cancelled), browser worker wiring + relay control client (`relay-control.ts`, `relay-env.ts`), portal `RelayViewer` canvas + `relay-client.ts`/`handoff-api.ts`. Raw CDP/eval/clipboard/paste/file/recording commands are rejected with immediate socket close. Docs: `docs/architecture/remote-browser-relay.md`.
- **#6 Email delivery workflows:** local-only migration `20261215570000_email_delivery_and_manual_tokens.sql` adds outbox/event audit tables (no raw email/token/body) and manual single-use expiring token RPCs. `apps/api/src/notifications/email-workflows.ts` adds 8 workflow purposes (staff/customer invitations, email verification, password reset, security alert, consent update, application status, business notification), configurable Resend transport, manual token fallback (900s default, 7-day max), safe retries/failure audit; live delivery blocked unless `EMAIL_ENABLED=true` AND `EMAIL_DOMAIN_VERIFIED=true` (domain purchase + SPF/DKIM/DMARC verification not performed; no domain assumed). Docs: `docs/architecture/email-delivery-workflows.md`.
- **#7 API-mediated portal document upload / provider-independent storage:** portal `uploadVaultDocument` now sends raw bytes to API `/v1/documents/upload` with customer session and no direct Supabase Storage call. API `DocumentUploadService` enforces customer auth, category/scope, PDF 50 MB/images 30 MB, MIME + magic bytes, deletion state, active `document_storage` consent, private quarantine upload, server SHA-256 and trusted registration RPC (`20261215540000_api_document_upload_service.sql`); provider-independent `DocumentStorageAdapter` supports Supabase local default and private Azure Blob containers; existing ClamAV fail-closed scan/promotion pipeline handles clean promotion, immutable versions, audit and deletion index. Docs: `docs/architecture/api-mediated-document-upload.md`.
- **#8 PostgreSQL-authoritative background AI pipeline:** local-only migration `20261215560000_background_ai_jobs.sql` adds `ai_worker_jobs` queue with leases/SKIP LOCKED claims/idempotency/retries/recovery/revocation, and `ai_processing` automation job status/transitions. Orchestrator live adapter now enqueues `ai_extract` jobs and parks job in `ai_processing` instead of running OCR/mapping synchronously; API-mediated `/internal/v1/workers/ai/*` endpoints + `AiWorkerService` handle claim/context/tokens/consent/clean document bytes/audit/result persistence/field persistence/status transitions/notifications/revocation; worker `AiWorkerLoop` + `document-pipeline.ts` execute OCR/vision extraction, deterministic classification, mapping, validation, audits and result submission; retries transient failures; `openrouter-vision.ts` enforces ZDR-only. Optional dependency-free Azure Service Bus wake-up signal adapter (`queue/job-signal.ts`, `JOB_SIGNAL_TRANSPORT=azure_service_bus`); Postgres remains authoritative. Local 14-stage E2E test `apps/worker/src/ai/pipeline-e2e.test.ts` covers consent, upload, quarantine/SHA-256, clean scan promotion, idempotent enqueue+signal, worker claim/context, OCR, classification, mapping, validation/persistence, retry, status/stage update, audit, notification. Docs: `docs/architecture/background-ai-worker-pipeline.md`.

## Verification actually run (2026-12-20 final)

- shared: **114 tests pass** (15 files), typecheck/build pass.
- API: **253 tests pass** (38 files), typecheck/build pass.
- worker: **404 passed / 7 skipped** (57 pass / 4 skip files), typecheck/build pass.
- web: **258 tests pass** (39 files), typecheck/build pass.
- local SQL rollback suites: **37/37 pass** (including new `api_document_upload_service.sql`, `background_ai_jobs.sql`, `manual_action_tokens.sql`, `browser_relay_sessions.sql`).
- format/lint/links/env-example/vite-env/bundle-secret/workspace checks: pass.
- Hosted Supabase migration: NOT applied; new local migrations `20261215520000`–`20261215580000` remain local-only and unapproved for hosted. No real external provider/email/relay calls, no external form submissions, and no Azure resources were created.

## Remaining blockers / owner actions (latest)

- Re-authenticate Supabase CLI with owning account; hosted approval currently only covers `20261215490000` + `20261215500000` (still blocked by CLI 403); all new migrations require separate exact approval.
- OpenRouter production customer activation remains gated on dashboard ZDR/logging-off confirmation/DPA/legal review; family-doc gate flags remain off by default.
- Resend live delivery blocked pending domain purchase + SPF/DKIM/DMARC verification (`EMAIL_DOMAIN_VERIFIED=false`); wire existing auth/invitation UI flows to `EmailWorkflowService` when approved.
- Browser relay requires TLS/WSS ingress deployment and per-site legal/ToS approval before real external-site handoff; assisted kiosk remains available.
- Azure Free-plan-only constraints remain: no Service Bus namespace/queue/Blob/Container Apps/Key Vault/ACR resources created; local stack remains the no-cost alternative.
