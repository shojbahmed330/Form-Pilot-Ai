# FormPilot AI — Phase 0 Summary

**Status:** Phase 0 documentation consolidated; Phase 1 not started
**Version:** 1.0
**Last updated:** 2026-12-12
**Primary reference:** [`answer.md`](../../answer.md) v0.2
**Implementation state:** No code, SQL, Supabase, cloud, or deployment exists.

---

## 1. What Phase 0 produced

Phase 0 now has 20 consolidated documents under `docs/phase-0/`, covering product, scope, architecture, tenancy, database, RLS, roles, consent, documents, AI, automation, approval, threat model, API, hosting, Phase 1 planning, open decisions, and the technical audit.

Existing audit reports were not modified. The `answer.md` v0.2 baseline was preserved, with a separate remediation report appended.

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
- **Automation:** separate isolated Playwright worker; allowlist; SSRF controls; no CAPTCHA/OTP/payment bypass; idempotent submission.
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
11. **Snapshots bind customer and integration; approvals reference `approval_request_id`.** Custom forms have null integration and cannot be externally submitted.
12. **Service delivery is recorded in `service_agreements`, not consent.** Document storage legal basis remains unresolved.
13. **Document processing and retention states are separate enums** with defined transitions.
14. **Application `needs_review` and job retry semantics are aligned** with their enums.
15. **U-03 split into U-03A–E** so Phase 1 tooling decisions are explicit.

## 5. Remaining unresolved decisions

Highest-impact:

- **U-01:** exact 2–3 external sites and ToS.
- **U-02:** AI provider/model/region/retention.
- **U-03A–E:** Node/package manager, API framework, queue, worker runtime, production hosting.
- **U-04:** customer identity verification.
- **U-05/U-06:** assisted consent and guardian/minor process.
- **U-07/U-08:** retention/legal hold and controller/processor/DPAs.
- **U-16:** solo-operator review.
- **U-17:** approval expiry.
- **U-19/U-23:** file limits and submission evidence retention.

Full register: [`unresolved-decisions.md`](unresolved-decisions.md).

## 6. Security and database gaps

### Database

- No schema, migrations, RLS, storage policies, functions, triggers, or indexes exist.
- Composite FK and tenant-consistency constraints are designed but not implemented.
- No pgTAP/RLS tests exist.
- No backup/restore plan is validated.
- No generated TypeScript types exist.

### Security

- No authentication, authorization, consent, approval, audit, or worker controls exist.
- No threat-model validation, pen test, or dependency scan has run.
- No secret manager or environment separation exists.
- No CSRF/CSP/rate-limit implementation exists.
- No cross-tenant tests exist.
- AI/automation vendor security terms are unverified for FormPilot's use case.

### Product/legal

- External site ToS not reviewed.
- Legal basis/controller-processor roles not decided.
- Customer identity assurance not decided.
- Retention/deletion/portability not decided.
- Solo-operator policy unresolved.

## 7. Phase 1 readiness

**Conditionally ready.** Phase 1 can start only after:

1. Approval of the Phase 0 baseline (or a documented list of changes).
2. Decision on U-03A Node/package manager (and preferably U-03B–E baseline).
3. Acceptance of the monorepo and trust-boundary decisions (P-11, P-20–P-22).
4. Confirmation that Phase 1 remains foundation-only (no product features, SQL, or cloud).

Phase 1 does **not** require U-01, U-02, U-04, or U-07, but those block later phases.

## 8. Consistency review

Performed:

- All 19 original Phase 0 documents exist, plus the technical audit.
- ERD, data dictionary, and RLS cover the same 32 tables.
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

## 9. Actions not performed

- No application code.
- No SQL or migrations.
- No package installation or `package.json` changes.
- No Supabase connection or cloud resource.
- No deployment.
- No external website automation.
- No credential access.
- No application implementation files.
- `answer.md` baseline preserved; remediation report appended.
- Documentation changes committed/pushed as part of the remediation operation.

## 10. Next step

Review the technical audit. If approved, resolve U-03A Node/package manager and authorize Phase 1 foundation work. No code or cloud changes should begin before that approval.
