# Phase 3 — Complete UI Audit

**Status:** Audit and gap analysis only. No UI, routing, auth, RLS, Storage, or API change was made.
**Date:** 2026-12-14
**Task:** Phase 3 — Task 15
**Baseline:** `00e092cf444a8aa3bec5b17700f962730da0c6b6`
**Companions:** [`phase-3-ui-screen-matrix.md`](phase-3-ui-screen-matrix.md), [`phase-3-ui-implementation-roadmap.md`](phase-3-ui-implementation-roadmap.md)

> Evidence: actual `apps/web` source, tests, migrations, shared contracts, product/role/RLS documents, plus a read-only runtime spot-check at a 1000 px viewport. No viewport emulation was available for 390/1440 screenshots; mobile/desktop conclusions from static CSS are labeled as such.

---

## 1. Executive summary

- Only the **Customer Portal** has a real UI. The **Business Owner, Admin, Operator, Reviewer, and Platform Admin workspaces do not exist**; `/app` is a public placeholder.
- Customer portal is split between:
  - **Functional slices:** registration, login, forgot/reset password, logout/session expiry, profile load/edit/save, read-only document metadata, overview document count.
  - **Placeholders:** Applications, Activity, Settings, unknown route fallback.
  - **Missing:** application details/progress, customer approval, consent/access-grant management, notifications, support, account-deletion request, document upload/download/download status, per-application authorization.
- Documents remain metadata-only: `customer_document_objects` stores `id`, `customer_id`, `bucket`, `object_path`, `created_at`. No name/category/MIME/review status; the UI is honest about this but cannot satisfy the approved vault requirements.
- No role-based UI separation exists. There is no staff navigation, assignment UI, reviewer queue, or permission-differentiated action. Hidden buttons are therefore not a security control because the screens are absent entirely.
- The web app talks **directly to Supabase** for auth/profile/documents and never calls the Fastify API; `/api` has only health/ready. This couples UI authorization to client queries + RLS rather than an API-mediated authorization layer.
- Runtime spot-check at 1000 px: no console errors, no horizontal overflow, and every inspected customer route rendered. All routes share `document.title = "FormPilot AI — Foundation"`.
- 125 web tests in 14 files pass, covering the implemented slices. There is no E2E, visual-regression, or automated accessibility suite.
- Multiple stale/misleading UI strings remain (footer says no live data while profile/documents can be live; overview says documents are not connected while a live count is shown).
- Several real defects: invalid duplicate `id` on field error text, drawer without focus trap/return, no ErrorBoundary, no per-route titles/meta, dead API functions, and unguarded `/app` route.

**Overall readiness: Customer Portal foundation ≈ 35% of the target customer experience; staff/platform workspaces 0%.**

---

## 2. Current UI architecture

| Layer | Implementation |
|---|---|
| Build | Vite 6.4.5, React 19.1.0, TypeScript 5.8.3, Tailwind 3.4.17 |
| Entry | `apps/web/src/main.tsx` wraps `App` in `AuthProvider` |
| Routing | Hand-rolled pathname matching in `apps/web/src/App.tsx` and `PortalApp.tsx`; no router library |
| Navigation | `window.history.pushState` + `popstate` (`lib/navigate.ts`); custom `Link` component |
| Auth | Supabase Auth via `AuthProvider`; `ProtectedRoute` for non-public `/portal/*` |
| Data | Direct `supabase-js` queries in `portal/api.ts`; no web/API call path |
| Layout | Customer-only `PortalLayout` (sidebar ≥1024 px, drawer below), `AuthShell` for auth pages |
| Styling | Tailwind tokens (`navy`, `ink`, `canvas`, `accent`) + 116-line `styles.css` animations/skeleton |
| State | Local React state only; no query cache, global store, or offline handling |
| Tests | Vitest + Testing Library; 14 files / 125 tests |

### Route table (actual)

| Route | Renderer | Protection |
|---|---|---|
| `/` | Gate 1 foundation status page | Public |
| `/health` | Static "ok" page | Public |
| `/app` | "Staff application placeholder" | **Public** |
| `/portal` | Overview | `ProtectedRoute` (dev preview bypass when Supabase unconfigured) |
| `/portal/overview` | Overview | Same |
| `/portal/profile` | My Profile | Same |
| `/portal/documents` | My Documents | Same |
| `/portal/applications` | ComingSoonPage | Same |
| `/portal/activity` | ComingSoonPage | Same |
| `/portal/settings` | ComingSoonPage | Same |
| `/portal/login` | Login | Public |
| `/portal/register` | Register | Public |
| `/portal/forgot-password` | Forgot password | Public |
| `/portal/reset-password` | Reset password | Public (requires recovery session) |
| any other `/portal/*` | "Page not found" inside portal layout | Same as portal |

No route exists for staff, platform admin, application details, approvals, consent, notifications, support, or account deletion.

---

## 3. Role-by-role UI status

### A. Customer Portal

| Area | Status | Evidence |
|---|---|---|
| Registration | COMPLETE (UI + Supabase sign-up; email confirmation state) | `RegisterPage.tsx`, `AuthProvider.tsx` |
| Login | COMPLETE | `LoginPage.tsx` |
| Forgot/reset password | COMPLETE (recovery session required) | `ForgotPasswordPage.tsx`, `ResetPasswordPage.tsx` |
| Dashboard/Overview | PARTIAL | Live document count only; applications/stats/activity are labeled sample data |
| My Profile | PARTIAL | Load/edit/save works; avatar API exists but no UI; no verification or consent |
| My Documents | PARTIAL | Read-only metadata list; no upload/download/status/version/category; storage path hidden |
| My Applications | PLACEHOLDER | `ComingSoonPage` |
| Application details/tracking | MISSING | No route/component |
| Customer approval | MISSING | No snapshot/approval UI |
| Consent and authorization | MISSING | No consent/grant UI |
| Activity history | PLACEHOLDER | Sample events only |
| Notifications | MISSING | Header bell disabled with tooltip |
| Account settings | PLACEHOLDER | Coming soon |
| Support/help | MISSING | Disabled menu item |
| Logout/session expiry | COMPLETE | `PortalHeader`, `ProtectedRoute`, `AuthProvider` |
| Account deletion request | MISSING | Deletion backend exists; no customer UI |

### B. Owner Workspace

**MISSING entirely.** No organization profile, customer management, staff management, invitations, role/permission management, assignments, application management, document management, integration management, analytics, audit logs, settings, security, or retention UI. `/app` is an unauthenticated placeholder.

### C. Admin Workspace

**MISSING entirely.** No Admin screens exist, so no Owner-vs-Admin permission differences can be observed. The role-permission matrix (`docs/phase-0/role-permission-matrix.md`) is not represented in the UI.

### D. Operator Workspace

**MISSING entirely.** No assigned customer list, customer detail, document access/upload, application creation/preparation, AI extraction/mapping, missing-information, drafts, submission preparation, task queue, or activity UI.

### E. Reviewer Workspace

**MISSING entirely.** No review queue, field verification, source-document comparison, correction requests, comments, internal approval, or review history. Reviewer-only approval separation is not represented.

### F. Platform Admin Workspace

**MISSING, and not part of the approved MVP scope.** No platform dashboard, organization/user management, health/monitoring UI, job monitoring, AI cost monitoring, integration registry, security events, platform audit, or global configuration. `/health` is a static developer shell, not a platform admin experience. Do not build this without an explicit product/scope decision.

---

## 4. Component inventory

**29 components** under `apps/web/src/portal/components`:

- Layout/navigation: `PortalLayout`, `PortalSidebar`, `PortalHeader`, `PortalNavigationItem`, `ResponsiveNavigationDrawer`, `PortalPageContainer`, `PortalSectionHeader`, `AuthShell`, `AuthSessionStatus`, `PreviewModeBanner` (auth).
- Content: `PortalCard`, `StatCard`, `QuickActionCard`, `ActivityFeed`, `ProfileField`, `ProfileCompletionCard`, `DocumentCategoryCard`, `DocumentEmptyState`, `DocumentUploadPreview`, `EmptyState`, `ProfileForm`.
- Forms/feedback: `TextField`, `SelectField`, `Button`, `Alert`, `Spinner`, `LoadingSkeleton`, `ConfigNotice`.
- Icons: `PortalIcon` (32 named SVG icons).
- Auth/session: `SessionLoading`, `SessionError`, `ProtectedRoute` (outside portal folder).

Unused/dead components or exports found: `ConfigNotice`, `SelectField`, `Spinner`, `loadPortalProfile`, `uploadAvatar`, `removeAvatar`, `getAvatarUrl` have no caller in the current UI.

---

## 5. Functional vs preview vs placeholder

| Class | Screens |
|---|---|
| **Functional (real backend)** | Registration, login, forgot password, reset password, profile load/save, document metadata read, overview document count, logout, session expiry/retry |
| **Preview only** | Unconfigured development portal (explicit banner), sample overview stats/activity, document category guidance, upload preview |
| **Placeholder** | Applications, Activity, Settings, unknown route fallback, `/app` staff placeholder, `/health` |
| **Missing** | Application details/progress, approvals, consent/grants, notifications, support, account deletion, all staff and platform screens |

Demo/sample data is labeled (`Demo data`, `Sample`, `Soon`, `Not stored`, `Preview only`). This is a strength and must be preserved.

---

## 6. Responsive audit

| Area | Finding |
|---|---|
| Breakpoints | Tailwind defaults (`sm` 640, `md` 768, `lg` 1024, `xl` 1280); portal sidebar appears at `lg`, drawer below |
| Portal shell | `overflow-x-hidden`, fluid padding (`px-4 sm:px-6 lg:px-8`), max width 1500 px |
| Overview | 2-column stats at base, 4 at `xl`; cards/grids collapse; hero stacks |
| Profile/documents | 1 column → 2 at `md`/`xl`; document list is single-column cards |
| Auth | Two-column brand panel at `lg`; single-column form below; brand panel `hidden` on mobile |
| Runtime check | At 1000 px: `scrollWidth 985` vs `innerWidth 1000` — no horizontal overflow on `/portal`, `/portal/documents`, `/portal/profile`, auth pages, `/app` |
| Mobile 390 | **Not runtime-verified** (no viewport emulation). Static classes suggest it fits, but long names/emails rely on truncation and the account menu is absolute-positioned. |
| Tablet 768 | Not runtime-verified; sidebar hidden until 1024, so tablet uses mobile header + drawer |
| Tables | No staff tables yet. The future owner/operator/reviewer tables need an explicit responsive pattern (horizontal scroll, column priority, or cards). |
| Risk | `overflow-x-hidden` can hide real overflow instead of fixing it; verify at 320/390 before release. |

---

## 7. Accessibility audit

| Check | Finding |
|---|---|
| Language/viewport | `html lang="en"`, viewport meta present |
| Landmarks | Portal has skip link, `main#portal-main`, header, labelled `nav`; auth pages have `main` but **no skip link** |
| Headings | Portal pages use `h1`; auth pages use marketing `h1` + form `h2`, but the `h1` panel is `hidden` below `lg`, leaving no `h1` on mobile |
| Form labels | `TextField`/`SelectField` associate labels via `htmlFor`; errors use `aria-invalid` and `aria-describedby` |
| Field error ID defect | `TextField.tsx:50` and `SelectField.tsx:60` set `id={describedBy}`; with hint + error this becomes `"id-error id-hint"` — invalid ID and duplicate/wrong target. Screen-reader linkage is unreliable. |
| Error summary | Validation errors render `role="alert"` and receive focus; good |
| Live regions | Skeletons/status use `role="status"`/`aria-live`; toasts are `role="status"`/`alert` |
| Drawer | `role="dialog"`, `aria-modal`, Escape close, body scroll lock, initial focus; **no focus trap and no focus return** to the opening button |
| Account menu | Native `<details>` keyboard accessible; no Escape/outside-click close and no focus management |
| Icon buttons | Menu/close/bell/chevrons have accessible labels; disabled bell explains unavailability |
| Keyboard | Custom links preserve modifier-click behavior; focus-visible rings exist globally |
| Motion | `prefers-reduced-motion` disables animations/transitions |
| Target size | `min-h-10` = 40 px on several controls, below the 44 px recommendation; verify against WCAG 2.2 AA target-size criteria |
| Contrast | `text-slate-400`/`text-slate-500` on white and cyan text on navy need measured contrast; likely failures for small hint text |
| Page title | All routes share one title; no `document.title` updates or route-specific meta description |
| Automated audit | Lighthouse call returned no scores in this environment; no axe/Pa11y run. **No automated accessibility pass is claimed.** |

---

## 8. UX and design consistency

Strengths:

- Consistent navy/blue/teal palette, card radii, shadows, spacing, and typography.
- Loading skeletons, empty states, error alerts, and disabled states are implemented for the working slices.
- Demo and preview data are labeled instead of fabricated.
- Forms validate before submit, prevent duplicate submissions, normalize email, and avoid leaking account existence on password reset.

Findings:

1. **Stale shell copy conflicts with live data.** `PortalLayout.tsx:53` always says "No live account data is displayed", and `PortalSidebar.tsx:96-98` says auth/data will be connected later, even when profile/document data is live.
2. **Overview contradictions.** `OverviewPage.tsx:226` always says account data will appear once authentication is connected; `OverviewPage.tsx:404-407` says no documents are connected even when a live count is shown. The "Account data" and "Document vault not populated" sample activity remain visible with live counts.
3. **No per-route titles/descriptions.** Browser tab and SEO/screen-reader context never change.
4. **No global route-change focus/scroll management.** Navigation does not move focus to the new page heading or scroll to top.
5. **No ErrorBoundary.** A render error produces a blank app rather than a recoverable screen.
6. **14 route-level pages are eagerly bundled.** No code splitting; acceptable now, grows with staff workspaces.
7. **Navigation duplication.** Sidebar, quick actions, and header all expose the same destinations; active-state logic is consistent but "coming soon" links still navigate to placeholder pages (intended).
8. **Account menu persistence.** `<details>` does not close after navigation or on outside click; it can remain open over content.
9. **No toast/undo pattern.** Save feedback is inline; acceptable, but destructive actions will need a stronger pattern.
10. **No table/column/filter/pagination patterns** exist for future staff data-heavy screens.

---

## 9. Authentication and authorization findings

| Finding | Severity | Detail |
|---|---|---|
| Portal routes protected | Good | `App.tsx` wraps non-public `/portal/*` in `ProtectedRoute`; unauthenticated users redirect to login with `returnTo` |
| `returnTo` sanitized | Good | `return-to.ts` accepts only internal portal paths; tests cover external/protocol-relative rejection |
| Development preview bypass | Medium | `ProtectedRoute.tsx:22-30` renders protected children without auth when Supabase is unconfigured **and** `import.meta.env.DEV`; production shows an error. Banner warns, but preview must never ship or be enabled outside DEV |
| Staff route unguarded | Medium | `/app` is public and only a placeholder. Any future staff UI must add staff auth + role guard before data |
| No role-based UI | High (gap) | Customer/staff separation exists only as "customer portal vs placeholder"; no Owner/Admin/Operator/Reviewer navigation or action differences |
| No per-application authorization UI | High (gap) | Approved A-27 requires application-scoped, expiring, revocable customer authorization; no UI represents it |
| Customer-owned vault not represented | High (gap) | UI shows generic metadata; no customer ownership/context/authorization concepts |
| Hidden buttons | N/A | No staff screens exist, so no hidden-button-as-authorization claim is made |
| Client-side data access | High (architecture) | Profile/documents are queried directly from the browser; security depends on RLS only, with no API policy layer, audit event, or response shaping |
| Session expiry | Good | Auth events clear the session; protected content is removed; login redirects |
| Sign-out | Good | Header sign-out handles pending/error/duplicate states and clears session |

**Important:** RLS currently blocks customer rows for non-customer principals, and tests cover ownership. The UI must not be treated as the authorization boundary; the findings above are UI gaps, not evidence that RLS is broken.

---

## 10. API and data integration gaps

- `apps/web` has **no `fetch` calls** and no reference to the Fastify API; all data comes from `supabase-js`.
- `apps/api` exposes only `/health`, `/ready`, `/boom` in `app.ts`; no document/profile/staff/application routes.
- Profile UI depends on `customer_identities`, `customer_profile_versions`, `customer_profile_fields` and the `customer_portal_save_profile` RPC.
- Documents UI depends on `customer_document_objects` (`id`, `created_at` only). It cannot show name, category, MIME, size, status, review, version, uploader, or application usage.
- Overview depends on `loadCustomerDocumentCount()`; the other three stats and activity are static.
- No application, approval, consent, notification, audit, staff, organization, assignment, or platform API/contracts are consumed by the UI.
- Avatar upload/remove/signed-URL helpers exist but are unused; `loadPortalProfile`, `PortalProfile`, `ConfigNotice`, `SelectField`, and `Spinner` are dead code.
- No loading/empty/error contract for future staff data; only the customer slices have them.

---

## 11. Security and privacy UI risks

1. **Dev-only unauthenticated preview** shows portal shells; banner present, but risk if `DEV` is ever true in a shared environment. No production data should be reachable without auth.
2. **Direct Supabase queries** expose table/RPC names and rely on RLS; an API-mediated layer would centralize authorization, audit, rate limits, and response minimization.
3. **No audit UI or access-grant visibility** for customers/staff; approved U-29 requires customer-safe audit history and denied-attempt visibility.
4. **No consent UI** means customers cannot grant/revoke purpose-specific access; staff cannot see per-application authorization.
5. **No document upload UI** is correct while D-07/D-08/U-19R/legal are unresolved; do not add one prematurely.
6. **No public document URLs** are rendered; document list hides Storage paths and only shows creation date. This matches the approved privacy direction.
7. **Error messages** are user-safe for auth/profile/document failures; no raw provider/DB messages were observed.
8. **No account-deletion UI** despite backend deletion support; deletion cannot be initiated from the portal today.
9. **No support channel** despite error text telling users to contact support; support route/menu is disabled.
10. **Stale security copy** ("No live account data") is misleading but not a data leak; still a trust issue.

---

## 12. Missing screens

**Customer:** application list/details/tracking, customer approval, consent/access grants, notifications, activity (real), settings (real), support, account deletion, document upload/download/status, avatar.

**Owner:** dashboard, organization profile/settings, customers, customer detail, staff, invitations, roles/permissions, assignments, applications, documents, integrations, analytics, audit, security, retention/deletion.

**Admin:** same operational screens with Owner-vs-Admin action restrictions.

**Operator:** assigned customers, customer detail/profile, documents, upload/review, application creation/preparation, AI extraction/mapping (only when implemented), missing-information/validation, drafts, submission prep, task queue, activity.

**Reviewer:** review queue, application review, field verification, source-document comparison, correction requests, comments, internal approval, review history.

**Platform Admin:** dashboard, organizations, users, health/monitoring, jobs, AI cost, integration registry, security events, platform audit, global config — **not approved for MVP**.

---

## 13. Existing defects (prioritized)

| ID | Severity | Defect | Evidence |
|---|---|---|---|
| D-01 | High | `/app` staff route is public and unguarded (placeholder only, but must be guarded before data) | `App.tsx:66-74` |
| D-02 | High | No role-based UI or staff workspaces; approved role matrix unimplemented | no routes/components |
| D-03 | High | Direct browser Supabase access; no API authorization/audit layer | `portal/api.ts`, no fetch usage |
| D-04 | Medium | Dev-only unauthenticated portal preview | `ProtectedRoute.tsx:22-30` |
| D-05 | Medium | `TextField`/`SelectField` error text uses a space-separated `id` | `TextField.tsx:50`, `SelectField.tsx:60` |
| D-06 | Medium | Drawer lacks focus trap and focus return | `ResponsiveNavigationDrawer.tsx:16-34` |
| D-07 | Medium | All routes share one page title/meta description | `index.html`, no `document.title` usage |
| D-08 | Medium | Stale "no live data / later task" copy conflicts with live slices | `PortalLayout.tsx:53`, `PortalSidebar.tsx:96`, `OverviewPage.tsx:226,406-407` |
| D-09 | Medium | No ErrorBoundary or route-level error recovery | no boundary component |
| D-10 | Low | Unused components/functions create dead code | `ConfigNotice`, `SelectField`, `Spinner`, avatar/loadPortalProfile APIs |
| D-11 | Low | No route-change focus/scroll reset | `lib/navigate.ts` |
| D-12 | Low | Account menu does not close on navigation/outside click/Escape | `PortalHeader.tsx:104-197` |
| D-13 | Low | Auth pages have no skip link and no mobile `h1` | `AuthShell.tsx:15,27,63` |
| D-14 | Low | 40 px minimum control height below 44 px target | `Button.tsx`, header buttons |
| D-15 | Low | No code splitting for route pages | `App.tsx`/`PortalApp.tsx` |
| D-16 | Low | README says portal is not wired into routes, which is outdated | `README.md` |

---

## 14. Dependencies and blockers

1. **D-07 staff authorization** — roles, assignments, application context, per-application authorization; prerequisite tables absent.
2. **D-08 storage architecture** — no vault bucket/path/signing decision; blocks upload/download and document detail UI.
3. **D-09 vocabulary** — category/type/processing/review/verification/retention; blocks truthful status UI.
4. **U-19R** — image formats, quotas, PDF page and image pixel limits; blocks upload guidance and validation messaging.
5. **Legal basis (U-33/U-08)** and legal-hold conflict review — blocks consent/deletion/retention UI claims.
6. **Approved document vault implementation** — metadata/version/scan/context tables and deletion integration do not exist.
7. **Applications/approvals/consent persistence** — no schema or API consumed by UI.
8. **Organization/shop/member/assignment tables** — required for any staff screen.
9. **U-14 WCAG/localization** — target is WCAG 2.2 AA; Bangla/English unresolved; no formal audit yet.
10. **Platform Admin scope** — not in the approved MVP; requires a separate product decision before any screen.

---

## 15. Audit conclusion

The customer portal is an honest, well-tested foundation, not a complete product UI. Its strongest qualities are explicit preview/demo labeling, consistent visual language, and solid auth/profile handling. Its largest gaps are the entire staff/platform experience, the absent application/approval/consent workflows, metadata-only documents, direct browser data access, and accessibility defects that need a foundation pass before screen expansion.

Do not add screen volume before fixing the foundation (routing shell, role guards, API-mediated data access, accessibility primitives, and truthful copy). The screen matrix and roadmap define the safe sequence.
