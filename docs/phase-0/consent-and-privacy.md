# FormPilot AI — Consent and Privacy

**Status:** Updated for owner-approved AI Application Autopilot direction (2026-12-15); legal questions still unresolved
**Version:** 1.1
**Last updated:** 2026-12-15
**Related:** ADR-012, `human-approval-workflow.md`, `../architecture/ai-application-autopilot.md`, `document-lifecycle.md`
**Implementation state:** Local-safe schema/RPCs/shared contracts/worker consent gate implemented in Step 3 (local only); hosted apply, production API/UI, legal text and full production enforcement remain pending.

---

## 1. Central rule

**Consent is not assumed to be the correct legal basis for every processing activity.** The product records consent where consent is the chosen basis, and records contract/legal-obligation bases separately where applicable. Jurisdiction-specific legal review is required before production.

Consent must be:

- customer-granted,
- purpose-specific,
- policy-versioned,
- informed,
- unambiguous,
- revocable,
- auditable,
- never bundled.

Staff cannot silently grant, edit, or resurrect customer consent. Assisted capture is a controlled exception with evidence.

## 2. Distinctions that must not be collapsed

| Instrument | What it is | What it is not |
|---|---|---|
| **Service agreement** | Contract between the organization and the customer for the service | Not automatically consent for AI processing or external submission |
| **Privacy notice** | Transparency document describing processing, recipients, retention, rights | Not a consent record by itself |
| **Document storage authorization** | Separate authorization to store, validate, scan, and access the customer's documents in the vault (including QR/upload requests) | Not permission to send documents to an AI provider |
| **AI extraction consent** (`ai_extraction`) | Permission to send selected document/content to an AI provider for extraction | Not permission to map/fill values or submit externally |
| **AI field-mapping/autofill consent** (`ai_form_filling`) | Permission for AI to discover/map requirements and prepare/populate application fields from authorized vault/profile data | Not permission for external submission |
| **External submission consent/authorization** (`external_submission`) | Permission/authorization for AI/browser worker to submit an application on the customer's behalf; full autopilot uses recorded standing authorization bound to tenant/agency, site/application scope, policy version, expiry/revocation | Not permission to bypass CAPTCHA/OTP/payment/identity controls; optional approval gate may also be configured |
| **Credential/session handoff authorization** | Permission to use approved assisted login/session handoff (or separately approved encrypted credential vault) for an external site | Not consent for unrelated sites/purposes; raw passwords/OTPs are never stored or logged |

A service agreement may rely on contract as its legal basis; that does **not** automatically authorize AI processing or external automation.

### 2.1 Legal basis matrix

| Processing activity | Proposed instrument | Proposed legal basis | Status |
|---|---|---|---|
| Service delivery / account relationship | `service_agreements` record | Contract | Proposed; legal sufficiency unresolved |
| Document storage / vault processing / QR upload | Separate document-storage authorization | Contract or consent (unresolved) | **Unresolved** |
| AI site discovery & requirement extraction | Public site pages; no customer PII required for discovery; AI provider policy U-02 | Not a customer consent purpose unless PII is sent | **Unresolved** provider policy |
| AI extraction | `consents` for `ai_extraction` | Consent (proposed) | **Unresolved** pending legal review |
| AI-assisted requirements mapping/autofill for existing external forms | `consents` for `ai_form_filling` | Consent (proposed) | **Unresolved** pending legal review |
| External submission (including autopilot auto-submit) | `consents` for `external_submission` (standing authorization bound to scope/policy) | Consent (proposed) | **Unresolved** pending legal review |
| Credential/session handoff for external sites | Separate handoff authorization / approved credential policy | Consent/contract (unresolved) | **Unresolved** pending OD-03/legal |
| Analytics | `consents` for `analytics` | Consent or aggregate basis (unresolved) | Deferred/unresolved |
| Marketing | `consents` for `marketing` | Consent | Deferred |

**Do not treat this matrix as a legal conclusion.** It separates instruments so legal review can decide the basis per jurisdiction. A service agreement acceptance is not stored as a consent record.

## 3. Legal roles (unresolved)

| Role | Proposed interpretation | Status |
|---|---|---|
| Data subject | Customer | Proposed |
| Controller | Organization (business) | Unresolved |
| Processor | FormPilot AI | Unresolved |
| Subprocessors | AI provider, hosting, queue, email, malware scanner | Unresolved |

**U-08:** Controller/processor allocation, DPAs, subprocessor list, cross-border transfer mechanism, and applicable jurisdictions require legal review. No document in this repository should be treated as legal advice.

## 4. Consent purposes

`service_access` is **not** a consent purpose. Service delivery is recorded separately in `service_agreements` under a proposed contract basis. The following purposes are consent-based or authorization-based as noted.

| Purpose | Scope | Required for | Legal basis status | Revocable? |
|---|---|---|---|---|
| `document_storage` | Vault storage/retrieval | Document features | Contract or consent — unresolved | Yes |
| `ai_extraction` | Sending selected document content to AI for extraction | AI extraction | Consent proposed; legal review unresolved | Yes |
| `ai_form_filling` | AI requirements mapping/autofill of application values | Autopilot filling | Consent proposed; legal review unresolved | Yes |
| `external_submission` | Browser automation/auto-submission on customer's behalf under bound authorization | Autopilot submission | Consent proposed; legal review unresolved | Yes |
| `credential_handoff` | Assisted login/session/OTP/CAPTCHA handoff or approved credential vault access | Sites requiring login/account | Consent/contract unresolved; OD-03 | Yes |
| `analytics` | Aggregate/de-identified product improvement | Analytics | Unresolved; deferred | Yes |
| `marketing` | Promotions | Marketing | Consent; deferred | Yes |

Consent for `ai_extraction` must not imply `ai_form_filling` or `external_submission`. Document storage authorization must not imply AI processing. Credential/session handoff must not imply permission for unrelated sites or purposes. Account creation terms/privacy acceptance by a human is separate from platform consents—AI must not silently accept external site terms on the customer's behalf.

## 5. Consent record

| Field | Meaning |
|---|---|
| `id`, `tenant_id`, `customer_id` | Scope |
| `purpose` | Purpose enum |
| `policy_version_id` | Exact policy version |
| `status` | `granted`, `revoked`, `expired` |
| `granted_at`, `expires_at`, `revoked_at` | Lifecycle |
| `capture_method` | `portal`, `assisted_signed`, `guardian` |
| `customer_user_id` | Authenticated customer principal |
| `captured_by_member_id` | Staff member, assisted capture only |
| `evidence_document_id` | Signed form/evidence |
| `ip_hash`, `user_agent_hash` | Minimized technical evidence |
| `signature_hash` | Evidence integrity |
| `policy_text_hash` | Exact text shown |
| `created_at` | Record creation |

The raw consent token, if any, is never stored; only a hash.

**Service agreement acceptance is recorded in `service_agreements`, not in `consents`.** It has its own version, evidence, and status. It must not be queried as AI/submission consent.

## 6. Capture methods

### 6.1 Customer portal (preferred, proposed MVP)

1. Customer authenticates via magic link + OTP.
2. Portal shows purpose-specific, plain-language explanation and the exact policy version.
3. Controls are unticked by default; AI and submission are separate.
4. Customer confirms; system records policy hash, timestamp, customer user, minimized IP/UA.
5. Customer can view history and revoke.

### 6.2 Assisted signed (proposed exception, disabled by default)

1. Staff witnesses the customer signing a consent document.
2. Evidence is uploaded to the vault.
3. A second staff witness is recommended/required (U-05).
4. System records `assisted_signed`, capturing staff, evidence hash, and customer identity evidence.
5. Customer is notified where contact details exist.
6. Assisted capture cannot be used to create retroactive consent for an already-run job.

### 6.3 Service agreement acceptance

1. Customer accepts the current service agreement version in the portal, or staff captures a signed agreement with evidence.
2. Record `service_agreements` with version, capture method, evidence hash, timestamp.
3. Acceptance is contractual evidence, not consent for AI/submission.
4. A new material agreement version requires acceptance before continued service, subject to legal review.

### 6.4 Guardian (unresolved)

A verified guardian may consent for a minor or incapacitated customer. Relationship evidence, age verification, and jurisdiction rules are unresolved (U-06).

### 6.5 Not accepted

- Checkbox buried in terms.
- Staff verbal assurance without evidence.
- API key or automation acting as consent.
- Reusing a previous consent for a new purpose/policy version.

## 7. Enforcement gates

| Action | Required authorization | Additional gate |
|---|---|---|
| Store/read/upload profile and documents (portal/QR) | `service_agreements` acceptance + `document_storage` authorization | Role/assignment or own-customer RLS |
| Send document content to AI | `ai_extraction` consent | Current policy version |
| AI map/discover requirements/autofill values | `ai_form_filling` consent | Current policy version; AI provider policy U-02 |
| External submission (autopilot) | `external_submission` authorization/consent | Snapshot hash + approved integration + expiry/revocation + any configured approval gate; no CAPTCHA/OTP/payment/identity bypass |
| Login/session/OTP/CAPTCHA handoff or credential vault | `credential_handoff` authorization (or approved credential policy) | Job/tenant/site scope; human handoff for protected controls |
| Analytics | `analytics` consent or approved aggregate basis | Aggregate/de-identified only |
| Marketing | `marketing` consent | Separate opt-in; deferred |

Checks occur:

1. At job creation / action request.
2. At job execution start.
3. Immediately before any external side effect.
4. At approval consumption.

A granted consent revoked between checkpoints must stop the job.

## 8. Consent revocation races

Consent revocation is a state transition, not a UI toggle.

### Race A — job queued, then revoked

- Revocation transaction marks consent `revoked`, increments `customer.consent_epoch`, cancels queued jobs for affected purposes, and writes audit.
- Worker sees `cancel_requested_at` and aborts before acting.

### Race B — worker running, then revoked

- Worker checks `consent_epoch` and active consent immediately before the external action.
- If changed, abort, record `consent_revoked`, quarantine partial output, and do not submit.

### Race C — approval consumed concurrently with revocation

- Submission transaction locks application/consent rows or compares epochs atomically.
- If consent is no longer active, submission fails closed.

### Race D — revocation after successful submission

- Submission cannot be recalled. The system records the revocation, informs the customer, and blocks further processing. Staff receive a task.

### Race E — staff attempts to re-grant

- Staff cannot insert customer consent. Any new grant requires customer action or an audited assisted-capture flow with fresh evidence.

## 9. Revocation behavior

1. Mark consent revoked; audit event.
2. Cancel/block pending jobs for that purpose.
3. Flag generated outputs `consent_revoked`; block further use.
4. Notify staff and customer (channel unresolved).
5. Determine deletion vs quarantine under retention/legal hold (U-07).
6. If already submitted, disclose irreversibility and record the event.
7. Do not delete audit/evidence needed to prove the revocation.

## 10. Expiry and versioning

- Consent validity periods are unresolved (U-31; distinct from approval expiry U-17).
- Policy text is immutable per version; material changes require re-consent.
- Consent references the exact policy version and text hash.
- Expired consent is treated as absent.
- A consent for an old policy version cannot authorize processing under a new material policy.

## 11. Customer rights

| Right | Proposed mechanism | Status |
|---|---|---|
| Access | Portal view + export | Proposed |
| Correction | Customer RPC for designated fields; staff correction otherwise | Proposed |
| Deletion | Request → retention → hard delete; legal hold exception | Unresolved |
| Consent withdrawal | Portal revoke | Proposed |
| Complaint | Contact route | Unresolved |
| Portability | Export format unresolved | Unresolved |

## 12. Data minimization and retention

- Send only necessary document pages/excerpts to AI.
- Redact unrelated PII where feasible.
- Store AI outputs only as long as needed for review/audit.
- Audit events store references/hashes, not document contents.
- Retention periods for documents, AI runs, approvals, submissions, audit, and consent evidence beyond the approved seven-day account-deletion requirement remain open; legal-hold override is not approved.

## 13. Audit events

Every consent grant, revocation, expiry, denial, re-consent, assisted capture, and policy-version change emits an audit event. Service agreement acceptance/revocation emits its own audit event, separate from consent. Each event includes actor, tenant, customer, purpose or agreement version, outcome, and request ID.

## 14. Unresolved legal and product questions

- U-05 assisted consent evidence/witness standard.
- U-06 guardian/minor process.
- U-07 seven-day account deletion is approved (2026-12-14); broader retention, legal-hold override, and backup erasure remain open.
- U-08 controller/processor/DPA/jurisdictions.
- U-31 consent validity periods.
- U-33 service agreement template/versioning and whether document storage is contract- or consent-based.
- Whether customer identity verification is sufficient to attribute consent.
- Cross-border transfer mechanism.
- Whether analytics can use aggregate data without consent.

## 15. Local implementation state (updated 2026-12-16)

Local-only Step 3 work implements the consent foundation described in this document:

- Versioned immutable `consent_policies` and purpose-specific `consents` tables with customer/tenant RLS, portal/assisted capture evidence constraints, status lifecycle guards, `consent_epoch`, and append-only `organization_audit_events` entries.
- Customer-session grant/revoke RPCs bound to `auth.uid()`/`app.current_customer_id()`; service-role assisted capture requires active authorized staff and same-customer evidence; `consent_check` enforces active policy version/purpose/expiry/revocation; staff cannot directly write consent tables or forge portal grants.
- Shared contracts and the AI worker consent gate check `ai_extraction` and `ai_form_filling` separately at job start and immediately before provider invocation; no external AI provider is enabled by default.
- Append-only `ai_runs` metadata records provider/model/prompt version/outcome/hashes/references only; worker audit submissions never include raw document text or PII.

Not implemented yet: legal policy text/DPA/jurisdiction approvals (U-02/U-08/U-31/U-33), customer consent portal UI, hosted migration apply/RLS verification, production API-mediated consent/audit/context/queue ports, actual external AI provider adapter, orchestrator job cancellation on revocation, `service_agreements` recording flow, guardian capture process, and production revocation notification delivery. This section is an implementation status note, not a legal conclusion.
