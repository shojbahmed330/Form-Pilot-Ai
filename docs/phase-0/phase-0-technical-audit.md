# FormPilot AI — Phase 0 Technical Audit and Remediation

**Status:** Documentation remediation complete; Phase 1 Gates 1–4 implemented and committed; Gate 5A customer-domain contracts implemented locally; Task 14 Phase 1 exit review awaiting human acceptance

> **Current implementation status (2026-12-13):** Phase 1 Gate 1 is committed and pushed at `8b48b81`; Gate 2 is committed and pushed at `d89c64c`; Gate 3 is accepted and committed at `c40fd57`; Gate 4 Task 15 is committed at `c573abf` and Gate 4 is complete. Gate 5A customer-domain contracts are implemented locally with 26 focused tests; the Phase 2 transition plan is proposed but not authorized. Gate 2 CI and Security passed. U-03B, U-03D, U-34, U-35, and U-03C (queue contract) are approved. The Task 14 Phase 1 exit review report is produced and awaiting human acceptance; Phase 1 is not yet accepted. Production queue backend selection remains deferred. Worker entrypoints run in explicit health-only mode. The local token implementation uses the approved **v2 contract (U-35 / A-25)**; v1 tokens are rejected. Durable shared replay/revocation providers, an authenticated API context provider, and runtime job execution remain unimplemented or test-only; Docker builds are unverified. Production queue backend selection and U-03E remain unresolved; Playwright is deferred. Historical audit findings and readiness statements below remain as of 2026-12-12 and are superseded by this note and later decision records.
**Version:** 1.0
**Date:** 2026-12-12
**Baseline commit:** `b3ac53b049f8f8650974cba24e7c483ed955e43a`
**Scope:** `docs/phase-0/`, `README.md`, and the appended remediation report in `answer.md`
**Implementation state:** Gate 1 and Gate 2 foundations exist; no worker, queue, SQL, schema, Supabase cloud, authentication login flow, AI, or browser automation exists.

---

## 1. Audit scope and method

This audit reviewed the Phase 0 documentation set for internal consistency and implementation readiness. It checked:

- approval and snapshot binding;
- document lifecycle states versus database enums;
- application, job, and submission state machines;
- consent and legal-basis separation;
- role matrix versus RLS and API authorization;
- Phase 1 tooling decisions and README instructions;
- ERD versus data dictionary versus RLS;
- unresolved-decision traceability.

This is a **documentation audit**, not a penetration test or runtime validation. No code or database exists to test.

## 2. Executive summary

The Phase 0 set was directionally sound but not internally coherent enough to start Phase 1. The most serious defects were:

1. Approval records were not fully bound to an originating approval request, customer, or target integration.
2. Service delivery was represented as a consent purpose, conflating contract and consent.
3. Document lifecycle states used terms that did not exist in the database enum.
4. Application and job state diagrams referenced states missing from their enums.
5. U-03 bundled unrelated tooling decisions, blocking Phase 1.
6. Several RLS/role statements contradicted each other.

These are corrected in the documents. No product architecture decision was changed without recording it; unresolved legal/product questions remain unresolved.

## 3. Findings

### Critical

#### C-01 — Approval/snapshot/integration binding was incomplete

**Original issue:** `application_snapshots` had no `customer_id` or `integration_id`; `approvals` had no `approval_request_id`; custom-form behavior was undefined; integration changes did not explicitly invalidate approvals.

**Correction:**
- Added `customer_id` and nullable `integration_id` to `application_snapshots`.
- Added `customer_id`, `integration_id`, and `approval_request_id` to approval records/requests.
- Defined composite FKs and transactional/trigger validation for tenant/customer/application/snapshot/integration consistency.
- Made approval requests single-use, expiring, and consumed exactly once.
- Documented that custom-form snapshots have null integration and cannot be externally submitted.
- Documented that any data or integration change creates a new snapshot and revokes approvals.
- Added internal/customer approval IDs to submission attempts.

**Affected:** `database-erd.md`, `database-data-dictionary.md`, `human-approval-workflow.md`, `browser-automation-policy.md`, `threat-model.md`, `api-contract.md`, `rls-policy-matrix.md`.

**Status:** Fixed in documentation. No schema exists; DB constraints remain to be implemented in Phase 2.

#### C-02 — Service delivery was conflated with consent

**Original issue:** `service_access` appeared as a consent purpose, and document storage/AI/submission gates implied a single consent model. This risked treating contract-based service delivery as consent and treating consent as the legal basis for everything.

**Correction:**
- Removed `service_access` from `consent_purpose`.
- Added `service_agreements` as a separate entity for contract/service-delivery acceptance evidence.
- Added a legal-basis matrix distinguishing service delivery, document storage, AI extraction, AI form filling, and external submission.
- Declared legal basis unresolved where legal review is required; no compliance claim is made.
- Added service-agreement RLS, API endpoints, role capabilities, and audit separation.

**Affected:** `consent-and-privacy.md`, `database-erd.md`, `database-data-dictionary.md`, `rls-policy-matrix.md`, `role-permission-matrix.md`, `api-contract.md`, `architecture-decisions.md`, `tenant-model.md`, `product-requirements.md`, `mvp-scope.md`, `threat-model.md`.

**Status:** Fixed in documentation. Legal sufficiency remains unresolved (U-08, U-33).

### High

#### H-01 — Document lifecycle states did not match the database enum

**Original issue:** Lifecycle used `requested_upload`, `validating`, `scanning`, `deletion_requested`, and `purged`, while `document_status` only had `uploaded`, `quarantined`, `available`, `archived`, `deleted`. Processing and retention were mixed in one state.

**Correction:** Split into `document_processing_status` on `document_versions` and `document_retention_status` on `documents`, with explicit transitions and failure handling.

**Affected:** `document-lifecycle.md`, `database-data-dictionary.md`, `database-erd.md`.

**Status:** Fixed in documentation.

#### H-02 — Application and job state diagrams used undefined states

**Original issue:** Application workflow used `needs_review` but the enum did not include it; job retry used `retry_queued`, which was not in `job_status`.

**Correction:** Added `needs_review` to `application_status`; job retry now returns to `queued`; documented manual-review versus retry semantics. Submission attempt state remains distinct.

**Affected:** `database-erd.md`, `database-data-dictionary.md`, `human-approval-workflow.md`, `browser-automation-policy.md`.

**Status:** Fixed in documentation.

#### H-03 — Service-agreement data model was missing

**Original issue:** The docs described a service agreement but had no table, RLS, API, or role capability for it.

**Correction:** Added `service_agreements`, `agreement_status`, `agreement_capture_method`, RLS policies, API endpoints, role rows, and audit separation.

**Affected:** `database-erd.md`, `database-data-dictionary.md`, `rls-policy-matrix.md`, `api-contract.md`, `role-permission-matrix.md`, `consent-and-privacy.md`.

**Status:** Fixed in documentation.

#### H-04 — U-03 bundled unrelated decisions and blocked Phase 1

**Original issue:** One unresolved ID covered Node/package manager, API framework, queue, worker runtime, and production hosting.

**Correction:** Split into U-03A–E; added proposed baseline, compatibility notes, and explicit non-approval language. README now labels pnpm/Node instructions provisional.

**Affected:** `unresolved-decisions.md`, `phase-1-implementation-plan.md`, `hosting-and-environment-decision.md`, `architecture-decisions.md`, `README.md`, `phase-0-summary.md`.

**Status:** Fixed in documentation; decisions remain unresolved.

#### H-05 — RLS and role permissions contradicted each other

**Original issue:** Organization settings were Owner-only in RLS but Owner/Admin in the role matrix; customer assignments were visible to all staff; customer creation used an assignment predicate that cannot apply before creation.

**Correction:** Organization settings now Owner/Admin; assignments visible only to Owner/Admin or the assigned member; customer creation via controlled RPC with transactional assignment. Documented service-agreement RLS.

**Affected:** `rls-policy-matrix.md`, `role-permission-matrix.md`, `api-contract.md`.

**Status:** Fixed in documentation.

#### H-06 — README contradicted the proposed package manager

**Original issue:** README required npm and instructed `npm install`, while Phase 1 proposed pnpm; it also implied an app existed.

**Correction:** README now states no app exists, labels the pnpm/Node baseline provisional, and points to Phase 0 docs and U-03A–E.

**Affected:** `README.md`.

**Status:** Fixed.

### Medium

#### M-01 — Duplicate `application_annotations` entity entry

**Original issue:** The ERD entity catalog contained the table twice.

**Correction:** Removed the duplicate; annotations are now a single table with RLS/API coverage.

**Affected:** `database-erd.md`, `database-data-dictionary.md`, `rls-policy-matrix.md`, `api-contract.md`.

**Status:** Fixed.

#### M-02 — Approval request status was untyped

**Original issue:** `approval_requests.status` was free text.

**Correction:** Added `approval_request_status` enum and partial unique pending request constraint.

**Affected:** `database-data-dictionary.md`, `database-erd.md`, `human-approval-workflow.md`.

**Status:** Fixed in documentation.

#### M-03 — Customer portal organization visibility was too broad

**Original issue:** RLS allowed customers to select the full `organizations` row.

**Correction:** Base table is staff-only; customers use a restricted view/RPC for name/logo.

**Affected:** `rls-policy-matrix.md`.

**Status:** Fixed in documentation.

#### M-04 — Internal annotations had no persistence design

**Original issue:** The role matrix allowed annotation, but no table/API existed.

**Correction:** Added `application_annotations` with RLS and API endpoints.

**Affected:** `database-erd.md`, `database-data-dictionary.md`, `rls-policy-matrix.md`, `api-contract.md`.

**Status:** Fixed in documentation.

#### M-05 — Threat-model controls lagged the new binding

**Original issue:** Threat controls for approval tampering/replay did not mention approval request IDs or integration binding.

**Correction:** Updated T03/T09/T11/T12; added T39 (integration mismatch) and T40 (service agreement treated as consent).

**Affected:** `threat-model.md`.

**Status:** Fixed in documentation.

#### M-06 — Phase 1 tooling compatibility was not explained

**Original issue:** The plan proposed Node/pnpm/Fastify/pg-boss without tradeoffs or compatibility notes.

**Correction:** Added a proposal table with reasoning, tradeoffs, pg-boss connection caveat, Playwright runtime constraint, and pnpm/CI note.

**Affected:** `phase-1-implementation-plan.md`, `hosting-and-environment-decision.md`.

**Status:** Fixed in documentation; decisions remain proposed.

### Low

#### L-01 — Inconsistent integration field naming

**Original issue:** `site_integration_id` on applications versus `integration_id` elsewhere.

**Correction:** Standardized on `integration_id` across applications, snapshots, approval requests, approvals, and submission attempts.

**Affected:** `database-data-dictionary.md`, `database-erd.md`.

**Status:** Fixed.

#### L-02 — Decision register duplicated tooling recommendations

**Original issue:** P-15/P-16/P-17 overlapped U-03 without a clear distinction.

**Correction:** Removed duplicate P rows; added P-21/P-22 recommendations for the remaining proposals; P-20 was later superseded by approved A-21.

**Affected:** `unresolved-decisions.md`.

**Status:** Fixed.

#### L-03 — README linked outdated planning docs

**Original issue:** README pointed to old audit/roadmap docs and not the consolidated Phase 0 set.

**Correction:** Updated links and status language.

**Affected:** `README.md`.

**Status:** Fixed.

## 4. Affected documents summary

| Document | Change type |
|---|---|
| `database-erd.md` | Snapshot/approval/integration binding; service agreements; state alignment; duplicate removal |
| `database-data-dictionary.md` | New columns/tables/enums; document state split; approval request binding |
| `rls-policy-matrix.md` | Service agreements; approval/snapshot RPC-only writes; role/RLS corrections |
| `human-approval-workflow.md` | Approval request/integration/customer binding; external application snapshots; state semantics |
| `browser-automation-policy.md` | Worker token/precondition binding; approval request IDs |
| `document-lifecycle.md` | Split processing/retention states; transitions; failure handling |
| `consent-and-privacy.md` | Legal-basis separation; service agreements; purpose changes |
| `architecture-decisions.md` | ADR-005/012/015 updates; ADR-016; corrections C-11–C-15 |
| `role-permission-matrix.md` | Service agreement capabilities; correction |
| `api-contract.md` | Service agreement endpoints; approval/snapshot binding; error codes |
| `tenant-model.md` | Service agreement in hierarchy/ownership |
| `product-requirements.md` | Separate service agreement/consent requirements |
| `mvp-scope.md` | Service agreement in scope |
| `threat-model.md` | Approval binding threats; T39/T40 |
| `unresolved-decisions.md` | U-03A–E decision records (U-03A approved); U-33; P-19/P-21/P-22 |
| `phase-1-implementation-plan.md` | Tooling decision records; U-03A approved |
| `hosting-and-environment-decision.md` | U-03A approved; U-03B–E compatibility notes |
| `phase-0-summary.md` | New corrections, document index, readiness |
| `README.md` | Provisional pnpm/Node status; Phase 0 links |

## 5. Remaining unresolved decisions

- **U-01:** exact 2–3 external sites and ToS.
- **U-02:** AI provider/model/region/retention/DPA.
- **U-03B–E:** API framework, queue, worker runtime, production hosting. U-03A (Node/pnpm) is approved.
- **U-04:** customer identity verification.
- **U-05/U-06:** assisted consent and guardian/minor process.
- **U-07/U-08:** retention/legal hold and controller/processor/DPAs.
- **U-16:** solo-operator review.
- **U-17:** approval expiry.
- **U-19/U-23:** file limits and submission evidence retention.
- **U-31:** consent validity.
- **U-33:** service agreement template/versioning and document-storage legal basis.
- **U-34:** shared job-token contract v1 approval (Gate 3).

No recommendation above is an approval.

## 6. Security and architecture risks

- The remediation is documentation-only; no RLS, constraint, trigger, or test exists.
- Approval binding depends on DB constraints/triggers plus API/worker revalidation; both must be implemented and tested.
- Service agreement legal sufficiency and document-storage basis remain unresolved.
- Customer identity assurance remains unresolved, weakening consent/approval attribution.
- AI provider and external-site security terms remain unverified.
- Cross-tenant isolation is designed but untested.
- The worker, AI adapter, audit pipeline, and storage policies do not exist.
- No penetration test, dependency scan, backup restore, or load test has run.

## 7. Phase 1 readiness assessment

**Conditionally ready; staged.**

1. Gate 1 (Repository/Toolchain) may start after **separate explicit human authorization**. U-03A is approved (Node 26 / pnpm 12.27.0); Gate 1 remains unstarted.
2. Gate 2 (API Foundation) requires U-03B.
3. Gate 3 (Worker Foundation) requires U-03D plus U-34 approval of a frozen shared job-token contract v1; Gate 3 may use a mock issuer, otherwise Gate 2 is a prerequisite.
4. Gate 4 (Queue Integration) requires U-03C.
5. Production hosting requires U-03E; it does not block Gate 1.

Every gate requires explicit human approval. U-03A is approved; U-03B–E and U-34 remain unresolved. Node 26 LTS and pnpm 12.27.0 are approved; Fastify, Playwright, and pg-boss remain proposals. Phase 1 is **blocked** from production and Phase 2 schema work until database and legal decisions progress.

## 8. Work not performed

- No application code.
- No SQL, migrations, schema, RLS, functions, triggers, or indexes at the time of this Phase 0 audit. Later Phase 2 migrations were applied and RLS-tested only on a disposable local stack.
- No package installation or `package.json` changes.
- No Supabase or cloud connection.
- No deployment.
- No external website automation.
- No credential access.
- No runtime build, typecheck, or test.
- No penetration test.
- No modification of existing audit reports; `answer.md` v0.2 content preserved with a separate appended report.

## 9. Remediation checklist

| Item | Status |
|---|---|
| Approval bound to tenant/customer/application/snapshot/type/approver | Documented |
| Snapshot bound to a required external target integration | Documented |
| Approvals reference originating approval request | Documented |
| Approval requests single-use/expiring/replay-resistant | Documented |
| Composite FKs/transactional validation specified | Documented |
| Data/integration change invalidates approval | Documented |
| Internal/customer approvals separate | Preserved |
| Approval evidence/validity/revocation history separated | Documented |
| Phase 1 gates staged | Documented |
| Document processing/retention states split | Documented |
| Application `needs_review` / job retry aligned | Documented |
| Service agreement separated from consent | Documented |
| Legal basis marked unresolved | Documented |
| U-03 split into A–E | Documented |
| README/package manager consistency | Fixed |
| ERD/data dictionary/RLS table sets align | Passed: 33/33/33 |
| Links and secret scan | Passed: 0 broken links, 0 secret-pattern hits |
| Git diff reviewed | Passed: documentation-only; `git diff --check` clean except CRLF warnings |
| Documentation committed/pushed | Previous remediation at `0f03c0e`; current final fixes uncommitted pending review |

## 10. Validation results

| Check | Result |
|---|---|
| Original 19 documents present | 19/19 present; 20 total including this audit |
| ERD/data dictionary/RLS table sets | 33 tables in each; no set differences |
| Duplicate entity catalog rows | 0 |
| Mermaid/relationship catalog | 45/45; no duplicates |
| Approval actor identity | Worker events require authenticated `job_id`/`actor_worker_id`; client actor input rejected |
| Relative Markdown links | 0 broken |
| Application/job state alignment | `needs_review` present; job retry uses `queued` |
| Document state alignment | All processing/retention states present in enums |
| Approval request states | pending/approved/declined/expired/revoked present |
| Approval lifecycle | `approval_events` created/revoked/expired; current validity cache; append-only |
| Submission authorization | Serialized `authorized` attempt before external start; uncertain outcomes `needs_review` |
| Gate 3 token contract | U-34 shared versioned claims; Gate 2 prerequisite if not frozen |
| Phase 1 gates | Staged Gate 1–4 + production hosting; U-03A approved; U-03B–E/U-34 unresolved |
| Approval binding markers | `approval_request_id`, `customer_id`, `integration_id`, single-use, custom-form documented |
| Consent separation | `service_access` appears only in explanatory/audit text, not the enum |
| README package manager | pnpm provisional; no standalone `npm install`; no app-exists claim |
| Secret/PII pattern scan | 0 hits on changed Markdown |
| Implementation files changed | 0 (no `.ts`, `.tsx`, `.js`, `.json`, `.sql`) |
| `package.json` changed | No |
| `git diff --check` | No whitespace errors; CRLF conversion warnings only |
| Build/typecheck/tests | Not run; no application exists |
| Supabase/cloud/deployment | Not accessed |

**Limitation:** This is static documentation validation. It is not a runtime test, penetration test, or legal review.

## 11. Final consistency amendment — 2026-12-12

The following three post-audit fixes were applied without rewriting prior findings:

1. **Phase 1 staged gates:** Gate 1 requires U-03A (approved) plus separate Gate 1 authorization; Gate 2 U-03B; Gate 3 U-03D plus U-34 (job-token contract); Gate 4 U-03C; U-03E gates production hosting only. Every gate requires explicit approval. Proposed technologies remain proposals.
2. **Approval request relationship:** added `APPROVAL_REQUESTS ||--o| APPROVALS : creates` and a relationship-catalog row (1:0..1, restrict delete, `(tenant_id, approval_request_id)`).
3. **Approval lifecycle:** added append-only `approval_events` (created/revoked/expired), with current validity transactionally maintained, immutable evidence, revocation job cancellation, and worker revalidation. Threat T41 added.

Validation after these fixes: 33 tables align across ERD/data dictionary/RLS; 0 duplicate entity rows; 0 broken links; 0 secret-pattern hits; no implementation files changed. These changes remain uncommitted pending human review.

## 12. Final four architecture-consistency corrections — 2026-12-12

1. **Submission approval/revocation boundary:** added a serialized authorization transaction (application + approval row locks) that writes `submission_attempts.status='authorized'` with `authorized_at` before any external request. Revocation committed first blocks authorization; revocation after `external_started` cannot roll back the external action and must reconcile.
2. **Job cancellation/uncertain outcomes:** defined queued, running-before-start, external-started, uncertain, and confirmed outcomes. Uncertain outcomes use `needs_review`, no blind retry, and reconciliation before any new authorization.
3. **Approval event concurrency:** added `approvals.last_event_sequence`; event function locks the approval row, allocates `sequence_no`, inserts the event, and updates the status cache in one transaction. Terminal states are mutually exclusive; concurrent revoke/expire has a deterministic winner.
4. **Gate 3 token contract:** Gate 3 requires U-03D plus U-34 approval/freeze of the shared job-token contract v1 (issuer/audience, claims, short expiry, `kid` rotation, `jti` replay protection, fail-closed verification). Gate 3 may use a mock issuer; if the contract is not frozen, Gate 2 is a prerequisite.
5. **Lock protocol/crash recovery/actor identity:** authorization and revocation share application→approval ascending-id locks with bounded retry/fail-closed. Added a five-case crash-recovery matrix distinguishing dispatch intent, issued request, and confirmed submission. `approval_events.job_id` binds worker events to an authenticated tenant-scoped job; client actor input is never trusted.

No table count change (33). Mermaid/catalog relationships remain aligned at 45/45. These changes remain uncommitted pending human review.

## 13. U-03A decision record — 2026-12-12

**Status:** Approved by the user.

- Node.js 26 LTS.
- Initial baseline: Node.js `26.13.0`.
- Runtime policy: Node.js `26.x`.
- pnpm `12.27.0`.
- pnpm workspace monorepo.
- Exact version pinning in project and CI configuration.

U-03A is removed from the unresolved register and recorded as A-21. U-03B (API framework), U-03C (queue), U-03D (worker runtime/hosting), U-03E (production hosting), and U-34 (job-token contract) remain unresolved. Gate 1 still requires separate explicit human authorization; no package/workspace/CI files or Phase 1 work were created.

## 14. U-03B decision record — 2026-12-13

**Status:** Approved by the user.

| Field | Approved value |
|---|---|
| Decision ID | U-03B |
| Approved baseline | A-22 |
| Subject | API framework |
| Selected framework | Fastify |
| Version | `5.12.9` |
| Runtime baseline | Node.js `26.13.0` |
| Package manager | pnpm `12.27.0` |
| Approval date | 2026-12-13 |

**Rationale:** Fastify v5.12.9 CI tests Node 20, 22, 24, and 26; first-class TypeScript support; schema-first validation and serialization; plugin encapsulation for staff/portal/internal authorization boundaries; Pino-based structured logging; `app.inject()` testing; low operational complexity.

**Not approved by U-03B:** `@fastify/rate-limit`, `@fastify/helmet`, `@fastify/cors`, `@fastify/under-pressure`, `fastify-type-provider-zod`, `@fastify/swagger`, OpenAPI generation, additional logging/observability packages, rate-limit values or shared storage, authentication implementation, database integration, Supabase cloud resources, and product endpoints.

**Caveats:** Fastify's public LTS table still lists Node 20/22 for v5, but v5.12.9 CI includes Node 26; add a Node `26.13.0` smoke test. No Fastify dependency is installed and no API code exists. Gate 2 still requires separate explicit human authorization.

U-03B is removed from the unresolved register and recorded as A-22 and ADR-018. U-03C (queue), U-03D (worker runtime/hosting), U-03E (production hosting), and U-34 (job-token contract) remain unresolved. This record supersedes the 2026-12-12 statements above that U-03B was unresolved; those historical statements are preserved.

## 15. U-03D decision record — 2026-12-13

**Status:** Approved by the user.

| Field | Approved value |
|---|---|
| Decision ID | U-03D |
| Approved baseline | A-23 |
| Subject | Worker runtime and isolation model |
| Runtime | Node.js `26.13.0` |
| Package shape | One `apps/worker` package with separate AI Worker and Browser Worker entrypoints/containers |
| Approval date | 2026-12-13 |

**Approved scope:** AI Worker has no browser automation; Browser Worker has no AI provider credentials; neither worker has application DB or Supabase service-role credentials; state changes are API-mediated; Gate 3 uses mock worker identity, mock claim/lease, and mock/in-memory queue; initial Browser Worker concurrency is one job per container; worker logging uses a minimal safe logger with recursive redaction; graceful shutdown, lease handling, job-scoped temp files, resource limits, and health are part of Gate 3.

**Deferred:** Playwright `1.66.0`, `@playwright/test`, browser launch, external-site automation, production worker identity, real queue, AI provider calls, and production hosting.

**Caveats:** Gate 3 implementation is authorized and implemented locally but uncommitted; commit/push requires separate authorization. Production identity and hosting remain unresolved. Playwright must not be installed until separately approved.

U-03D is removed from the unresolved register and recorded as A-23 and ADR-019. U-03C (queue) and U-03E (production hosting) remain unresolved. This record supersedes the 2026-12-12 statements above that U-03D was unresolved; those historical statements are preserved.

## 16. U-34 decision record — 2026-12-13

**Status:** Approved by the user.

| Field | Approved value |
|---|---|
| Decision ID | U-34 |
| Approved baseline | A-24 |
| Subject | Shared job-token contract v1 |
| Signing | EdDSA using Ed25519 only |
| Issuer / audience | `formpilot-api` / `formpilot-worker` |
| Token version | `1` |
| Approval date | 2026-12-13 |

**Approved contract:** EdDSA/Ed25519 JWT; `kid` is the RFC 7638 JWK thumbprint; default lifetime 300 seconds; 30-second clock skew; maximum 15 minutes; claim-time issuance; no signed token in queue payloads; `jti` hashes tracked with job ID, attempt, worker ID, lease ID, expiry, and revocation state; reject expired, revoked, superseded, replayed, or lease-mismatched tokens; public JWKS with proposed 90-day overlapping rotation; unknown `kid` fails closed; API/database state revalidation remains authoritative; raw tokens are never logged or placed in URLs, queue payloads, browser storage, logs, or error responses.

**Per-job-type matrix:** `ai_extract` requires `document_version_ids`; `ai_map` requires `form_template_version_id` and may include document references; neither AI job contains submission snapshot, integration, or approval claims. `submit` requires `snapshot_id`, a 64-character `snapshot_hash`, a non-null `integration_id`, and exactly one internal-review and one customer approval, revalidated against database state.

**Not approved by U-34:** token signing/verification implementation, `jose` installation, API internal worker endpoints, production key storage, and production worker identity integration. Gate 3 implementation still requires separate authorization. **Status update (2026-12-13):** separate Gate 3 implementation authorization was granted; `jose@6.3.1` is installed and verification is implemented locally, uncommitted.

U-34 is removed from the unresolved register and recorded as A-24 and ADR-020. This record supersedes the 2026-12-12 statements above that U-34 was unresolved; those historical statements are preserved.
