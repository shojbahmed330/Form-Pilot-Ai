# Phase 3 — UI Screen Matrix

**Status:** Audit inventory. No screen was built or modified.
**Date:** 2026-12-14
**Baseline:** `00e092cf444a8aa3bec5b17700f962730da0c6b6`
**Companion:** [`phase-3-complete-ui-audit.md`](phase-3-complete-ui-audit.md)

## Status and priority definitions

| Value | Meaning |
|---|---|
| **COMPLETE** | Implemented, connected to real data where required, tested, and matches the approved requirement for this slice |
| **PARTIAL** | Implemented but missing required data, states, actions, or permission behavior |
| **PLACEHOLDER** | Route renders an intentional coming-soon/empty shell; no business data or action |
| **MISSING** | No route/component exists |
| **BLOCKED** | Cannot be safely built until an approval/dependency is resolved |
| **NOT_REQUIRED** | Not part of the approved MVP/product scope |

Priority: **P0** = foundation/security prerequisite; **P1** = required MVP workflow; **P2** = supporting/operational; **P3** = later/polish.

> A page component existing is **not** sufficient for COMPLETE. Profile is PARTIAL because verification/avatar/consent are absent; Documents is PARTIAL because it is metadata-only; auth screens are COMPLETE only for their implemented slice.

---

## Shared / shell

| Role | Screen | Route | Current Status | Functional Status | Backend Dependency | Missing Features | Priority |
|---|---|---|---|---|---|---|---|
| Shared | Foundation status | `/` | PLACEHOLDER | Static Gate 1 shell | None | Product entry/redirect; real landing | P3 |
| Shared | Health | `/health` | PARTIAL | Static "ok" | None | API/DB/worker readiness detail; access restriction | P3 |
| Shared | Staff app shell | `/app` | PLACEHOLDER | Public placeholder, no auth guard | Staff auth/role | Guard, layout, role nav, all pages | P0 |
| Shared | Unknown route | any | PARTIAL | Portal not-found or foundation page | None | Global 404; route metadata | P2 |
| Shared | Session loading/error | portal | COMPLETE | Loading, retry, redirect, expiry | Supabase Auth | None for current slice | P1 |
| Shared | Global navigation | portal | PARTIAL | Sidebar/drawer/header | Auth | Role-aware nav; route-change focus | P0 |

---

## Customer Portal

| Role | Screen | Route | Current Status | Functional Status | Backend Dependency | Missing Features | Priority |
|---|---|---|---|---|---|---|---|
| Customer | Registration | `/portal/register` | COMPLETE | Supabase sign-up, confirmation state | Auth trigger/global identity | Assisted-registration entry; consent/verification capture | P1 |
| Customer | Login | `/portal/login` | COMPLETE | Supabase password sign-in | Auth | Account-type denial for staff users; MFA UX if approved | P1 |
| Customer | Forgot password | `/portal/forgot-password` | COMPLETE | Reset email, generic response | Supabase Auth | Rate-limit UX; localization | P1 |
| Customer | Reset password | `/portal/reset-password` | COMPLETE | Recovery session + update | Supabase Auth | Expired-link edge copy; MFA | P1 |
| Customer | Overview | `/portal`, `/portal/overview` | PARTIAL | Live document count only | `customer_document_objects` RLS | Real applications/activity/profile status; truthful copy | P1 |
| Customer | My Profile | `/portal/profile` | PARTIAL | Load/edit/save versioned fields | Profile RPC/tables | Avatar UI, verification state, consent, deletion request | P1 |
| Customer | My Documents | `/portal/documents` | PARTIAL | Read-only metadata + count | `customer_document_objects` | Name/category/MIME/status/review/version; upload/download; filters; pagination | P1 |
| Customer | Document detail | — | MISSING | None | Vault tables/storage | Metadata, scan/review state, application usage, replacement | P2 |
| Customer | Applications | `/portal/applications` | PLACEHOLDER | Coming soon | Applications API/schema | List, statuses, progress, empty/error states | P1 |
| Customer | Application details | — | MISSING | None | Application/snapshot/approval data | Values, documents used, status timeline, staff requests | P1 |
| Customer | Application progress | — | MISSING | None | Status history | Timeline, next action, blockers | P2 |
| Customer | Customer approval | — | MISSING | None | Snapshots/approvals/consent | Review exact snapshot, approve/decline, expiry, audit | P1 |
| Customer | Consent management | — | MISSING | None | Consent policies/grants | Purpose grants, revocation, expiry, evidence | P1 |
| Customer | Access-grant management | — | MISSING | None | Per-application authorization | View/revoke shop/application access, selected scope | P1 |
| Customer | Activity history | `/portal/activity` | PLACEHOLDER | Sample events | Audit events | Customer-safe event list, filters, pagination | P2 |
| Customer | Notifications | — | MISSING | Header bell disabled | Notification service (U-13) | List, read state, preferences | P2 |
| Customer | Account settings | `/portal/settings` | PLACEHOLDER | Coming soon | Auth/profile | Email change, password, sessions, preferences | P2 |
| Customer | Account deletion request | — | MISSING | Backend deletion exists | Deletion RPC/worker | Request, confirmation, pending state, support path | P1 |
| Customer | Support/help | — | MISSING | Menu item disabled | Support channel (unresolved) | Contact route, FAQ, ticket reference | P3 |
| Customer | Logout/session expiry | header | COMPLETE | Sign-out, error, duplicate prevention | Supabase Auth | Global session-expiry notice across tabs | P1 |

---

## Business Owner Workspace

| Role | Screen | Route | Current Status | Functional Status | Backend Dependency | Missing Features | Priority |
|---|---|---|---|---|---|---|---|
| Owner | Owner dashboard | — | MISSING | None | Organization/analytics APIs | KPIs, workload, alerts, recent activity | P1 |
| Owner | Organization/business profile | — | MISSING | None | Organizations/shops | Legal/business details, branding, shops | P1 |
| Owner | Customer list | — | MISSING | None | Customers/links/assignments | Search, filters, pagination, create/import | P1 |
| Owner | Customer detail | — | MISSING | None | Customer/profile/context | Overview, profile, docs, applications, consent, audit | P1 |
| Owner | Staff list | — | MISSING | None | Members/invitations | Status, roles, last active, remove | P1 |
| Owner | Staff invitation | — | MISSING | None | Invitations | Email invite, expiry, accept flow | P1 |
| Owner | Roles & permissions | — | MISSING | None | Membership/role model | View matrix, assign Operator/Reviewer, constraints | P1 |
| Owner | Assignments | — | MISSING | None | Assignments | Assign/unassign operators/reviewers per customer | P1 |
| Owner | Application management | — | MISSING | None | Applications | Queue, filters, status, assignment, escalation | P1 |
| Owner | Document management | — | MISSING | None | Vault/context | Oversight, retention, legal-hold (blocked) | P2 |
| Owner | Integration management | — | MISSING | None | Site integrations/allowlist | Existing-site allowlist enable/disable, kill switch | P1 |
| Owner | Analytics/reports | — | MISSING | None | Analytics | Volume, cycle time, failures, exports | P2 |
| Owner | Audit log | — | MISSING | None | Audit events | Tenant-wide search, filters, export | P1 |
| Owner | Organization settings | — | MISSING | None | Organizations | Locale, defaults, retention | P2 |
| Owner | Security settings | — | MISSING | None | Auth/MFA | MFA policy (U-20), sessions, break-glass absent | P1 |
| Owner | Retention/deletion settings | — | BLOCKED | None | U-07 legal review | Retention policy, legal-hold conflict, backup disclosure | P2 |

---

## Business Admin Workspace

Admin shares layout with Owner but must not inherit Owner-only actions.

| Role | Screen | Route | Current Status | Functional Status | Backend Dependency | Missing Features | Priority |
|---|---|---|---|---|---|---|---|
| Admin | Admin dashboard | — | MISSING | None | Organization/analytics | Same operational overview, no billing/ownership transfer | P1 |
| Admin | Organization profile | — | MISSING | None | Organizations | View/edit non-ownership settings | P2 |
| Admin | Customer list/detail | — | MISSING | None | Customers/links | Same as Owner within tenant | P1 |
| Admin | Staff management | — | MISSING | None | Members | Invite/remove non-Owner; role changes limited | P1 |
| Admin | Roles & permissions | — | MISSING | None | Membership | Operator/Reviewer assignment only; no Owner demotion | P1 |
| Admin | Assignments | — | MISSING | None | Assignments | Assign/unassign | P1 |
| Admin | Application management | — | MISSING | None | Applications | Prepare/assign/queue; cannot record internal approval | P1 |
| Admin | Document oversight | — | MISSING | None | Vault/context | Upload/view per grant; no retention override | P2 |
| Admin | Integration management | — | MISSING | None | Integrations | Enable/disable, kill switch | P1 |
| Admin | Audit log | — | MISSING | None | Audit | Tenant-wide read | P1 |
| Admin | Security settings | — | MISSING | None | Auth/MFA | Session policy; no ownership transfer | P2 |
| Admin | Billing | — | NOT_REQUIRED | None | Billing (U-09) | Owner-only; not in MVP | P3 |
| Admin | Delete organization | — | NOT_REQUIRED | None | — | Owner-only; not in MVP | P3 |

---

## Operator Workspace

| Role | Screen | Route | Current Status | Functional Status | Backend Dependency | Missing Features | Priority |
|---|---|---|---|---|---|---|---|
| Operator | Assigned customer list | — | MISSING | None | Assignments/RLS | Assigned-only list, search, status | P1 |
| Operator | Customer detail | — | MISSING | None | Customer/profile/grant | Profile, docs, applications, consent status | P1 |
| Operator | Customer profile edit | — | MISSING | None | Profile RPC | Allowed-field editing, provenance | P1 |
| Operator | Document access | — | MISSING | None | Vault/grant | View authorized docs, no cross-customer access | P2 |
| Operator | Document upload/review | — | BLOCKED | None | D-07/D-08/U-19R/scheduler | Upload on behalf with consent, scan status, replacement | P2 |
| Operator | Application creation | — | MISSING | None | Applications | Select customer/integration, create draft | P1 |
| Operator | Application preparation | — | MISSING | None | Application values | Field editing, missing info, validation | P1 |
| Operator | AI extraction/mapping | — | BLOCKED | None | U-02/AI provider | Only after AI runtime + consent; no fake UI | P2 |
| Operator | Missing information/validation | — | MISSING | None | Validation contract | Checklists, field errors, required docs | P1 |
| Operator | Drafts | — | MISSING | None | Applications | Draft list, autosave, resume | P2 |
| Operator | Submission preparation | — | MISSING | None | Approval/submission | Preflight, approval status, submit action | P1 |
| Operator | Task queue | — | MISSING | None | Jobs/queue | Assigned tasks, retries, blockers | P2 |
| Operator | Activity history | — | MISSING | None | Audit | Own actions and assigned application history | P2 |

---

## Reviewer Workspace

| Role | Screen | Route | Current Status | Functional Status | Backend Dependency | Missing Features | Priority |
|---|---|---|---|---|---|---|---|
| Reviewer | Review queue | — | MISSING | None | Assignments/applications | Assigned-only queue, priority, age | P1 |
| Reviewer | Application review | — | MISSING | None | Snapshots/values | Read-only prepared data, status, history | P1 |
| Reviewer | Field-level verification | — | MISSING | None | Field values/provenance | Verify/flag per field; no silent edits | P1 |
| Reviewer | Source-document comparison | — | BLOCKED | None | Vault/download (D-08) | Side-by-side source view, signed URL | P2 |
| Reviewer | Correction requests | — | MISSING | None | Review events | Request changes with reasons; invalidates approval | P1 |
| Reviewer | Review comments | — | MISSING | None | Annotations | Internal notes, visibility rules | P2 |
| Reviewer | Internal approval | — | MISSING | None | Approval RPC | Record internal approval; not customer approval | P1 |
| Reviewer | Review history | — | MISSING | None | Audit/approval events | Past reviews, outcomes, re-review triggers | P2 |

---

## Platform Admin Workspace

Not part of the approved MVP scope. All rows are NOT_REQUIRED unless a separate product decision creates the role.

| Role | Screen | Route | Current Status | Functional Status | Backend Dependency | Missing Features | Priority |
|---|---|---|---|---|---|---|---|
| Platform Admin | Platform dashboard | — | NOT_REQUIRED | None | — | Requires approved platform scope | P3 |
| Platform Admin | Organization management | — | NOT_REQUIRED | None | — | Cross-tenant admin is a new trust boundary | P3 |
| Platform Admin | User management | — | NOT_REQUIRED | None | — | Global user administration | P3 |
| Platform Admin | Platform health | — | NOT_REQUIRED | Static `/health` only | — | Real health/monitoring | P3 |
| Platform Admin | System monitoring | — | NOT_REQUIRED | None | — | Metrics/alerts | P3 |
| Platform Admin | Background job monitoring | — | NOT_REQUIRED | None | — | Queue/job visibility | P3 |
| Platform Admin | AI usage/cost | — | NOT_REQUIRED | None | — | Provider/cost dashboard | P3 |
| Platform Admin | Integration registry | — | NOT_REQUIRED | None | — | Global allowlist management | P3 |
| Platform Admin | Security events | — | NOT_REQUIRED | None | — | Cross-tenant security console | P3 |
| Platform Admin | Platform audit | — | NOT_REQUIRED | None | — | Global audit access | P3 |
| Platform Admin | Global configuration | — | NOT_REQUIRED | None | — | Feature flags/config | P3 |

---

## Counts

| Class | Count |
|---|---|
| COMPLETE | 6 |
| PARTIAL | 6 |
| PLACEHOLDER | 5 |
| MISSING | 53 |
| BLOCKED | 4 |
| NOT_REQUIRED | 13 |
| **Total screen rows** | **87** |

Counts are screen-row counts in this matrix, not implementation estimates. “MISSING” includes all unbuilt staff screens and customer workflow screens; absence is confirmed by route/component inspection, not documentation claims.
