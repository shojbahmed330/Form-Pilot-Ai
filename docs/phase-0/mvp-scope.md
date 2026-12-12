# FormPilot AI — MVP Scope

**Status:** Proposed
**Version:** 1.0
**Last updated:** 2026-12-12
**Implementation state:** Not implemented.

---

## 1. MVP definition

The MVP is a **B2B2C agency workspace** in which a business manages many customers, prepares forms and applications on their behalf, obtains customer consent and approval, and submits to a small number of explicitly approved external websites.

The MVP must prove three things:

1. A business can safely manage multiple customers without cross-customer or cross-tenant leakage.
2. Customer consent and human approval can be enforced server-side with auditable evidence.
3. AI can reduce manual data entry without being trusted to submit.

## 2. In scope

### 2.1 Tenancy and identity

- Organization creation, staff invitation, roles (Owner, Admin, Operator, Reviewer).
- Customer records and customer portal invitations.
- Assignment of Operators/Reviewers to specific customers.
- Strict organization isolation and audit trail.

### 2.2 Customer management

- Customer profile, contact details, and structured profile fields.
- Customer-specific documents and applications.
- Service agreement acceptance recorded separately from consent.
- Customer consent and approval history.
- Customer deletion request/retention flow.

### 2.3 Document Vault

- Private upload, immutable versions, SHA-256, MIME/size validation, malware scan.
- Short-lived signed downloads.
- Retention, legal hold, and soft-delete behavior.

### 2.4 Custom Form Builder (Module A)

- Text, number, date, email, select, checkbox, file fields.
- Required/optional, validation, conditional fields.
- Template save/reuse, immutable versioning.
- Application creation and value editing.
- AI-assisted filling with review.
- Completed form export (format unresolved).

### 2.5 External Application Assistant (Module B)

- Allowlisted external website selection (2–3 integrations, unresolved).
- Document/profile data mapping.
- AI field mapping and missing-information detection.
- Review, preview, internal approval, customer approval.
- Isolated browser worker, submission receipt, status tracking.
- No CAPTCHA/OTP/payment/identity bypass; human handoff.

### 2.6 Security and operations

- RLS on every tenant-owned table; API authorization.
- Consent and approval gates.
- Append-only audit.
- Idempotent jobs, retries, cancellation, kill switch.
- CI/CD, tests, environment separation, secret handling.
- Operational runbooks and incident response.

## 3. Explicitly out of scope

| Item | Status | Reason |
|---|---|---|
| Subscription billing | Deferred | Not required to prove workflow |
| QR-based workflow | Deferred | Separate threat model |
| Open-web automation | Deferred | Unbounded risk and ToS exposure |
| Unlimited website integrations | Deferred | Each needs a spec and test suite |
| Multiple AI providers | Deferred | Adapter first, one provider for MVP |
| Enterprise analytics | Deferred | Not core workflow |
| Workflow marketplace | Deferred | Premature |
| Marketing automation | Deferred | Separate consent/legal issues |
| Native mobile apps | Deferred | Responsive web first |
| Full white-label branding | Deferred | Not core |

## 4. MVP modules and boundaries

### Module A — Custom Form Builder

**Goal:** Let a business define a form, fill it with customer data, review AI suggestions, and export the result.

**Included:** builder, versioning, validation, conditional fields, applications, AI mapping, export.
**Excluded:** public form links, payments, e-signature, advanced calculations, multi-language form definitions (unless approved).

### Module B — External Application Assistant

**Goal:** Prepare and submit an application to an allowlisted external site with explicit human approval.

**Included:** one integration framework, 2–3 approved integrations, mapping, preview, approvals, worker, receipt.
**Excluded:** open-web navigation, CAPTCHA solving, credential vault for site passwords, unattended submission, bulk submission.

## 5. MVP user journeys

1. **Owner onboards business:** signup → organization → invite Admin/Operator/Reviewer → configure retention/integrations.
2. **Operator intakes customer:** create customer → invite portal → collect documents → verify profile.
3. **Customer consents:** portal login → review purposes → grant document/AI/submission consents separately.
4. **Operator prepares:** select form/integration → AI extraction/mapping → resolve missing data → submit for review.
5. **Reviewer verifies:** compare source and values → annotate/return or approve → snapshot created.
6. **Customer approves:** review exact snapshot → approve with expiry.
7. **Submission:** authorized staff trigger → server revalidates → worker submits → receipt/status/audit.
8. **Revocation/exception:** customer revokes → jobs cancelled/blocked → staff handles fallout → audit.

## 6. MVP deliverables

| Deliverable | Definition of done |
|---|---|
| Working web app | Staff and customer portal routes, authentication, tenant switching |
| Trusted API | Authorization, consent/approval gates, job orchestration |
| Database | Schema, migrations, RLS, storage policies, seed data |
| Worker | Isolated Playwright runtime, allowlist, receipts, kill switch |
| AI adapter | One provider, schema-validated extraction/mapping |
| Tests | Unit, integration, RLS multi-tenant, storage, worker, E2E |
| Operations | CI/CD, environments, secrets, monitoring, backups, runbooks |

## 7. MVP acceptance criteria

- Two organizations cannot read or mutate each other's data through any endpoint or storage path.
- An Operator cannot read an unassigned customer.
- A customer cannot read another customer's data.
- AI cannot run without active `ai_extraction`/`ai_form_filling` consent.
- Submission cannot run without active `external_submission` consent, internal approval, customer approval, matching snapshot hash, and unexpired approval.
- Any data change after approval invalidates the approval.
- A duplicate submission attempt is blocked or reconciled.
- Every consequential action appears in audit with the correct actor.
- Revocation cancels pending jobs and blocks execution.
- No service-role key appears in the browser bundle or client-visible configuration.
- All required security tests pass in a disposable environment.

## 8. Dependencies

- Phase 0 decisions: tenancy, roles, consent, retention, AI provider, hosting.
- Selected external sites and ToS review.
- Customer identity verification method.
- Legal review of controller/processor roles and consent basis.
- Provisioned disposable Supabase/Postgres environment.

## 9. MVP risks

| Risk | Mitigation |
|---|---|
| Scope creep from “just one more site” | Hard integration allowlist and per-site approval |
| Consent/approval bypass under deadline pressure | Server-enforced gates; no UI-only checks; tests |
| Cross-tenant leakage | Composite FKs, RLS, assignment scope, two-tenant tests |
| AI hallucination | Source/confidence, review, no inference of missing facts |
| Site ToS violation | Legal review before integration approval; kill switch |
| Solo-operator cannot satisfy Reviewer separation | Resolve explicitly; do not silently weaken the rule |

## 10. Decision status

See `unresolved-decisions.md`. In particular, external sites, AI provider, hosting, retention, and customer verification remain unresolved.
