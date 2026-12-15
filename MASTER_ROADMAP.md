# FormPilot AI — Master Roadmap

**Status:** Living roadmap created in Task 20 from verified repository state.
**Baseline:** `e6f12893257f369da6709ed42a2e6ebc8abf43fd` plus Task 20 (`716aece6796701cda6ff67656d3ab842978d7af4`) and Task 19 A5 continuation (`695fbe253f9f6089c2044c1bad299cc912d92189`).
**Date:** 2026-12-15

> This file did not exist before Task 20. It consolidates verified status and the implementation sequence. Customer Document Vault approvals (`docs/architecture/customer-document-vault-owner-decisions.md`) remain; the owner approved the **AI Application Autopilot** direction (A-28, 2026-12-15), which supersedes conflicting manual field-entry/staff-approval workflow assumptions. Authoritative architecture: [`docs/architecture/ai-application-autopilot.md`](docs/architecture/ai-application-autopilot.md).

## 1. Verified implementation state

| Area                 | Verified state                                                                                                                                                                                                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository           | React 19 + Vite + TS web; Fastify API foundation; worker foundation; shared contracts; 21 local migrations (all 21 hosted applied)                                                                                                                                                                               |
| Hosted Supabase      | `rpxyaemdmcxwszulzhuw` linked, active healthy; 21/21 migrations applied; 27 public tables, 24 public policies; new tables 0 rows; local 16/16 SQL RLS pass (hosted rollback RLS rerun for the 10 newly applied suites pending)                                                                                   |
| Customer Portal      | Auth, overview, profile, document metadata, settings, access/revoke, support, applications list/history + snapshot-bound approval UI, activity, notifications; routing/guards/ErrorBoundary; A5 accessible/responsive foundation extended to Task 20 screens                                                     |
| Customer Portal gaps | Document upload/vault/avatar blocked (later phase); live auth unverified (`.env.local` absent)                                                                                                                                                                                                                   |
| Staff workspaces     | StaffApp role-aware workspace: members/roles, invitations create/revoke/accept, assignments, org settings, security & retention settings, immutable audit trail, operator task queue/missing-info, application fields/review history, reviewer verification/review; migrations hosted-applied, local-tested RPCs |
| Document Vault       | Not implemented; design decisions A-27/U-07/U-19/U-26/U-28/U-29 approved; D-08/D-09/D-10/D-11 and U-19R engineering defaults recorded, not owner-approved quotas                                                                                                                                                 |
| Auth/live env        | `.env.local` absent; live browser Supabase auth not verified. Credential rotation postponed by owner until pre-launch; do not block UI development                                                                                                                                                               |
| Quality              | 216 web tests (33 files); lint/typecheck/build/format/link/diff; 16 local SQL RLS suites; hosted schema applied + read-only sanity check passed; A5 continuation headless Chrome 96 route×width samples passed; not a full WCAG audit                                                                            |

## 2. Engineering decisions closed for implementation

D-07 through D-12, U-19R engineering defaults, unresolved classification, and the latest decision status are recorded in:

- `docs/architecture/final-decision-closure.md`
- `docs/architecture/decision-classification.md`
- `docs/phase-0/unresolved-decisions.md`
- `docs/audit/ui-implementation-tracker.md`

Engineering defaults do not create owner approval for legal/business policy items.

### 2.1 Owner-approved AI Application Autopilot direction (A-28, 2026-12-15)

- Operator gives one natural-language instruction; AI discovers the external site/requirements in the background, compares requirements with the customer-owned profile/vault, generates secure QR/upload requests for missing documents, uses AI extraction/mapping to fill forms, and submits automatically under configured consent/authorization policy with evidence/audit.
- Authoritative architecture docs: `docs/architecture/ai-application-autopilot.md`, `docs/architecture/document-requirements-and-qr-upload.md`, `docs/architecture/site-automation-and-human-handoff.md`.
- Updated policy/requirement docs: `product-scope-correction.md`, `product-requirements.md`, `browser-automation-policy.md`, `human-approval-workflow.md`, `consent-and-privacy.md`, `unresolved-decisions.md`.
- Implementation decisions OD-01…OD-08 remain open (auto-submit authority, site discovery/execution policy, credential/session handling, CAPTCHA/OTP/payment/identity handoff UX, QR token policy, AI provider U-02, ToS/evidence retention, high-risk approval).
- Absolute non-bypass rules remain: CAPTCHA, OTP/MFA, payment, identity verification, rate limits, and access controls are never bypassed; jobs pause for human handoff/manual-assisted fallback.

## 3. Implementation sequence

| Step | Work                                                                                                                                                        | Status                                                                                                                                                                                |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Foundation: schema, auth/profile, deletion backend, routing/guards, accessibility                                                                           | Done (Tasks 1–19)                                                                                                                                                                     |
| 2    | Customer Portal real slices: settings, access-grant read/revoke, support                                                                                    | Implemented in Task 20; tests added                                                                                                                                                   |
| 3    | Customer Portal applications/consent/notifications/activity/deletion request                                                                                | Partial: applications/approval with immutable snapshot binding/activity/notifications/grant-revoke/deletion-request real; upload/vault blocked                                        |
| 4    | Organization/member/assignment schema + D-07 server authorization                                                                                           | Schema/RLS hosted-applied + local/hosted tests pass; staff management/invitation/assignment RPCs hosted-applied and locally tested                                                    |
| 5    | Owner/Admin dashboard                                                                                                                                       | Partial/strong: members/invitations/assignments/org settings/security & retention settings/immutable audit trail (hosted-applied; local RPC tests pass)                               |
| 6    | Operator workspace                                                                                                                                          | Partial/strong: application create/submit, field preparation/delete, task queue & missing-information/rejected-field tasks (hosted-applied; local RPC tests pass)                     |
| 7    | Reviewer workspace                                                                                                                                          | Partial/strong: review queue, field verify/reject, internal approval/change request, internal review history (hosted-applied; local RPC tests pass)                                   |
| 8    | Application, snapshot, approval and consent persistence/APIs                                                                                                | Partial: create/submit/internal review/immutable snapshot/customer snapshot-bound approval/notifications/audit RPCs hosted-applied and locally tested; remaining consent APIs pending |
| 9    | Document Vault + private storage + ClamAV pipeline + QR upload foundation                                                                                   | Required for autopilot missing-document flow; D-08/D-09/D-10/D-11/U-19R implementation + legal review pending                                                                         |
| 10   | AI Application Autopilot: site discovery, requirements/gap, QR upload, AI extraction/mapping/autofill, browser worker, human handoff, auto-submit, evidence | Architecture added 2026-12-15 per owner direction (A-28); not implemented; OD-01…OD-08 and prerequisite vault/browser/AI decisions required                                           |
| 11   | E2E, production security checklist, credential rotation                                                                                                     | Pre-launch                                                                                                                                                                            |

## 4. Rules

- Build real screens against real data/contracts; blocked screens show explicit states and are not reported as functional.
- Do not rotate or change Supabase credentials during development; owner completes rotation at pre-launch.
- Keep secrets out of Git and `VITE_*`; RLS/server authorization remains mandatory.
- Autopilot architecture is defined (A-28); implementation must wait for OD-01…OD-08 and prerequisite vault/browser/AI work. Never bypass CAPTCHA/OTP/MFA/payment/identity/access controls; never store/log secrets or OTPs; use human handoff/manual fallback.
