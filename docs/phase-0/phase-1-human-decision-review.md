# Phase 1 Human Decision Review — U-07, U-08, U-25, U-33

**Status:** Decision preparation only. No decision is approved by this document.

**Date:** 2026-12-13

**Prepared for:** Project owner

**Scope:** Phase 1 exit decisions required before Phase 2 planning/implementation.

> This document is not legal advice. It separates proposed operational choices from legal questions so qualified counsel can review the legal bases, retention periods, transfer mechanisms, and contract terms. Nothing here records an approval or changes an existing approval record.

---

## 1. Executive Summary

Phase 1 is complete locally and verified on GitHub, but Phase 1 has **not** received human acceptance. Four decisions remain unresolved and are marked as Phase 2 blockers in the project register:

| ID | Decision | Current status | Blocks |
|---|---|---|---|
| U-07 | Retention, legal hold, deletion, backup windows | Unresolved | Phase 2/5/6 |
| U-08 | Controller/processor, DPA, jurisdictions, transfers | Unresolved | Phase 0–2 |
| U-25 | Data residency region | Unresolved | Phase 2/12 |
| U-33 | Service agreement template/versioning and document-storage legal basis | Unresolved | Phase 2–5 |

Source: [`unresolved-decisions.md`](unresolved-decisions.md), rows U-07 (`:82`), U-08 (`:83`), U-25 (`:100`), and U-33 (`:108`).

### Recommended direction (for owner consideration, not approval)

1. **U-08 — Adopt the proposed role model as the working baseline:** organization as controller, FormPilot as processor, customer as data subject, with a counsel-approved DPA/subprocessor and transfer framework. This matches the tenant model and ADR-012 but remains subject to legal review.
2. **U-25 — Prefer one primary operating region** for database, storage, backups, logs, and worker execution, with cross-region processing only after U-08 approves a transfer mechanism. The exact provider region must be verified; no compliance claim is made.
3. **U-33 — Keep the service agreement and document-storage authorization separate.** The service agreement evidences the service relationship; document storage has its own versioned authorization and legal basis; AI, form-filling, and submission consents remain separate.
4. **U-07 — Adopt a configurable retention/legal-hold/backup framework** with provisional operational defaults, not claimed legal minimums. Preserve audit and approval evidence, let legal hold override deletion, and document backup expiry and restore behavior.

### Recommended approval sequence

**U-08 → U-25 → U-33 → U-07**

This order establishes the legal role/transfer framework first, then the region/placement, then the agreement/document-storage instruments, and finally the retention/backup periods that depend on all three. See section 8.

---

## 2. Current Phase 1 Status

| Item | Status |
|---|---|
| Gate 1 — Repository/toolchain | Complete at `8b48b81` |
| Gate 2 — API foundation | Complete at `d89c64c` |
| Gate 3 — Worker foundation | Accepted and committed at `c40fd57` |
| Gate 4 — Task 15 queue foundation | Committed at `c573abf`; Gate 4 complete |
| Current HEAD / remote `main` | `c573abf` locally and on `origin/main` |
| CI | Run `49095506709` — success |
| Security | Run `49095506696` — success |
| Branch protection | `main` is not protected; workflows are not enforced required checks |
| Phase 1 acceptance | **Not yet accepted by the human owner** |
| Phase 2 | Not started |
| Working tree | 12 uncommitted Task 14 remediation files plus the untracked Phase 1 exit report; this review document is new and uncommitted |

Source: [`phase-1-exit-report.md`](phase-1-exit-report.md) and the current Git history. This review does not change Phase 1 acceptance status.

---

## 3. Decision Dependency Map

### 3.1 Cross-decision dependencies

| Dependency | Why it matters | If the earlier decision changes |
|---|---|---|
| **U-07 ↔ U-08** | Legal roles determine who decides retention, responds to deletion requests, preserves legal holds, and bears DPA obligations. Retention periods cannot be finalized without knowing the legal basis and controller/processor allocation. | U-07 periods, hold authority, deletion workflow, and evidence-preservation rules must be revisited. |
| **U-08 ↔ U-25** | Controller/processor roles, subprocessor locations, and transfer mechanisms determine whether a region is acceptable. A region choice made before U-08 may create an avoidable transfer problem. | Hosting region, backup region, worker placement, log location, and subprocessor list must be revisited. |
| **U-07 ↔ U-33** | The service agreement and document-storage instrument determine what evidence must be preserved and for how long. Retention jobs must not delete agreement/evidence records prematurely. | Agreement evidence fields, retention periods, legal-hold behavior, and deletion rules must be revisited. |
| **U-08 ↔ U-33** | Legal roles determine whether service delivery and document storage rely on contract, consent, or another lawful basis, and what the agreement must disclose. | Agreement template, document-storage authorization, privacy notice, and consent separation must be revisited. |
| **U-25 ↔ U-07** | Backup, log, and disaster-recovery placement must match the residency decision; deletion propagation to backups depends on both. | Backup window, secondary region, restore process, and deletion evidence must be revisited. |

### 3.2 Related decisions that are not Phase 2 blockers

These matter to implementation but are not listed as Phase 2 blockers in the current register:

- **U-21** — audit retention/access (Phase 5).
- **U-23** — submission evidence retention (Phase 10).
- **U-24** — organization deletion grace period (Phase 4/6).
- **U-02** — AI provider/model/region/retention (Phase 8).
- **U-03E** — production hosting provider (Phase 1/12; blocks production hosting, not local foundation).
- **U-26 / U-27** — malware scanner and email provider (Phase 6/3/11).
- **U-31** — consent validity periods (Phase 5).

They should be scheduled consistently with the four decisions below, but they do not independently block Phase 2 unless a future approved plan says so.

---

## 4. U-07 Decision Sheet — Data Retention, Deletion, Legal Hold, Backup Windows

### 4.1 Original unresolved question and context

**Question:** What retention periods, legal-hold rules, deletion behavior, and backup windows apply to customer documents, generated documents, application data, audit records, and related evidence?

**Project context:**

- Document lifecycle already defines active/archived/deletion_requested/deleted/purged retention states, soft delete, legal hold, and backup expiry ([`document-lifecycle.md`](document-lifecycle.md), sections 7–11).
- `documents.retention_until`, `documents.retention_status`, and `legal_holds` exist in the data dictionary ([`database-data-dictionary.md`](database-data-dictionary.md), `:176-192`, `:226-239`).
- Audit events are append-only and must not be updated or deleted by application roles ([`architecture-decisions.md`](architecture-decisions.md), ADR-011, `:124-129`; [`database-data-dictionary.md`](database-data-dictionary.md), `:643-664`).
- Backup/deletion concerns include T25: deleted data persisting in backups/logs ([`threat-model.md`](threat-model.md), `:97`).
- NFR-06 requires RPO/RTO, backup, and restore requirements before production ([`product-requirements.md`](product-requirements.md), `:128`).

### 4.2 Why this decision matters

Retention controls privacy risk, storage cost, deletion correctness, audit defensibility, and recovery. An inconsistent policy can delete evidence needed for disputes, retain personal data longer than necessary, or leave deleted data recoverable from backups without disclosure.

### 4.3 Options and trade-offs

| Option | Description | Advantages | Disadvantages |
|---|---|---|---|
| A. Short retention | Aggressive deletion, e.g. 30 days after closure/deletion request | Strong data minimization; lower storage cost | Higher support/dispute risk; limited recovery; may conflict with legal/audit needs |
| B. Balanced operational default | Documents ~90 days after closure/deletion; application/evidence ~365 days; backups ~35 days | Balances privacy, support, and audit needs | Still requires legal review; longer exposure than minimal |
| C. Extended retention | Keep documents/applications 365+ days | Better dispute/audit support | Higher privacy/storage exposure; harder deletion assurance |
| D. Configurable framework | Per-tenant/per-document policy with legal minimums and hold overrides | Flexible for different agency contracts | More complex schema, jobs, UI, and testing; risk of misconfiguration |

**Candidate legal bases are not decided here.** The periods above are proposed operational planning defaults, not legal requirements.

### 4.4 Security, privacy, legal, and operational implications

- **Security:** deletion jobs must be idempotent and audited; restore must reapply retention and legal holds; backups must be access-controlled.
- **Privacy:** minimize retained documents and AI outputs; do not retain document content in logs or audit metadata.
- **Legal:** retention periods and legal-hold authority require counsel review; no period in this document is asserted as legally mandated.
- **Operations:** RPO/RTO, restore drills, backup expiry, deletion propagation, and customer-request handling need runbooks.

### 4.5 Dependencies

- **U-08:** legal roles and DPA obligations determine who decides retention and responds to requests.
- **U-25:** backup/log placement and residency affect deletion propagation.
- **U-33:** agreement and document-storage evidence must be retained consistently.
- **U-21 / U-23 / U-24:** audit retention, submission evidence, and organization deletion grace periods.
- **U-31:** consent evidence retention after revocation.

### 4.6 Consequences of delay

Phase 2 cannot finalize retention columns, deletion jobs, backup policy, restore tests, privacy notices, or customer deletion workflows. Delaying also increases the risk of ad hoc deletion and inconsistent evidence preservation.

### 4.7 Recommendation (not approved)

Adopt **Option D: a configurable retention framework** with provisional operational defaults:

| Data category | Provisional operational default | Status |
|---|---|---|
| Customer-uploaded documents | Active while the customer relationship is active; purge ~90 days after closure or an executed deletion request, unless a legal hold applies | Proposed planning default; legal review required |
| Generated documents / application outputs | Retain ~365 days after final application status or customer closure, unless a hold applies | Proposed planning default; legal review required |
| Application records and approvals | Retain ~365 days after final status; preserve approval evidence longer if counsel requires | Proposed planning default; legal review required |
| Consent and service-agreement evidence | Retain for the period advised by counsel and at least as long as the related relationship/limitation period; never delete while a hold applies | Legal review required |
| Audit events | Append-only; retain at least as long as the longest related evidence period; U-21 must set the exact period; no application-role deletion | U-21 dependency |
| Operational logs | ~30 days, redacted; separate from audit | Proposed operational default |
| Backups | ~35-day rolling window; deletion propagation documented; restore must reapply holds | Proposed operational default; legal review required |

**Rules:**

- Legal hold overrides deletion until released by an authorized Owner/Admin with reason and audit.
- Customer deletion is request → hold check → soft delete → hard delete → backup expiry, with a minimal audit tombstone.
- Approval, audit, and consent-revocation evidence must not be removed by document-retention jobs.
- Restored backups must not bypass retention or legal holds.
- RPO/RTO and restore drills must be defined before production.

### 4.8 Required legal/compliance review

- Confirm whether any retention period is legally mandated.
- Confirm legal-hold authority, release authority, and customer disclosure rules.
- Confirm treatment of audit/approval evidence and backup copies.
- Confirm deletion-request response obligations and exceptions.
- Confirm RPO/RTO and backup deletion disclosure.

### 4.9 Owner decision summary

| Item | Detail |
|---|---|
| Recommended option | Configurable framework with provisional 90-day document, 365-day application/evidence, 35-day backup, and 30-day log defaults |
| Alternatives | Short retention; extended retention; fixed non-configurable policy |
| Main trade-offs | Privacy/storage cost vs support/dispute evidence and recovery |
| Risks of approval | Legal review may change periods; misconfigured tenant policy could over-retain or over-delete |
| Risks of deferral | Phase 2 schema/jobs/backups remain blocked; inconsistent deletion and evidence loss |
| Required legal input | Retention mandates, legal hold, deletion exceptions, audit/evidence preservation, backup disclosure |
| Approval statement | **Not executed.** For owner use only. |

### 4.10 Exact approval questions

1. Do you approve the configurable retention framework and the provisional operational defaults in section 4.7, subject to legal review?
2. Do you approve Owner/Admin legal-hold placement and release, with reason and audit?
3. Do you approve the ~35-day backup window and documented deletion propagation, subject to legal review?
4. Do you approve preserving audit/approval evidence independently of document-retention deletion?
5. Do you authorize counsel to confirm or replace the provisional periods before Phase 2 schema finalization?

### 4.11 Owner approval statement (not executed)

> “I approve U-07 Option D and the provisional retention framework in this review, subject to legal review. I understand that the periods are proposed operational defaults, not established legal requirements.”

Owner signature/date: ______________________

---

## 5. U-08 Decision Sheet — Controller/Processor Roles, DPA, Jurisdictions, International Transfers

### 5.1 Original unresolved question and context

**Question:** Who is the controller, who is the processor, what DPA/subprocessor terms apply, which jurisdictions govern, and what international transfer mechanism is used?

**Project context:**

- The tenant model proposes the organization as operational controller and FormPilot as processor/platform, but marks legal allocation unresolved ([`tenant-model.md`](tenant-model.md), `:146-152`).
- ADR-012 separates service delivery, document storage, AI extraction, AI form filling, and external submission; legal basis remains unresolved ([`architecture-decisions.md`](architecture-decisions.md), `:131-136`).
- Consent-and-privacy marks controller/processor, subprocessors, DPAs, and transfers unresolved ([`consent-and-privacy.md`](consent-and-privacy.md), `:55-64`).
- Hosting criteria require DPA, subprocessor, and residency review ([`hosting-and-environment-decision.md`](hosting-and-environment-decision.md), `:26-38`).

### 5.2 Why this decision matters

The allocation determines privacy-notice content, DPA terms, data-subject-request handling, breach notification, vendor contracts, transfer mechanisms, and liability. An unsupported role assumption can invalidate contracts or create compliance exposure.

### 5.3 Options and trade-offs

| Option | Description | Advantages | Disadvantages |
|---|---|---|---|
| A. Organization controller; FormPilot processor | Agency/operator decides purpose; FormPilot processes on instructions; customer is data subject | Matches tenant model and separation of duties; clear DPA model | Requires counsel confirmation; some platform-level processing may need a separate controller role |
| B. Joint controllership | Organization and FormPilot jointly determine some purposes | May reflect shared product decisions | Higher legal/operational complexity; joint notices and liability |
| C. FormPilot controller for platform services | FormPilot controls platform analytics/marketing or similar | Clear for platform-level processing | Must be narrowly scoped; cannot swallow customer document processing |
| D. Hybrid | Processor for customer work; controller for defined platform processing | Flexible and realistic | Requires precise purpose-by-purpose mapping and legal review |

### 5.4 Security, privacy, legal, and operational implications

- **Security:** processor obligations include confidentiality, access control, incident response, and vendor oversight.
- **Privacy:** privacy notices must state roles, purposes, recipients, transfers, and rights.
- **Legal:** DPAs, subprocessor terms, transfer mechanisms, and breach-notification timelines require counsel; no legal conclusion is made here.
- **Operations:** vendor onboarding, subprocessor register, DPA renewal, incident notification, and data-subject-request workflows must be owned.

### 5.5 Dependencies

- **U-25:** region and transfer mechanism.
- **U-07:** retention/deletion/legal-hold obligations.
- **U-33:** service agreement and document-storage legal basis.
- **U-02 / U-03E / U-26 / U-27:** AI, hosting, scanner, and email subprocessors.
- **U-04 / U-05 / U-06:** identity and consent evidence affect attribution.

### 5.6 Consequences of delay

Vendor contracts and DPAs cannot be finalized; privacy notices cannot be accurate; cross-border transfers cannot be approved; Phase 2 data model and vendor selection may need rework.

### 5.7 Recommendation (not approved)

Adopt **Option D: a purpose-by-purpose hybrid**, with Option A as the default:

- Organization = controller for customer/application processing.
- FormPilot = processor for hosting, storage, queue, AI orchestration, and submission support.
- Customer = data subject.
- Any FormPilot-controlled platform analytics/marketing must be explicitly separated and counsel-approved.
- All subprocessors require a DPA/subprocessor list and transfer review.

This is a proposed working model for counsel, not a legal conclusion.

### 5.8 Required legal/compliance review

- Confirm controller/processor/joint-controller allocation by purpose and jurisdiction.
- Confirm DPA terms, subprocessor approval, breach notification, audit, deletion/return, and liability.
- Confirm international transfer mechanism and jurisdiction-specific requirements.
- Confirm customer/agency/customer-portal roles and privacy-notice content.
- Confirm platform analytics/marketing role separation, if any.

### 5.9 Owner decision summary

| Item | Detail |
|---|---|
| Recommended option | Hybrid: organization controller / FormPilot processor by default; separately defined platform-controller processing if needed |
| Alternatives | Pure processor model; joint controllership; FormPilot controller for platform services |
| Main trade-offs | Clarity and vendor simplicity vs legal precision for mixed purposes |
| Risks of approval | Counsel may reallocate roles; DPA/subprocessor obligations may increase cost |
| Risks of deferral | No enforceable DPA/transfer framework; privacy notices and vendor contracts remain blocked |
| Required legal input | Role allocation, DPA, subprocessors, transfers, breach notification, jurisdiction |
| Approval statement | **Not executed.** For owner use only. |

### 5.10 Exact approval questions

1. Do you approve the proposed default allocation (organization controller, FormPilot processor, customer data subject) as the working model for legal review?
2. Do you authorize a DPA and subprocessor register covering hosting, AI, queue, email, and malware scanning?
3. Do you approve a counsel-selected international transfer mechanism and jurisdiction analysis?
4. Do you approve breach-notification and data-subject-request responsibilities between organization and FormPilot?
5. Do you approve a separate controller role for any FormPilot platform analytics/marketing, if counsel determines one is needed?

### 5.11 Owner approval statement (not executed)

> “I approve U-08 Option D as the working role model for legal review and authorize preparation of DPA, subprocessor, transfer, and breach-notification terms. I understand that legal counsel must confirm the final allocation.”

Owner signature/date: ______________________

---

## 6. U-25 Decision Sheet — Data Residency Region

### 6.1 Original unresolved question and context

**Question:** In which region are the database, document storage, backups, logs, and worker execution located, and what cross-region transfers are permitted?

**Project context:**

- Hosting options list local, EU, and US residency as unresolved; identity documents are sensitive ([`hosting-and-environment-decision.md`](hosting-and-environment-decision.md), `:32`, `:71-79`).
- Backups, PITR, storage recovery, logs, and restore drills are required before production ([`hosting-and-environment-decision.md`](hosting-and-environment-decision.md), `:170-176`).
- AI provider region/retention is U-02; hosting is U-03E; scanner/email vendors affect subprocessor locations.
- No region is legally approved by this document.

### 6.2 Why this decision matters

Residency affects legal transfer obligations, latency, cost, availability, disaster recovery, vendor options, and customer commitments. A region selected before U-08 may require migration or contract rework.

### 6.3 Options and trade-offs

| Option | Description | Advantages | Disadvantages |
|---|---|---|---|
| A. Local/operating-jurisdiction primary region | Primary data, backups, logs, and workers close to the initial customer base | Lower latency; simpler customer narrative; fewer transfers if providers support it | Provider availability/features may be limited; legal compliance must be verified |
| B. EU primary region | Use an EU region for primary data | Strong privacy expectations; mature provider options | Latency/cost for non-EU customers; transfer analysis still required |
| C. US primary region | Use a US region | Broad provider features; cost/availability | Transfer/privacy concerns for non-US customers |
| D. Multi-region / tenant-selected | Tenant chooses a region; data stays regional | Strong residency flexibility | Highest operational complexity; cross-region routing, backups, and support |

### 6.4 Security, privacy, legal, and operational implications

- **Security:** region choice affects data sovereignty, access paths, key management, and incident response.
- **Privacy:** customer documents, database, backups, logs, and worker execution should follow the approved residency model.
- **Legal:** no region is claimed compliant; counsel must verify transfer mechanism and local requirements.
- **Operations:** latency, cost, availability, disaster recovery, provider feature parity, and support hours differ by region.

### 6.5 Dependencies

- **U-08:** controller/processor roles and transfer mechanism.
- **U-03E:** production hosting provider and region availability.
- **U-02:** AI provider processing region.
- **U-07:** backup/log retention and deletion propagation.
- **U-26 / U-27:** scanner/email subprocessors.
- **U-33:** customer-facing residency commitments in the service agreement.

### 6.6 Consequences of delay

Hosting, backup, DPA, and customer commitments remain blocked. Phase 2 schema may need region fields or tenant placement rules; delaying can force migration or contract changes.

### 6.7 Recommendation (not approved)

Adopt **Option A as the provisional target**: one primary region in the operating jurisdiction, with database, document storage, backups, logs, and worker execution in that region. Permit cross-region processing only after U-08 approves a transfer mechanism. If the provider cannot offer a suitable local region, select the counsel-approved nearest region and document the transfer.

No specific provider region is approved by this document.

### 6.8 Required legal/compliance review

- Confirm the operating jurisdiction and customer locations.
- Confirm whether the chosen region satisfies residency/transfer requirements.
- Confirm backup, log, support, and worker-execution locations.
- Confirm AI/scanner/email subprocessor regions.
- Confirm customer-facing residency statements and exceptions.

### 6.9 Owner decision summary

| Item | Detail |
|---|---|
| Recommended option | Single primary region in the operating jurisdiction; same-region backups/logs/workers; cross-region only with U-08 transfer approval |
| Alternatives | EU primary; US primary; multi-region/tenant-selected |
| Main trade-offs | Residency/latency/simplicity vs provider availability, cost, and disaster recovery |
| Risks of approval | Provider may not offer the required region/features; legal review may reject the region |
| Risks of deferral | Hosting, DPA, backups, and customer commitments remain blocked |
| Required legal input | Residency/transfer analysis, subprocessor regions, customer commitments |
| Approval statement | **Not executed.** For owner use only. |

### 6.10 Exact approval questions

1. Do you approve a single primary region in the operating jurisdiction as the provisional target, subject to provider and legal verification?
2. Do you require database, document storage, backups, logs, and worker execution to remain in that region?
3. Do you approve cross-region processing only after U-08 approves a transfer mechanism?
4. Do you approve a documented fallback region if the primary provider cannot meet the requirement?
5. Do you authorize counsel and engineering to verify provider regions before final selection?

### 6.11 Owner approval statement (not executed)

> “I approve U-25 Option A as the provisional single-region target, subject to provider verification and legal review. I understand that no region is approved as legally compliant until counsel confirms it.”

Owner signature/date: ______________________

---

## 7. U-33 Decision Sheet — Service Agreement Template/Versioning and Document-Storage Legal Basis

### 7.1 Original unresolved question and context

**Question:** Who owns and versions the service agreement; how is customer acceptance evidenced; what is the legal basis for document storage; and how do these records relate to consent, approval, and audit?

**Project context:**

- ADR-016 proposes that service delivery acceptance is recorded separately from consent; document storage basis remains unresolved ([`architecture-decisions.md`](architecture-decisions.md), `:172-177`).
- `service_agreements` is a separate table with immutable `agreement_version`, status, acceptance evidence, capture method, and evidence hash ([`database-data-dictionary.md`](database-data-dictionary.md), `:151-172`).
- Consent matrix separates service delivery, document storage, AI extraction, AI form filling, and external submission ([`consent-and-privacy.md`](consent-and-privacy.md), `:41-53`).
- Service agreement acceptance is not AI/submission consent ([`product-requirements.md`](product-requirements.md), FR-CON-03/04, `:107-108`).

### 7.2 Why this decision matters

The service agreement is the contract evidence for the service relationship. Document storage may require a different legal basis. Conflating them with consent or submission approval would weaken purpose limitation, consent integrity, and audit evidence.

### 7.3 Options and trade-offs

| Option | Description | Advantages | Disadvantages |
|---|---|---|---|
| A. Service agreement includes document storage under contract | One contract instrument covers service and storage | Simpler customer flow | Legal basis may not be sufficient; risks conflating service with storage authorization |
| B. Service agreement for service; separate document-storage authorization/consent | Separate versioned instruments; AI/submission remain separate consents | Strong separation and purpose limitation; flexible legal basis | More customer steps and records to manage |
| C. Bundle service, storage, AI, and submission | One broad acceptance | Fewest steps | Highest legal/consent risk; contradicts approved separation principle |

### 7.4 Security, privacy, legal, and operational implications

- **Security:** immutable agreement versions and evidence hashes support tamper evidence.
- **Privacy:** purpose limitation requires document storage, AI, and submission to remain distinct.
- **Legal:** counsel must confirm whether document storage relies on contract or consent; the template and notice must match.
- **Operations:** template ownership, version publication, acceptance capture, revocation, retention, and audit workflows must be defined.

### 7.5 Dependencies

- **U-08:** legal roles and DPA/jurisdiction.
- **U-07:** retention/legal hold/evidence preservation.
- **U-31:** consent validity periods.
- **U-04 / U-05 / U-06:** identity and assisted/guardian acceptance.
- **U-17:** approval expiry is separate from agreement validity.
- **U-23:** submission evidence retention.

### 7.6 Consequences of delay

Phase 2 cannot finalize the service-agreement schema, API, RLS, template versioning, acceptance evidence, or document-storage authorization. A delayed decision increases the risk of conflating service acceptance with AI/submission consent.

### 7.7 Recommendation (not approved)

Adopt **Option B**:

- The organization owns the service-agreement template; FormPilot provides versioned storage and evidence tooling.
- Each accepted version is immutable and retained with customer user, capture method, timestamp, signature/evidence hash, and version.
- Service agreement acceptance authorizes the service relationship only.
- Document storage has a separate, versioned authorization/consent record; counsel confirms whether its basis is contract or consent.
- AI extraction, AI form filling, and external submission remain separate purpose-specific consents.
- Approval and submission authorization remain separate acts.

### 7.8 Required legal/compliance review

- Approve template ownership, versioning, and acceptance evidence.
- Confirm document-storage legal basis (contract vs consent) by jurisdiction.
- Confirm template disclosures, purpose limitation, revocation, and retention.
- Confirm separation from AI/submission consent and approval.
- Confirm assisted/guardian acceptance evidence requirements.

### 7.9 Owner decision summary

| Item | Detail |
|---|---|
| Recommended option | Separate service agreement and document-storage authorization; AI/submission consent remains separate |
| Alternatives | Contract-based document storage in the service agreement; bundled acceptance |
| Main trade-offs | Strong separation and legal clarity vs more customer steps and records |
| Risks of approval | Counsel may require different instruments or template language; more implementation complexity |
| Risks of deferral | Schema/API/RLS/template work blocked; risk of contract/consent conflation |
| Required legal input | Template, document-storage basis, disclosures, evidence, retention |
| Approval statement | **Not executed.** For owner use only. |

### 7.10 Exact approval questions

1. Do you approve organization-owned, versioned service-agreement templates with immutable accepted versions?
2. Do you approve a separate document-storage authorization/consent, with the legal basis confirmed by counsel?
3. Do you approve recording customer user, capture method, timestamp, version, and evidence hash?
4. Do you confirm that service agreement acceptance must not authorize AI extraction, form filling, or submission?
5. Do you approve retaining agreement and document-storage evidence per U-07 and preserving it through legal holds?

### 7.11 Owner approval statement (not executed)

> “I approve U-33 Option B: a versioned service agreement for the service relationship and a separate document-storage authorization, with legal basis confirmed by counsel. Service agreement acceptance is not AI or submission consent.”

Owner signature/date: ______________________

---

## 8. Recommended Approval Sequence

| Order | Decision | Why this order |
|---|---|---|
| 1 | **U-08** — roles, DPA, jurisdictions, transfers | Establishes the legal framework, subprocessor obligations, and transfer constraints. Region and agreement decisions depend on it. |
| 2 | **U-25** — data residency | Selects primary/backup/log/worker placement within the U-08 transfer framework. Avoids choosing a region that later fails legal review. |
| 3 | **U-33** — service agreement and document storage | Defines the customer-facing instruments and evidence fields using the U-08 legal roles and U-25 residency commitments. |
| 4 | **U-07** — retention, legal hold, deletion, backups | Finalizes periods, hold rules, deletion propagation, and backup windows using the instruments and obligations established above. |

**Why this sequence minimizes rework:**

- Approving retention before legal roles or document-storage basis risks setting periods for the wrong records.
- Approving a region before transfer/DPA analysis risks migration or contract rework.
- Approving the service agreement before legal roles risks a template that misstates controller/processor responsibilities.
- U-07 can be drafted in parallel, but final approval should follow U-33 and U-25.

---

## 9. Consolidated Human Approval Checklist

No item below is approved. The owner must explicitly approve each decision and record the date, rationale, and affected documents.

- [ ] **U-08:** I approve the proposed role model (organization controller, FormPilot processor, customer data subject) as the working model, subject to legal counsel confirmation, and authorize DPA, subprocessor, transfer, and breach-notification terms.
- [ ] **U-25:** I approve a single primary region in the operating jurisdiction as the provisional target, with database, storage, backups, logs, and worker execution in-region, subject to provider verification and legal review; cross-region processing requires U-08 approval.
- [ ] **U-33:** I approve organization-owned, versioned service agreements and a separate document-storage authorization, with the legal basis confirmed by counsel; service agreement acceptance is not AI or submission consent.
- [ ] **U-07:** I approve a configurable retention/legal-hold/backup framework with the provisional operational defaults in this review, subject to legal review; legal hold overrides deletion and audit/approval evidence is preserved.
- [ ] **Legal review:** I have received and accepted counsel’s review of legal roles, DPAs, transfers, retention periods, and document-storage basis.
- [ ] **Phase 1 acceptance:** I have separately accepted Phase 1. Approval of U-07/U-08/U-25/U-33 does not itself accept Phase 1.
- [ ] **Phase 2 gate:** I authorize Phase 2 planning/implementation only after the above decisions are recorded and Phase 1 is accepted.

---

## 10. Risks and Deferred Items

| Risk / deferred item | Status | Notes |
|---|---|---|
| Legal review not completed | Open | No legal conclusion is made in this document. |
| Retention periods not legally confirmed | Open | Section 4 defaults are proposed operational values, not mandates. |
| DPA/subprocessor terms not signed | Open | U-08 must define and counsel must review. |
| Region not verified as compliant | Open | U-25 recommends a target, not a compliance claim. |
| Service-agreement template not drafted | Open | U-33 defines the model; counsel must draft/approve. |
| Document-storage basis not legally confirmed | Open | Contract vs consent remains for counsel. |
| Production hosting U-03E | Deferred | Blocks production hosting, not local foundation. |
| AI provider U-02 | Deferred | Affects residency/retention and subprocessors. |
| Queue production vendor | Deferred | U-03C approves contract/foundation only. |
| Docker verification | Unverified | Docker remains unavailable; no image build claim. |
| Branch protection | Disabled | CI/Security passed, but workflows are not enforced required checks. |
| Phase 1 acceptance | Pending | Human acceptance is still required. |
| Phase 2 | Not started | Must not begin from this review. |

---

## 11. Phase 2 Readiness Conditions

Phase 2 should not start until:

1. **U-08 receives explicit owner approval** with a counsel-reviewed role allocation, DPA/subprocessor terms, jurisdiction analysis, and transfer mechanism.
2. **U-25 receives explicit owner approval** with a verified primary region and documented backup/log/worker placement.
3. **U-33 receives explicit owner approval** with an approved service-agreement template/versioning model and document-storage legal basis.
4. **U-07 receives explicit owner approval** with retention periods, legal-hold authority, deletion workflow, backup windows, and restore/deletion propagation rules.
5. **Phase 1 is separately accepted by the human owner.** Approval of the four decisions above does not itself accept Phase 1.
6. Related dependencies are scheduled: U-21 audit retention, U-23 submission evidence, U-24 organization deletion grace, U-02 AI provider, U-03E hosting, U-26 scanner, and U-27 email.
7. The decision register, architecture decisions, privacy/consent documents, and Phase 2 plan are updated consistently after approval.

No approval is recorded by this document. Phase 2 remains blocked pending explicit human decisions.
