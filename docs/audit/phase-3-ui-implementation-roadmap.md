# Phase 3 — UI Implementation Roadmap

**Status:** Proposed dependency-aware plan. No task in this document is authorized for implementation.
**Date:** 2026-12-14
**Baseline:** `00e092cf444a8aa3bec5b17700f962730da0c6b6`
**Companions:** [`phase-3-complete-ui-audit.md`](phase-3-complete-ui-audit.md), [`phase-3-ui-screen-matrix.md`](phase-3-ui-screen-matrix.md)

> Sequence rule: foundation and authorization prerequisites come first. Do not build screen volume on top of an unguarded shell, direct-browser data access, or undefined role/permission contracts.
>
> Blocked items (D-07, D-08, D-09, U-19R, legal basis, vault implementation, AI/OCR, platform scope) must not be implemented by UI tasks alone.

## Phase A — UI Foundation and Design System

### A1 — Fix UI foundation defects and primitive contracts
- **Objective:** Correct the audited defects before new screens reuse them.
- **Screens/components:** `TextField`, `SelectField`, `Button`, `Alert`, `EmptyState`, `LoadingSkeleton`, `ResponsiveNavigationDrawer`, `PortalHeader`, `PortalLayout`.
- **Dependencies:** None.
- **Sequence:** 1.
- **Acceptance criteria:** Field hint/error IDs are unique and correctly referenced; drawer traps focus and restores it; account menu closes on Escape/outside/navigation; stale "no live data" copy removed or made conditional; unused primitives removed or documented.
- **Testing:** Unit tests for described-by/error IDs, drawer keyboard behavior, menu close, conditional copy; no visual regression.
- **Definition of Done:** Tests pass, lint/typecheck pass, no accessibility regression, primitives documented for reuse.

### A2 — Routing shell, guards, metadata, and error boundary
- **Objective:** Establish a production-shaped routing shell for customer and staff areas.
- **Screens/components:** `App.tsx`, `PortalApp.tsx`, `lib/navigate.ts`, new route metadata helper, `ErrorBoundary`, global 404.
- **Dependencies:** A1; staff auth/role contract (A3) for staff routes.
- **Sequence:** 2.
- **Acceptance criteria:** Public/auth/protected/staff route groups are explicit; `/app` cannot render data without a staff guard; each route sets a distinct title and description; route change resets scroll/focus; unknown routes render a real 404; render errors show a recoverable screen.
- **Testing:** Route table tests, guard tests for customer/staff/unauth, title/meta tests, focus/scroll test, error-boundary test.
- **Definition of Done:** All route tests pass; no public data route without a guard; documented route ownership.

### A3 — Role, account-type, and forbidden-state UI contract
- **Objective:** Make the approved principal model visible and safe in the UI.
- **Screens/components:** Auth context, route guards, shared `ForbiddenState`, `AccountTypeNotice`, navigation config.
- **Dependencies:** A2; approved D-07 direction; role matrix.
- **Sequence:** 3.
- **Acceptance criteria:** Customer vs staff vs unauthenticated states are distinct; a staff auth user cannot enter the customer portal as a customer; customer cannot enter staff routes; role-specific nav is data-driven; hidden actions are backed by server/RLS denial, never treated as authorization.
- **Testing:** Role matrix tests, staff/customer route denial, expired/revoked membership, forbidden-state rendering.
- **Definition of Done:** Guard/role tests pass; no role inferred solely from hidden UI; approved permission matrix linked.

### A4 — API-mediated data-access contract
- **Objective:** Replace direct browser table access with a typed, authorized access layer for portal and staff data.
- **Screens/components:** `portal/api.ts`, new API client, shared response types, loading/error/empty contract, audit hooks.
- **Dependencies:** A3; API authorization design; D-07/D-08 for vault-specific endpoints.
- **Sequence:** 4.
- **Acceptance criteria:** UI calls a documented API/BFF contract rather than arbitrary table queries; responses are minimized; authorization and rate limits are server-side; loading/empty/error/denied states are standardized; no service-role key in the browser.
- **Testing:** Contract tests, mocked API states, unauthorized/expired-session behavior, no-direct-table regression check.
- **Definition of Done:** Documented contract, typed client, tests for all states, RLS still enforced as defense in depth.

### A5 — Accessibility and responsive foundation
- **Objective:** Meet the shared accessibility/responsive bar before adding screens.
- **Screens/components:** Layouts, auth shell, drawer, forms, tables/cards, focus styles, skip links.
- **Dependencies:** A1/A2.
- **Sequence:** 5.
- **Acceptance criteria:** Every page has one `h1`; skip link on all shells; focus moves to page heading on navigation; dialog/drawer focus is trapped/restored; contrast meets WCAG 2.2 AA for text/controls; target sizes meet the agreed minimum; 320/390/768/1440 layouts have no horizontal overflow.
- **Testing:** axe/Pa11y automated audit, keyboard-only manual script, 390/768/1440 screenshots, contrast check.
- **Definition of Done:** No critical/serious automated issues; manual keyboard pass recorded; responsive evidence captured.

## Phase B — Customer Portal Completion

### B1 — Truthful overview and live account summary
- **Objective:** Make the overview consistent with live profile/document data.
- **Screens/components:** `OverviewPage`, `StatCard`, activity/demo labels, shell copy.
- **Dependencies:** A1, A4.
- **Sequence:** 6.
- **Acceptance criteria:** No "not connected" claim when live counts exist; applications/activity remain labeled sample or are removed; profile completeness and next action are truthful; empty/error/loading states covered.
- **Testing:** Live/zero/error/loading tests; copy assertions; no fabricated counts.
- **Definition of Done:** Overview tests pass at all states; copy reviewed for honesty.

### B2 — Profile completion and verification state
- **Objective:** Complete the customer profile slice without implying unapproved verification.
- **Screens/components:** `ProfilePage`, `ProfileForm`, avatar upload/remove/preview, verification badge rules.
- **Dependencies:** A1/A4; U-04 verification decision; avatar bucket policy.
- **Sequence:** 7.
- **Acceptance criteria:** Avatar flow works or is explicitly disabled; verification status is displayed only when a real source exists; no "verified" badge from upload; profile version history visible where safe.
- **Testing:** Upload validation, signed URL expiry, load/save/error, no false verification, a11y.
- **Definition of Done:** Tests pass; no unsupported verification claim; storage policy verified.

### B3 — Document vault read model (approved scope only)
- **Objective:** Replace generic metadata rows with truthful document information once the vault schema exists.
- **Screens/components:** `DocumentsPage`, document detail, status/scan/review display, category/type filters.
- **Dependencies:** D-07/D-08/D-09 approval; vault tables/migration; U-19R; legal basis; deletion integration.
- **Sequence:** 8.
- **Acceptance criteria:** No invented name/category/status; scan/review states come from real data; no Storage path/signed URL exposure; upload/download remain disabled until their gates; empty/error/loading tested.
- **Testing:** Contract tests, cross-customer denial, status rendering, no-path assertions, deletion-pending state.
- **Definition of Done:** Approved schema and security gates complete; UI tests pass; privacy review signed off.

### B4 — Applications list, detail, and progress
- **Objective:** Give customers a real view of applications prepared on their behalf.
- **Screens/components:** `ApplicationsPage`, `ApplicationDetailPage`, progress timeline, status badges.
- **Dependencies:** A4; applications/snapshots/status-history schema and API; per-application authorization.
- **Sequence:** 9.
- **Acceptance criteria:** Customer sees only authorized applications; no staff notes; statuses map to approved vocabulary; empty/error/loading states; no submission implied without approvals.
- **Testing:** Ownership/authorization tests, status rendering, detail denial, empty/error states.
- **Definition of Done:** Contract and authorization tests pass; no internal data leakage.

### B5 — Customer approval of exact snapshot
- **Objective:** Implement the customer approval step as a distinct action from internal review.
- **Screens/components:** Approval review screen, snapshot diff/summary, approve/decline, expiry state.
- **Dependencies:** B4; snapshot/approval schema/API; consent purpose active.
- **Sequence:** 10.
- **Acceptance criteria:** Customer sees the exact snapshot hash/version; approval is explicit and audited; expired/stale snapshot blocks approval; staff cannot approve as customer.
- **Testing:** Stale/expired/hash-mismatch cases, consent missing, duplicate approval, audit event.
- **Definition of Done:** Approval tests pass with RLS/API enforcement; no client-only approval.

### B6 — Consent and per-application access grants
- **Objective:** Let customers grant, review, and revoke scoped access.
- **Screens/components:** Consent center, grant detail, revoke confirmation, expiry display.
- **Dependencies:** A4; consent schema; D-07 per-application authorization; U-31/U-33 legal decisions.
- **Sequence:** 11.
- **Acceptance criteria:** Grants show purpose, application, selected scope, expiry; revocation is immediate and audited; no blanket vault access; staff cannot self-grant; customer ID alone never authorizes.
- **Testing:** Grant/revoke/expiry, cross-tenant denial, scope minimization, audit.
- **Definition of Done:** Legal/security review of wording; authorization tests pass.

### B7 — Activity, notifications, settings, and support
- **Objective:** Complete the remaining customer account surfaces.
- **Screens/components:** Activity list, notification center, settings, support/contact.
- **Dependencies:** A4; audit/notification settings; U-13/U-21.
- **Sequence:** 12.
- **Acceptance criteria:** Activity uses customer-safe audit events; notifications respect preferences; settings include email/password/session controls; support path is real or explicitly unavailable.
- **Testing:** Pagination/filtering, empty/error, preference persistence, a11y.
- **Definition of Done:** No demo events in production; support copy matches reality.

### B8 — Account deletion request
- **Objective:** Let customers initiate the approved seven-day deletion flow.
- **Screens/components:** Settings deletion section, confirmation dialog, pending/blocked state.
- **Dependencies:** Existing deletion lifecycle; legal-hold conflict resolution; support escalation.
- **Sequence:** 13.
- **Acceptance criteria:** Request starts deletion and immediately revokes access; confirmation is explicit; pending state explains the seven-day maximum and backup limits honestly; no legal-hold override is implied.
- **Testing:** Request/confirm/cancel-before-start, pending blocking, failure/retry messaging, audit.
- **Definition of Done:** End-to-end deletion request tested; copy legally reviewed.

## Phase C — Owner/Admin Workspace

### C1 — Owner/Admin shell and dashboard
- **Objective:** Create the staff shell with role-aware navigation and a real operational dashboard.
- **Screens/components:** Staff layout, sidebar, header, dashboard, role guard.
- **Dependencies:** A2/A3; organization/member schema; D-07.
- **Sequence:** 14.
- **Acceptance criteria:** Owner/Admin see only permitted destinations; tenant context always visible; no cross-tenant links; dashboard data is real or explicitly empty.
- **Testing:** Role nav matrix, tenant isolation, empty/error/loading.
- **Definition of Done:** Staff route guard and shell tests pass.

### C2 — Organization profile and settings
- **Objective:** Manage business identity and safe defaults.
- **Screens/components:** Organization profile, shops, locale/defaults, security settings.
- **Dependencies:** C1; organizations/shops schema.
- **Sequence:** 15.
- **Acceptance criteria:** Owner/Admin edit only allowed fields; ownership transfer/deletion are absent or Owner-only; changes audited.
- **Testing:** Permission matrix, validation, audit, forbidden actions.
- **Definition of Done:** No Admin path to Owner-only action.

### C3 — Customer management
- **Objective:** Create and manage customers with global identity integrity.
- **Screens/components:** Customer list, create, detail, profile, shop link, deletion request.
- **Dependencies:** C1; customers/links/assignments; global identity contract.
- **Sequence:** 16.
- **Acceptance criteria:** Search/filter/pagination; create/link does not duplicate global identity; assigned-only views for Operator/Reviewer; staff cannot claim consent.
- **Testing:** List/detail authorization, identity linkage, deletion request, empty/error.
- **Definition of Done:** Cross-tenant and cross-customer tests pass.

### C4 — Staff, invitations, roles, and assignments
- **Objective:** Manage team membership and scoped assignments.
- **Screens/components:** Staff list, invitation flow, role editor, assignment panel.
- **Dependencies:** C1; members/invitations/assignments; D-07 approval.
- **Sequence:** 17.
- **Acceptance criteria:** Admin cannot remove/demote Owner; one role per membership in MVP; assignments are customer-scoped; removal is immediate; audited.
- **Testing:** Role constraint matrix, invitation expiry, assignment revocation.
- **Definition of Done:** Separation-of-duties tests pass; no Owner escalation path.

### C5 — Application management
- **Objective:** Provide tenant-wide application oversight and assignment.
- **Screens/components:** Application queue, detail, assignment, status filters, escalation.
- **Dependencies:** C1/C3/C4; applications API.
- **Sequence:** 18.
- **Acceptance criteria:** Owner/Admin see tenant applications; Operator/Reviewer see assigned only; no silent value edits; approval status visible but not actionable by Admin.
- **Testing:** Role visibility, filters, status transitions, audit.
- **Definition of Done:** Queue/detail tests pass with server enforcement.

### C6 — Document oversight
- **Objective:** Give Owner/Admin limited document oversight without bypassing ownership.
- **Screens/components:** Document list, detail, scan/review status, retention/legal-hold (blocked).
- **Dependencies:** B3/D-08; D-07; legal decisions.
- **Sequence:** 19.
- **Acceptance criteria:** No bulk download; no retention override before approval; access requires context/grant; customer-owned documents are not presented as tenant-owned.
- **Testing:** Access denial, scan status, no-path exposure.
- **Definition of Done:** Security review of oversight scope.

### C7 — Integrations and allowlist management
- **Objective:** Manage approved external-site integrations for existing websites.
- **Screens/components:** Integration registry, enable/disable, kill switch, audit.
- **Dependencies:** C1; site integrations schema/API.
- **Sequence:** 20.
- **Acceptance criteria:** No form-builder language; only allowlisted existing sites; kill switch audited; disabled integration blocks preparation/submission.
- **Testing:** Enable/disable, tenant isolation, kill-switch behavior.
- **Definition of Done:** No unsupported form-authoring UI.

### C8 — Audit, analytics, and security oversight
- **Objective:** Surface tenant-scoped audit and operational metrics.
- **Screens/components:** Audit log, analytics, security events, retention settings (blocked).
- **Dependencies:** C1; U-29 audit; U-21; U-20.
- **Sequence:** 21.
- **Acceptance criteria:** Audit is read-only, filterable, redacted; denied staff attempts visible; analytics do not leak customer PII; retention controls remain blocked until approved.
- **Testing:** Role-based audit access, redaction, pagination, denied-attempt visibility.
- **Definition of Done:** Audit/security review; no claim of tamper-proof UI.

## Phase D — Operator Workspace

### D1 — Assigned customer queue and detail
- **Objective:** Let Operators work only within assigned customers.
- **Screens/components:** Assigned list, customer detail, profile, consent status.
- **Dependencies:** A3/C3/C4; assignments.
- **Sequence:** 22.
- **Acceptance criteria:** Unassigned customers return 404/denied; profile editing respects allowed fields; no staff notes to customer.
- **Testing:** Assignment denial, profile edit, empty/error.
- **Definition of Done:** Authorization tests pass end to end.

### D2 — Document access and consented upload
- **Objective:** Provide document workflows within approved storage/scan gates.
- **Screens/components:** Document list, upload, scan status, replacement.
- **Dependencies:** D-07/D-08/U-19R/U-26; B3; consent.
- **Sequence:** 23 (blocked).
- **Acceptance criteria:** Upload only with customer consent; scan-before-available; quarantine not downloadable; no overwrite; provenance recorded.
- **Testing:** Consent missing, scan failure, quarantine, uploader provenance, cross-customer denial.
- **Definition of Done:** Security/storage gates approved; fail-closed tests pass.

### D3 — Application creation and preparation
- **Objective:** Create and prepare applications against existing external sites.
- **Screens/components:** Create application, field editor, missing-information checks, source provenance.
- **Dependencies:** C5/C7; application schema/API; integration enabled.
- **Sequence:** 24.
- **Acceptance criteria:** No form-builder UX; values show provenance; missing fields block review; no submission without approvals.
- **Testing:** Create/draft, validation, integration disabled, provenance, role denial.
- **Definition of Done:** Workflow tests pass; no fake AI.

### D4 — AI extraction/mapping interface
- **Objective:** Expose AI only when the runtime and consent actually exist.
- **Screens/components:** Extraction run, mapping review, confidence/provenance, failure/retry.
- **Dependencies:** U-02 provider approval; AI service; consent `ai_extraction`; D3.
- **Sequence:** 25 (blocked).
- **Acceptance criteria:** No AI UI before runtime; outputs require human review; no auto-verification; prompt/response data minimized.
- **Testing:** Consent missing, provider failure, human review, no auto-approval.
- **Definition of Done:** U-02 approved; AI security review complete.

### D5 — Drafts, submission preparation, and task queue
- **Objective:** Complete the Operator working surface.
- **Screens/components:** Drafts, preflight checklist, task queue, own activity.
- **Dependencies:** D3; approvals; jobs queue.
- **Sequence:** 26.
- **Acceptance criteria:** Preflight shows both approvals, snapshot hash, integration state; submission disabled until valid; queue shows blockers/retries.
- **Testing:** Preflight matrix, stale approval, queue states.
- **Definition of Done:** No client-only submission gate.

## Phase E — Reviewer Workspace

### E1 — Review queue and application review
- **Objective:** Let Reviewers review assigned snapshots without editing values.
- **Screens/components:** Queue, review detail, field verification, history.
- **Dependencies:** C5/D3; assignments; reviewer role.
- **Sequence:** 27.
- **Acceptance criteria:** Assigned-only; read-only prepared values; field flags; no customer approval.
- **Testing:** Assignment denial, read-only enforcement, status transitions.
- **Definition of Done:** Separation-of-duties tests pass.

### E2 — Source comparison and correction requests
- **Objective:** Verify values against authorized source documents.
- **Screens/components:** Source viewer, side-by-side fields, correction request, comments.
- **Dependencies:** E1; D2/D-08; annotations.
- **Sequence:** 28 (source viewer blocked).
- **Acceptance criteria:** Only authorized documents; signed URL expiry; comments internal-only; correction invalidates approval.
- **Testing:** Document denial, URL expiry, correction invalidation.
- **Definition of Done:** D-08 approved; privacy review.

### E3 — Internal approval and review history
- **Objective:** Record internal review outcomes separately from customer approval.
- **Screens/components:** Approve/return action, reason, history, approval evidence.
- **Dependencies:** E1; approval schema/API; U-16 solo-operator decision.
- **Sequence:** 29.
- **Acceptance criteria:** Only assigned Reviewer records internal approval; preparer cannot self-approve; history append-only; no submission action.
- **Testing:** Self-approval denial, role denial, history immutability, audit.
- **Definition of Done:** Approval evidence tested; U-16 respected.

## Phase F — Platform Admin Workspace

### F1 — Platform scope decision
- **Objective:** Decide whether a platform-admin principal exists in MVP.
- **Screens/components:** None.
- **Dependencies:** Product/security decision.
- **Sequence:** 30.
- **Acceptance criteria:** Written decision with trust boundary, data access, audit, and support model.
- **Testing:** N/A.
- **Definition of Done:** Decision recorded in the register; no UI built before it.

### F2 — Platform console (conditional)
- **Objective:** Build only the approved platform capabilities.
- **Screens/components:** To be defined by F1.
- **Dependencies:** F1 approval; organization/user/job/audit APIs.
- **Sequence:** 31 (conditional).
- **Acceptance criteria:** No cross-tenant data without an explicit approved model; every action audited; least privilege.
- **Testing:** Cross-tenant denial, audit, break-glass absent.
- **Definition of Done:** F1 approved and security-reviewed.

## Phase G — Integration, Accessibility, and Responsive QA

### G1 — Responsive verification
- **Objective:** Verify 320/390/768/1024/1440 layouts for every implemented screen.
- **Screens/components:** All.
- **Dependencies:** Relevant phases complete.
- **Sequence:** 32.
- **Acceptance criteria:** No horizontal overflow; tables usable; drawer/sidebar transitions; touch targets; content not clipped.
- **Testing:** Screenshot matrix per breakpoint; overflow script.
- **Definition of Done:** Evidence attached; defects fixed.

### G2 — WCAG 2.2 AA audit and fixes
- **Objective:** Validate accessibility against the target.
- **Screens/components:** All.
- **Dependencies:** G1.
- **Sequence:** 33.
- **Acceptance criteria:** No critical/serious automated findings; keyboard/focus/screen-reader script passes; contrast verified; reduced motion respected.
- **Testing:** axe/Pa11y, keyboard walkthrough, screen-reader spot check, contrast tooling.
- **Definition of Done:** Audit report and fixes merged; no unresolved critical issues.

### G3 — Role and permission end-to-end tests
- **Objective:** Prove UI + API/RLS enforce the role matrix.
- **Screens/components:** All role experiences.
- **Dependencies:** A3 and relevant phases.
- **Sequence:** 34.
- **Acceptance criteria:** Owner/Admin/Operator/Reviewer/Customer/unauth matrix tested; denied actions fail server-side; hidden buttons are not the only control.
- **Testing:** E2E per role, cross-tenant/cross-customer denial, session expiry.
- **Definition of Done:** CI role matrix green; no client-only authorization.

### G4 — Visual regression and state coverage
- **Objective:** Lock in design consistency and loading/empty/error/success states.
- **Screens/components:** All.
- **Dependencies:** G1.
- **Sequence:** 35.
- **Acceptance criteria:** Snapshots for key states; no unintended visual drift; demo labels verified.
- **Testing:** Playwright screenshots (Playwright is currently deferred; requires approval).
- **Definition of Done:** Baseline approved; CI check active.

### G5 — Performance and bundle hygiene
- **Objective:** Keep route load reasonable as screens grow.
- **Screens/components:** `App.tsx`, route chunks, images/icons.
- **Dependencies:** A2.
- **Sequence:** 36.
- **Acceptance criteria:** Route-level code splitting; no dead API/components; bundle budget set; no secret leakage.
- **Testing:** Build analysis, bundle check, smoke load.
- **Definition of Done:** Budget met; dead code removed.

### G6 — Documentation and runbook
- **Objective:** Keep UI architecture, routes, roles, and states current.
- **Screens/components:** README, audit docs, decision records.
- **Dependencies:** All phases.
- **Sequence:** 37.
- **Acceptance criteria:** Route/role/state inventory matches code; README no longer says portal is unwired; unresolved decisions unchanged.
- **Testing:** Link/format checks; doc review.
- **Definition of Done:** Docs reviewed and linked.

## Dependency summary

```text
A1 → A2 → A3 → A4 → A5
                 ├── B1 → B2 → B3 (blocked by vault/storage decisions)
                 │        └── B4 → B5 → B6
                 ├── C1 → C2 → C3 → C4 → C5 → C6/C7 → C8
                 ├── D1 → D2 (blocked) → D3 → D4 (blocked) → D5
                 ├── E1 → E2 (blocked) → E3
                 └── F1 → F2 (conditional)
G1/G2/G3/G4/G5 run after their relevant feature phases; G6 last.
```

**No task in this roadmap is authorized by Task 15.** The first safe implementation task is A1, and only after human approval of the roadmap.
