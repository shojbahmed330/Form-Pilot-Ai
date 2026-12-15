# FormPilot AI — Product Requirements

**Status:** Owner direction updated 2026-12-15 to **AI Application Autopilot**; supersedes manual Operator field-entry and mandatory staff-review assumptions. Product/legal/security decisions listed in `unresolved-decisions.md` still require resolution.
**Version:** 1.2
**Last updated:** 2026-12-15
**Primary reference:** [`product-scope-correction.md`](product-scope-correction.md), [`../architecture/ai-application-autopilot.md`](../architecture/ai-application-autopilot.md)
**Implementation state:** Partially implemented foundation. Customer portal/staff basics, schema/RLS, snapshots and approvals exist from Tasks 1–20. AI Application Autopilot (site discovery, requirements/gap analysis, QR document requests, AI extraction/mapping, browser worker, human handoff, automatic submission, submission evidence) is **not implemented**.

---

## 1. Purpose

FormPilot AI is a B2B2C agency and customer application-processing platform for small businesses, shop owners, service providers, and agencies that manage applications on behalf of many customers.

The organization is the tenant. FormPilot AI is an **AI Application Autopilot**: an Operator gives a natural-language instruction (who to apply for, where, and for which program/post), and the AI discovers the target external website and its requirements, compares them with the customer-owned profile/document vault, requests missing documents via a secure QR/upload flow, extracts and maps data, and fills and submits the application through an isolated browser worker according to the configured consent/authorization policy.

FormPilot AI does **not** create target forms or operate a form builder. It processes applications on forms that already exist on external sites.

AI performs end-to-end preparation and submission under policy. AI never invents personal facts, never bypasses CAPTCHA/OTP/payment/identity/access controls, and never grants customer consent on its own.

## 2. Problem

Agencies repeatedly re-key the same customer information into different forms, chase missing documents, and risk submitting inaccurate or unapproved data. Spreadsheets and shared drives provide no tenant isolation, consent evidence, approval trail, or submission receipt.

## 3. Personas

| Persona | Primary need | Success looks like |
|---|---|---|
| **Owner** | Run the business safely and accountably | Complete audit trail, no cross-customer leakage, controllable costs |
| **Admin** | Manage staff, customers, and settings | Fast onboarding, clear permissions, low support load |
| **Operator** | Send one instruction per application and supervise automation | AI discovers requirements, collects missing documents, fills and submits; operator handles exceptions and handoffs |
| **Reviewer** | Optional policy-based verification for high-risk/approval-gated sites | Review snapshot, sources, confidence flags; approve or return when a gate is configured |
| **Customer** | Control their own data | Grant/revoke consent and authorization, upload missing documents via QR, monitor status, approve exact snapshot when policy requires |
| **Platform operator** | Operate a reliable, lawful service | Stable jobs, bounded costs, incident readiness |

## 4. Product principles

1. **AI executes end-to-end; humans govern.** AI performs discovery, requirements analysis, extraction, filling, and submission. Human control is enforced through customer consent/authorization, optional approval gates, human handoff for security controls, and kill switches—not manual field re-keying.
2. **Tenant isolation by construction.** Organization is the hard boundary at API, database, storage, and worker layers.
3. **Customer as data subject.** Customers have their own portal identity and rights; staff act under scoped authority.
4. **Consent is granular.** Vault storage/processing, AI extraction, AI mapping/autofill, external submission, and credential/session handoff are separate purposes; customers grant/revoke them.
5. **AI output is validated and attributed.** Schema validation, source attribution, confidence, and safe defaults are mandatory; AI never invents missing personal facts.
6. **Least privilege.** Operators and Reviewers see only assigned customers; AI/worker access is job-scoped.
7. **Evidence over assertion.** Consent, authorization, submissions, receipts, and handoffs produce immutable evidence.
8. **No control bypass.** CAPTCHA, OTP/MFA, payment, identity verification, rate limits, and website access controls are never bypassed; jobs pause for human handoff or manual-assisted fallback.
9. **Honest status.** Documentation never claims implementation that does not exist.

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

### 5.4 AI Application Autopilot (owner direction)

- **FR-APP-01:** Operator can instruct FormPilot in natural language to apply for a customer to a target institution/site/program/post; AI produces a structured plan and asks clarification when ambiguous.
- **FR-APP-02:** AI discovers the target website/form and extracts required fields, formats, documents, deadlines, and blockers in the background with source/confidence metadata.
- **FR-APP-03:** Requirements are versioned per integration; AI must not fabricate a requirement not supported by the site.
- **FR-APP-04:** AI compares requirements with the customer-owned profile/document vault and produces a gap report.
- **FR-APP-05:** Missing documents trigger a secure QR/short-lived upload request; customer uploads enter the vault after validation/scan and automation resumes automatically.
- **FR-APP-06:** AI extracts and maps authorized vault/profile data to exact external fields with provenance/confidence; never invents personal facts.
- **FR-APP-07:** An immutable snapshot captures exact values/file references/integration/program to be submitted; any change invalidates stale authorization/approval.
- **FR-APP-08:** AI submits automatically according to the configured consent/authorization policy (full autopilot, or optional approval gate for configured sites/risk tiers).
- **FR-APP-09:** Export formats for customer data or submission evidence remain unresolved.

### 5.5 AI assistance

- **FR-AI-01:** AI site discovery, document extraction, and field mapping/autofill run only with the required active customer consents/authorization and approved AI provider configuration (U-02).
- **FR-AI-02:** AI output is schema-validated; invalid/unsourced output is rejected or marked needing input.
- **FR-AI-03:** Extracted/mapped values include source reference and confidence.
- **FR-AI-04:** AI may not invent missing personal facts or silently accept terms/privacy/consent.
- **FR-AI-05:** AI/browser worker executes only within approved integration specs/snapshots/URL patterns; no arbitrary URL/credential access outside policy.
- **FR-AI-06:** AI provider, model, prompt version, cost, and outcome are recorded without retaining unnecessary raw PII.
- **FR-AI-07:** Provider/model/region/retention selection is unresolved pending U-02 evaluation.
- **FR-AI-08:** Page/document content is untrusted; AI must not follow instructions embedded in external content (prompt-injection protection).

### 5.6 External submission

- **FR-SUB-01:** Execution targets approved/enabled site integrations from the registry; AI may discover candidate sites, but live submission requires ToS/risk approval and an enabled integration.
- **FR-SUB-02:** Submission requires active required customer consents/authorization, matching immutable snapshot/hash/integration, and any policy-configured approval gate; full autopilot requires recorded standing authorization.
- **FR-SUB-03:** Server/orchestrator revalidates preconditions before enqueue and worker revalidates in an authorization boundary immediately before external dispatch.
- **FR-SUB-04:** Submission is idempotent; duplicate/uncertain attempts are prevented or reconciled with `needs_review` rather than blind retry.
- **FR-SUB-05:** CAPTCHA, OTP/MFA, payment, and identity-verification steps are never bypassed; human handoff/session handoff or manual-assisted fallback is required.
- **FR-SUB-06:** A submission produces a receipt, redacted evidence, status, notification, and audit events.
- **FR-SUB-07:** Initial site integrations/site-discovery scope require owner/legal decision (OD-02, U-01); AI-discovered drafts do not auto-enable live submission.

### 5.7 Consent and authorization

- **FR-CON-01:** Customers grant consent/authorization per purpose and policy version (vault/AI/submission/handoff); staff cannot silently grant or edit it.
- **FR-CON-02:** Consent is revocable; revocation blocks new jobs, stops queued/running jobs before dispatch, and records outcome/evidence after dispatch.
- **FR-CON-03:** A service agreement or privacy notice is not automatically consent for AI or submission.
- **FR-CON-04:** Service delivery acceptance is recorded separately from consent, with its own version and evidence.
- **FR-CON-05:** Authorization/approval is bound to the exact snapshot, integration, tenant, customer, site/program, and expiry.
- **FR-CON-06:** Any application-data, document, integration, or program change invalidates stale authorization/approval and requires a new snapshot.

### 5.8 AI Application Autopilot orchestration (owner direction)

- **FR-AUTO-01:** Durable orchestrator manages instruction → discovery → requirements → gap → QR/document wait → fill → submission → evidence, with resumable states.
- **FR-AUTO-02:** Site integrations are versioned with field maps, URL patterns, auth method, ToS/risk status, selectors, success signal, and kill switch.
- **FR-AUTO-03:** Login/account creation supports approved mechanisms (official API/OAuth, private kiosk/session handoff, remote handoff, or separately approved encrypted credential vault) without exposing passwords/OTP.
- **FR-AUTO-04:** Human handoff supports CAPTCHA/OTP/MFA/payment/identity/terms/unexpected-field pauses with full audit.
- **FR-AUTO-05:** Job evidence includes redacted screenshots/hashes, confirmation reference, timestamps, integration revision, and actor/worker attribution; retention per U-23.
- **FR-AUTO-06:** Kill switches exist per integration/tenant/global; selector drift/canary checks disable unstable integrations.

### 5.9 Audit and status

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

- Percentage of applications completed end-to-end after a single Operator instruction without manual field entry.
- Missing-document QR/upload completion rate and time-to-ready.
- Automation handoff rate and successful resume rate.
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
