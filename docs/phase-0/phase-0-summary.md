# FormPilot AI — Phase 0 Summary

**Status:** Phase 0 documentation consolidated; Phase 1 Gates 1–4 complete and Gate 5A customer-domain contracts implemented locally; Task 14 Phase 1 exit review awaiting human acceptance

> **Current implementation status (2026-12-13):** Phase 1 Gate 1 is committed and pushed at `8b48b81`; Gate 2 is committed and pushed at `d89c64c`; Gate 3 is accepted and committed at `c40fd57`; Gate 4 Task 15 is committed at `c573abf` and Gate 4 is complete. Gate 5A customer-domain contracts are implemented locally with 26 focused tests; the Phase 2 transition plan is proposed but not authorized. Gate 2 CI and Security passed. U-03B, U-03D, U-34, U-35, and U-03C (queue contract) are approved. The Task 14 Phase 1 exit review report is produced and awaiting human acceptance; Phase 1 is not yet accepted. Production queue backend selection remains deferred. Worker entrypoints run in explicit health-only mode. The local token implementation uses the approved **v2 contract (U-35 / A-25)**; v1 tokens are rejected. Durable shared replay/revocation providers, an authenticated API context provider, and runtime job execution remain unimplemented or test-only; Docker builds are unverified. Production queue backend selection and U-03E remain unresolved; Playwright is deferred. Historical Phase 0 findings below remain unchanged.
**Version:** 1.0
**Last updated:** 2026-12-13
**Primary reference:** [`answer.md`](../../answer.md) v0.2
**Implementation state:** Gate 1, Gate 2, Gate 3, and Gate 4 foundations exist and are committed. Gate 5A contracts, local customer identity/profile and deletion migrations, and a WIP customer portal foundation exist. The Task 14 Phase 1 exit review awaits human acceptance. No production queue backend, durable replay/revocation provider, AI provider call, browser automation, external-site submission, or production deployment exists. Local Supabase testing is not production verification.

---

## 1. What Phase 0 produced

Phase 0 now has 20 consolidated documents under `docs/phase-0/`, covering product, scope, architecture, tenancy, database, RLS, roles, consent, documents, AI, automation, approval, threat model, API, hosting, Phase 1 planning, open decisions, and the technical audit.

Phase 0 audit history is preserved. Later approval and remediation records are appended as dated notes rather than rewriting earlier findings; the `answer.md` v0.2 baseline was preserved, with a separate remediation report appended.

## 2. Document index

| # | Document | Purpose |
|---|---|---|
| 1 | [`product-requirements.md`](product-requirements.md) | Vision, personas, functional/non-functional requirements |
| 2 | [`mvp-scope.md`](mvp-scope.md) | In/out of scope, acceptance criteria |
| 3 | [`architecture-decisions.md`](architecture-decisions.md) | ADRs and corrections to v0.2 |
| 4 | [`tenant-model.md`](tenant-model.md) | Organization tenancy, customer principals, invariants |
| 5 | [`database-erd.md`](database-erd.md) | Logical ERD and relationships |
| 6 | [`database-data-dictionary.md`](database-data-dictionary.md) | Columns, types, constraints, enums |
| 7 | [`rls-policy-matrix.md`](rls-policy-matrix.md) | Per-table RLS and storage policies |
| 8 | [`role-permission-matrix.md`](role-permission-matrix.md) | Capability matrix and separation of duties |
| 9 | [`consent-and-privacy.md`](consent-and-privacy.md) | Purpose consent, legal caveats, revocation |
| 10 | [`document-lifecycle.md`](document-lifecycle.md) | Upload, scan, version, retention, deletion |
| 11 | [`ai-provider-evaluation.md`](ai-provider-evaluation.md) | Objective provider comparison; no selection |
| 12 | [`browser-automation-policy.md`](browser-automation-policy.md) | Allowlist, credentials, SSRF, evidence |
| 13 | [`human-approval-workflow.md`](human-approval-workflow.md) | Dual approval, snapshot hash, expiry, replay |
| 14 | [`threat-model.md`](threat-model.md) | STRIDE threats, abuse cases, test mapping |
| 15 | [`api-contract.md`](api-contract.md) | Endpoint outline and authorization |
| 16 | [`hosting-and-environment-decision.md`](hosting-and-environment-decision.md) | Hosting options, environments, secrets |
| 17 | [`phase-1-implementation-plan.md`](phase-1-implementation-plan.md) | Foundation tasks and acceptance criteria |
| 18 | [`unresolved-decisions.md`](unresolved-decisions.md) | Approved/proposed/unresolved/deferred register |
| 19 | `phase-0-summary.md` | This summary |
| 20 | [`phase-0-technical-audit.md`](phase-0-technical-audit.md) | Remediation findings, corrections, validation, readiness |

## 3. Architecture summary

- **Tenant:** organization; every tenant row has `tenant_id`.
- **Staff:** Owner, Admin, Operator, Reviewer; assignment-scoped access for Operator/Reviewer.
- **Customer:** tenant-owned record + first-class portal principal; not a staff role.
- **Consent:** customer-granted, purpose-specific, versioned, revocable; service agreement/privacy notice are not treated as AI/submission consent.
- **Approval:** internal Reviewer approval + customer approval + active submission consent + immutable snapshot hash + unexpired + server revalidation.
- **Documents:** private buckets, immutable versions, SHA-256, scan before use, signed downloads.
- **AI:** server-side provider-neutral adapter; schema-validated; source/confidence; no browser access; provider unresolved.
- **Automation:** separate isolated AI/Browser worker runtime; Playwright deferred; allowlist; SSRF controls; no CAPTCHA/OTP/payment bypass; idempotent submission.
- **Audit:** append-only, actor-attributed, redacted.

## 4. Important corrections to v0.2

1. **Internal approval is Reviewer-only.** Owner/Admin cannot approve by virtue of role. This removes the contradictory “✓ C” entries.
2. **Solo-operator self-review is not approved.** Default requires a distinct Reviewer; the exception is U-16.
3. **Added missing entities:** `invitations`, `customer_profile_fields`, `approval_requests`, `application_status_history`, `legal_holds`.
4. **Customer profile edits use allowlisted RPCs**, not direct table updates.
5. **Service agreement/privacy notice are not consent** for AI or submission; legal basis remains unresolved.
6. **Customer portal sees a restricted organization view**, not the full organization row.
7. **Document deletion is soft/retention-based**; Operators cannot delete.
8. **Approval requests are single-use, expiring, and bound** to snapshot + integration.
9. **Assignment-scoped access is approved**, not merely proposed.
10. **RLS is defense-in-depth**, not a replacement for API authorization.
11. **Snapshots bind customer and integration; approvals reference `approval_request_id`.** External applications require an enabled integration; there is no custom-form submission path.
12. **Service delivery is recorded in `service_agreements`, not consent.** Document storage legal basis remains unresolved.
13. **Document processing and retention states are separate enums** with defined transitions.
14. **Application `needs_review` and job retry semantics are aligned** with their enums.
15. **U-03 split; U-03A, U-03B, U-03C (queue contract), U-03D, U-34, and U-35 approved:** Node 26 LTS (baseline 26.13.0, policy 26.x), pnpm 12.27.0, pnpm workspace monorepo, exact pinning; Fastify 5.12.9 API framework; separate AI/Browser worker runtime with Playwright deferred; EdDSA job-token contracts v1 and v2; queue producer/consumer contract and test-only foundation with no production vendor selected. U-03E and production queue backend selection remain unresolved.
16. **Approval lifecycle added:** append-only `approval_events` distinguishes immutable evidence, current validity, and revocation/expiry history; Phase 1 gates are staged.
17. **Submission authorization boundary added:** serialized approval/application lock transaction writes `authorized` before external action; revocation after external start is reconciled, not claimed as rollback.
18. **Job cancellation/uncertain outcome semantics defined:** queued/running-before-start cancellation, `needs_review` after uncertain external action, no blind retry.
19. **Gate 3 shared job-token contract defined:** versioned claims, issuer/audience, key rotation, replay protection; U-34 approved as A-24. Gate 3 implementation remains separately authorized.
20. **Revocation/authorization lock protocol aligned:** both lock applications then approvals in ascending ID order, with bounded retry/fail-closed; crash recovery distinguishes dispatch intent, issued request, and confirmed submission; worker event identity is job-bound.

## 5. Remaining unresolved decisions

Highest-impact:

- **U-01:** exact 2–3 external sites and ToS.
- **U-02:** AI provider/model/region/retention.
- **U-03E:** production hosting. Production queue backend selection is also deferred; U-03C approves the queue contract/foundation only.
- **U-04:** customer identity verification.
- **U-05/U-06:** assisted consent and guardian/minor process.
- **U-07/U-08:** retention/legal hold and controller/processor/DPAs.
- **U-16:** solo-operator review.
- **U-17:** approval expiry.
- **U-19/U-23:** file limits and submission evidence retention.
- **U-31:** consent validity periods.
- **U-33:** service agreement template and document-storage legal basis.

Full register: [`unresolved-decisions.md`](unresolved-decisions.md).

## 6. Security and database gaps

### Database

- Local Phase 2 schema, migrations, RLS, functions, triggers, and indexes are applied to a disposable local Supabase/PostgreSQL 17.12 database. Hosted Supabase has no applied migration.
- Composite FK and tenant-consistency constraints were applied and exercised by the local RLS/deletion tests.
- Both SQL RLS test plans passed locally; no pgTAP suite exists.
- A restore-protection design and local simulation exist; managed Supabase backup/restore behavior is not validated, and seven-day physical backup deletion is **not guaranteed**.
- No generated TypeScript types exist.

### Security

- No complete production authentication, authorization, consent, approval, or audit flow exists. WIP portal auth components and local RLS tests exist.
- No threat-model validation or penetration test has run; dependency audit is configured.
- No secret manager or production environment separation exists.
- No CSRF/CSP/rate-limit implementation exists.
- Local cross-tenant/customer RLS tests exist; production multi-tenant validation does not.
- AI/automation vendor security terms are unverified for FormPilot's use case.

### Product/legal

- External site ToS not reviewed.
- Legal basis/controller-processor roles not decided.
- Customer identity assurance not decided.
- Retention/deletion/portability not decided.
- Solo-operator policy unresolved.

## 7. Phase 1 readiness

**Conditionally ready; staged.**

- **Gate 1 — Repository/Toolchain:** complete at `8b48b81`; U-03A is approved. May create repo structure, workspace config, shared config, minimal web shell, basic CI, env/test scaffolding.
- **Gate 2 — API Foundation:** complete at `d89c64c`; U-03B is approved (Fastify 5.12.9). API skeleton, foundational tests, and API workspace/build/CI integration are implemented.
- **Gate 3 — Worker Foundation:** Gate 3 is accepted and committed at `c40fd57`. U-03D and U-34 are approved. It uses mock identity, a mock issuer, and a mock/in-memory queue; Playwright and real queue integration are deferred.
- **Gate 4 — Queue Integration:** U-03C is approved for the queue contract/foundation; Task 15 is committed at `c573abf` and Gate 4 is complete. Production queue backend selection remains deferred. Task 14 Phase 1 exit review awaits human acceptance.
- **Production hosting:** after U-03E approval; does not block local Gate 1.

Every gate requires explicit human approval. Node 26 LTS, pnpm 12.27.0, Fastify 5.12.9, the worker runtime, the job-token contracts v1 and v2, and the queue contract/foundation are approved; Playwright is deferred; pg-boss remains proposed and is not approved by U-03C. Phase 1 does **not** require U-01, U-02, U-04, or U-07, but those block later phases.

## 8. Consistency review

Performed:

- All 19 original Phase 0 documents exist, plus the technical audit.
- ERD, data dictionary, and RLS cover the same 33 tables.
- RLS predicates match the role matrix.
- API authorization mirrors RLS and adds business-rule checks.
- Consent gates appear in AI and worker workflows.
- Approval rules match the submission workflow.
- Unresolved dependencies are listed.
- No document claims implementation.

Known limitations:

- AI provider comparison is based on public terms, not FormPilot benchmarks.
- No code-level or runtime validation was possible.
- No legal review has occurred.
- External site feasibility is unknown.

## 9. Actions not performed during the Phase 0 consolidation

> This section is a point-in-time record. Later Phase 2 local migrations and the WIP portal are documented separately and do not retroactively change this Phase 0 record.

- No application code.
- No SQL or migrations.
- No package installation or `package.json` changes.
- No Supabase connection or cloud resource.
- No deployment.
- No external website automation.
- No credential access.
- No application implementation files were added during the Phase 0 documentation work; Gate 1 later added the foundation shell.
- `answer.md` baseline preserved; prior remediation report remains.
- Previous remediation committed at `0f03c0e`; Gate 1 committed/pushed at `8b48b81`; Gate 2 committed/pushed at `d89c64c`.

## 10. Next step

Review the technical audit. Gate 1 is complete at `8b48b81`; Gate 2 is complete at `d89c64c`; Gate 3 is accepted and committed at `c40fd57`; Gate 4 Task 15 is committed at `c573abf` and Gate 4 is complete. U-03B, U-03D, U-34, U-35, and U-03C (queue contract) are approved. The Task 14 Phase 1 exit review report awaits human acceptance; Phase 1 is not yet accepted. Production queue backend selection remains deferred. Playwright is deferred; U-03E remains unresolved.
