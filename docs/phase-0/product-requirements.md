# FormPilot AI — Product Requirements

**Status:** Proposed; product scope corrected 2026-12-14
**Version:** 1.1
**Last updated:** 2026-12-14
**Primary reference:** [`product-scope-correction.md`](product-scope-correction.md)
**Implementation state:** Partially implemented. Customer identity/profile contracts and local schema, deletion lifecycle, and a WIP customer portal foundation exist. External-site application processing, AI runtime, review/approval persistence, browser submission, and production deployment are not implemented.

---

## 1. Purpose

FormPilot AI is a B2B2C agency and customer application-processing platform for small businesses, shop owners, service providers, and agencies that manage applications on behalf of many customers.

The organization is the tenant. Staff prepare customer profiles, collect documents, map data to the fields of **existing third-party websites**, review AI-generated values, obtain customer consent and approval, and submit an application to an allowlisted external website through an isolated browser worker.

FormPilot AI does **not** create the target forms or operate a form builder. It processes applications on forms that already exist on external sites.

AI may assist with extraction and field mapping. AI may not consent, approve, or submit independently.

## 2. Problem

Agencies repeatedly re-key the same customer information into different forms, chase missing documents, and risk submitting inaccurate or unapproved data. Spreadsheets and shared drives provide no tenant isolation, consent evidence, approval trail, or submission receipt.

## 3. Personas

| Persona | Primary need | Success looks like |
|---|---|---|
| **Owner** | Run the business safely and accountably | Complete audit trail, no cross-customer leakage, controllable costs |
| **Admin** | Manage staff, customers, and settings | Fast onboarding, clear permissions, low support load |
| **Operator** | Prepare many applications quickly | Reuse customer data, fewer manual fields, clear missing-information list |
| **Reviewer** | Catch errors before submission | Side-by-side source and value, confidence flags, one-click approval/return |
| **Customer** | Control their own data | Understand what is processed, grant/revoke consent, approve the exact submission |
| **Platform operator** | Operate a reliable, lawful service | Stable jobs, bounded costs, incident readiness |

## 4. Product principles

1. **Human control over consequential actions.** No external submission without internal review and customer approval.
2. **Tenant isolation by construction.** Organization is the hard boundary at API, database, storage, and worker layers.
3. **Customer as data subject.** Customers have their own portal identity and rights; staff act under scoped authority.
4. **Consent is granular.** Storage, AI extraction, AI field mapping, and external submission are separate purposes.
5. **AI output is untrusted.** Schema validation, source attribution, confidence, and human review are mandatory.
6. **Least privilege.** Operators and Reviewers see only assigned customers.
7. **Evidence over assertion.** Consent, approval, and submission produce immutable evidence.
8. **Honest status.** Documentation never claims implementation that does not exist.

## 5. Functional requirements

### 5.1 Organization and staff

- **FR-ORG-01:** A user can create an organization and becomes its Owner.
- **FR-ORG-02:** Owners/Admins can invite staff, assign roles, and revoke membership.
- **FR-ORG-03:** A user may belong to multiple organizations with different roles.
- **FR-ORG-04:** The last Owner cannot be removed or demoted.
- **FR-ORG-05:** Every staff action that changes customer data, roles, consent status, approvals, or submissions is audited.

### 5.2 Customers

- **FR-CUS-01:** Authorized staff can create a customer record under the tenant.
- **FR-CUS-02:** Each customer has a separate profile, documents, consents, applications, and audit history.
- **FR-CUS-03:** Operators and Reviewers can access only assigned customers.
- **FR-CUS-04:** A customer can be invited to a portal identity linked to exactly one customer per organization in MVP.
- **FR-CUS-05:** Customer identity verification level is unresolved; the system must record the verification method and status used.
- **FR-CUS-06:** Customer deletion is a request/soft-delete flow with retention and legal-hold handling.

### 5.3 Document Vault

- **FR-DOC-01:** Authorized users can upload documents to a private bucket.
- **FR-DOC-02:** Every upload creates an immutable version with SHA-256, MIME, size, uploader, and timestamp.
- **FR-DOC-03:** Uploads are validated by size, type, magic bytes, and malware scan before use.
- **FR-DOC-04:** No silent overwrite; a new upload creates a new version.
- **FR-DOC-05:** Downloads use short-lived signed URLs after per-request authorization.
- **FR-DOC-06:** Deletion respects retention, legal hold, and audit requirements.
- **FR-DOC-07:** Document access is limited to Owner/Admin, assigned Operator/Reviewer, or the owning customer.

### 5.4 External application processing

- **FR-APP-01:** Authorized staff can create an application for an allowlisted external website and an existing customer.
- **FR-APP-02:** The application references the external site's existing fields; FormPilot does not author the target form.
- **FR-APP-03:** Staff can map customer profile values and authorized document data to those external fields.
- **FR-APP-04:** An immutable application snapshot captures the exact values and file references to be submitted.
- **FR-APP-05:** Application values retain provenance (staff, AI, import), source reference, and confidence where applicable.
- **FR-APP-06:** Submission requires active consent, internal review, exact customer approval, a matching snapshot hash, an enabled integration, and unexpired approval.
- **FR-APP-07:** Export formats for customer data or submission evidence remain unresolved.

### 5.5 AI assistance

- **FR-AI-01:** AI extraction and field mapping run only after active customer consent for the relevant purpose.
- **FR-AI-02:** AI output is schema-validated; invalid output is rejected.
- **FR-AI-03:** Extracted values include source and confidence; unsourced values are marked as needing input.
- **FR-AI-04:** AI may not invent missing personal facts.
- **FR-AI-05:** AI has no access to browser credentials, privileged browser tools, or arbitrary URLs.
- **FR-AI-06:** AI provider, model, prompt version, cost, and outcome are recorded without retaining unnecessary raw PII.
- **FR-AI-07:** Provider selection remains unresolved pending the evaluation in `ai-provider-evaluation.md`.

### 5.6 External submission

- **FR-SUB-01:** Only allowlisted integrations may be targeted; open-web automation is out of scope.
- **FR-SUB-02:** A submission requires active external-submission consent, internal Reviewer approval, customer approval, a matching immutable snapshot hash, and an unexpired approval.
- **FR-SUB-03:** The server revalidates all preconditions immediately before enqueueing and the worker revalidates immediately before acting.
- **FR-SUB-04:** Submission is idempotent; duplicate attempts are prevented or reconciled.
- **FR-SUB-05:** CAPTCHA, OTP, payment, and identity-verification steps are never bypassed; human handoff is required.
- **FR-SUB-06:** A submission produces a receipt, evidence, status, and audit event.
- **FR-SUB-07:** The initial 2–3 integrations are unresolved until the user selects them and ToS/technical feasibility are reviewed.

### 5.7 Consent and approval

- **FR-CON-01:** Customers grant consent per purpose and policy version; staff cannot silently grant or edit it.
- **FR-CON-02:** Consent is revocable, and revocation blocks new jobs, cancels pending jobs, and flags outputs.
- **FR-CON-03:** A service agreement or privacy notice is not automatically consent for AI or submission.
- **FR-CON-04:** Service delivery acceptance is recorded separately from consent, with its own version and evidence.
- **FR-CON-05:** Approval is bound to the exact snapshot, target integration, tenant, customer, and expiry.
- **FR-CON-06:** Any application-data or integration change invalidates prior approvals and requires a new snapshot.

### 5.8 Audit and status

- **FR-AUD-01:** Audit events are append-only and include actor, tenant, action, target, outcome, and request ID.
- **FR-AUD-02:** Customers can see their own consent and approval history, not internal staff notes.
- **FR-AUD-03:** Application status transitions are recorded with actor and reason.
- **FR-AUD-04:** Submission failures and retries are visible to authorized staff and the customer where relevant.

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-01 | Tenant isolation must be tested with at least two organizations, staff, and customers. |
| NFR-02 | Authorization is deny-by-default at API and RLS layers. |
| NFR-03 | Jobs are durable, idempotent, cancellable, and bounded by retry/timeout limits. |
| NFR-04 | Logs are structured and redact PII, secrets, tokens, and document content. |
| NFR-05 | The UI targets WCAG 2.2 AA; Bangla/English localization is unresolved. |
| NFR-06 | RPO/RTO, backup, and restore requirements must be defined before production. |
| NFR-07 | AI and browser costs must have per-tenant/job budgets and alerts. |
| NFR-08 | Security-relevant actions must be auditable without storing unnecessary sensitive data. |

## 7. Success measures (MVP)

- Percentage of applications completed without re-keying customer data.
- AI extraction field accuracy against a reviewed benchmark, with false-positive rate.
- Median time from document upload to reviewer-ready application.
- Consent completion rate and revocation handling time.
- Submission success rate and duplicate-submission rate (target: zero undetected duplicates).
- Number of authorization/tenant-isolation defects found in testing (target: zero in release gate).

These are product measures, not claims of current performance.

## 8. Assumptions and constraints

- Organizations operate in one or more jurisdictions; legal review is pending.
- Customers may have low digital literacy; portal UX must be simple and mobile-friendly.
- External sites may change, block automation, or prohibit it; fallback is manual.
- AI providers may retain data differently; no provider is selected.
- The MVP supports a narrow set of external integrations, not the open web.

## 9. Out of scope (MVP)

Billing, QR workflows, open-web automation, unlimited integrations, multiple AI providers, marketplace, enterprise analytics, marketing automation.

## 10. Decision status

Approved, proposed, unresolved, and deferred items are enumerated in `unresolved-decisions.md`. This document does not approve any open decision by implication.

## 11. Related documents

- [`mvp-scope.md`](mvp-scope.md)
- [`architecture-decisions.md`](architecture-decisions.md)
- [`role-permission-matrix.md`](role-permission-matrix.md)
- [`consent-and-privacy.md`](consent-and-privacy.md)
- [`human-approval-workflow.md`](human-approval-workflow.md)
