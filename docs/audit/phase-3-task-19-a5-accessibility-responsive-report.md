# Phase 3 — Task 19 A5: Accessibility & Responsive Foundation Report

**Status:** Completed for the current web screens (original A5 foundation + Task 20 continuation) and validated with unit/type/build checks and headless-browser responsive checks. Not a full WCAG audit.
**Date:** 2026-12-15
**Baseline:** `ed772684b592caabc66e9503e71eaa4b12e03bd4` (original A5); `716aece6796701cda6ff67656d3ab842978d7af4` (continuation after Task 20)
**Architecture reference:** [`../architecture/web-accessibility-responsive.md`](../architecture/web-accessibility-responsive.md)

---

## 1. Inspection

- Repository root/`MASTER_ROADMAP.md`: file not present; no master roadmap to update. Task 18 docs and Task 19 scope used as baseline.
- Inspected `apps/web/src/App.tsx`, Task 18 routing/auth files, `styles.css`, all 29 portal components, auth/routing/error pages, `tailwind.config`, and existing tests.
- Existing foundations retained: Tailwind tokens/palette, skip link in PortalLayout, focus trap/ARIA in drawer, field ID fix and tests from A1, route metadata and ErrorBoundary from A2.
- Gaps found: low-contrast `text-slate-400` on light surfaces, 36–40px interactive targets, mobile auth pages lacked an accessible h1/skip link, `PortalCard` sections lacked labelled headings, and no dedicated Textarea/Checkbox/Radio/Dialog/Badge/generic FormField primitives existed (no current callers).

## 2. Accessibility improvements

- Global: `scroll-padding-top: 5rem`, `overflow-wrap: break-word`, existing focus-visible outline and reduced-motion support retained.
- Contrast: replaced light-surface `text-slate-400` with `text-slate-600`; dark hero secondary text uses `text-slate-300`; placeholders `text-slate-500`; icon-only arrows/controls improved to slate-500/600.
- Targets: interactive buttons/links/controls raised to `min-h-11` (44px) where they were 36–40px; `Button` adds `touch-manipulation`, defaults to `type="button"`, and keeps `aria-busy` while loading (no invalid submit behavior).
- AuthShell: added skip link (`#app-main`), mobile-accessible `h1` (desktop marketing `h1` remains at `lg+`), larger mobile logo target.
- PortalCard: titled sections are labelled with `aria-labelledby` pointing at their heading; untitled cards do not receive empty labels.
- TextField/SelectField: retained unique hint/error IDs and added `aria-errormessage` on validation errors; `aria-invalid` only when errors exist; labels/described-by intact.
- Header/sidebar/drawer: 44px icon controls, viewport-constrained account dropdown, native `<details>/<summary>` menu behavior, existing drawer focus trap/Escape/focus restoration/background `inert`.
- Dialog semantics and loading/empty/error/forbidden/not-found states use existing `role`/`aria-live` patterns; no unnecessary ARIA added to native elements.

## 3. Responsive improvements

- Preserved the existing Tailwind breakpoints and design tokens; no second styling system.
- Auth brand panel hides below `lg`; mobile auth content fits at 320px with skip link/h1; portal sidebar becomes drawer below `lg`.
- Account menu constrained to viewport; long text wraps; sticky header accounted for in scroll padding; primary touch targets enlarged.
- No tables exist in the current UI. Future tables must use horizontal scroll container or stacked card presentation per architecture doc.
- Missing primitives (Textarea, Checkbox, Radio, generic Dialog/Badge/FormField) were not invented without callers; `ResponsiveNavigationDrawer` serves the current dialog need and `PortalCard` the card need.

## 4. Components updated

- `Button`, `TextField`, `SelectField`, `PortalCard`.
- `PortalHeader`, `PortalSidebar`, `PortalLayout` (copy/contrast from A1 + target/contrast updates), `AuthShell`.
- Pages/components with contrast/target updates: Overview, Profile, Documents, Applications placeholder, auth pages, Forbidden/NotFound/Session states, ProfileForm/ProfileField/Completion, Document cards/empty/upload preview, QuickAction, ActivityFeed, ComingSoon, StatCard.
- Test setup: increased Testing Library async timeout for lazy routes and stubbed jsdom `scrollTo`.

## 5. Tests and commands executed

| Check | Actual result |
|---|---|
| `pnpm --filter @formpilot/web test:run` | **Pass** — 23 files, 162 tests |
| `pnpm --filter @formpilot/web typecheck` | **Pass** |
| `pnpm lint` | **Pass** |
| `pnpm build` (Node 26.13.0) | **Pass** |
| `pnpm check:links` | **Pass** — 62 Markdown files, 0 broken links |
| `pnpm format:check` | **Pass** |
| `git diff --check` | **Pass** |

Accessibility-related tests added/updated:
- `TextField.test.tsx` / `SelectField.test.tsx`: `aria-errormessage` plus existing ID/hint/error associations.
- `AuthShell.test.tsx`: skip link, main target, mobile h1, heading level.
- `PortalCard.test.tsx`: labelled titled section, no empty label for untitled card.

Responsive browser checks (headless Chrome via CDP):
- Widths: 320, 375, 430, 768, 1024, 1440 px.
- Routes: `/portal`, `/portal/profile`, `/portal/documents`, `/portal/applications`, `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/app`, `/` (54 route×width samples).
- Result: **no horizontal overflow** (`scrollWidth <= innerWidth`), each route had a `main`; one visible `h1` per route (mobile auth h1 at <1024, desktop marketing h1 at ≥1024). The 320 batch was re-run after initial cold dev compile; all 9 routes passed.

## 6. Known limitations / not covered

- No formal WCAG conformance audit; no axe/Pa11y or screen-reader manual session. Contrast corrections are palette-based, not measured/claimed as certified ratios.
- Playwright visual regression remains deferred.
- No staff workspaces/Platform Admin screens exist to audit.
- Live Supabase auth remains blocked pending owner key rotation and `.env.local` configuration; no `.env.local` or credentials were touched in Task 19.
- `Textarea`, `Checkbox`, `Radio`, shared `Dialog`, shared `Badge`, and generic `FormField` are not implemented because no current screen uses them.
- Tables are not yet present; responsive table strategy is documented for future screens.

## 7. Recommended next roadmap task

Owner key rotation + `.env.local` configuration and live auth smoke validation remain the highest-value blocker. After that, **A3 role/account-type separation** (with D-07/schema clarity) or the next approved roadmap task; do not start Document Vault or Task 20 automatically.

---

## Continuation — A5 audit of Task 20 screens (implementation commit `695fbe253f9f6089c2044c1bad299cc912d92189`)

### 8. Inspection (continuation)

- Inspected the new Task 20 customer screens (`AccessPage`, `ApplicationsPage`, `ActivityPage`, `NotificationsPage`, `SettingsPage`, `SupportPage`), `StaffApp`/`staff/api`, shared portal components, routing state shells (`SessionError`, `SessionLoading`, `ForbiddenPage`, `NotFoundPage`, `ConfigNotice`), `App` foundation/health shells, `PortalHeader`, `PortalLayout`, `AuthShell`, `ResponsiveNavigationDrawer`, `useRouteMetadata`, `TextField`, `SelectField`, `PortalCard`, `Button`, and `styles.css`.
- Gaps found:
  - `StaffApp` loading, error, and no-membership states had no skip link and no single `h1`.
  - The Staff security settings native checkbox lacked a 44 px touch target and no shared Checkbox primitive existed.
  - Task 20 status badges duplicated inline styling; no shared Badge primitive existed.
  - `SessionError`, `SessionLoading`, `ForbiddenPage`, `NotFoundPage`, and unused `ConfigNotice` lacked skip links; `SessionError`/`SessionLoading` mains had no `id="app-main"` or `tabIndex={-1}`.
  - `FoundationPage` and `HealthPage` lacked skip links; Foundation nav links were below 44 px; several account-menu actions were ~36 px high.
  - New portal pages already inherited one `h1`, one `main#portal-main`, and the PortalLayout skip link; this was captured with regression tests.
- No Supabase configuration, database, Auth, remote data, `.env.local`, or credential access/modification was performed for this continuation.

### 9. Continuation improvements

- **New shared primitives**:
  - `Checkbox.tsx`: native checkbox with label association, unique IDs, hint/error `aria-describedby`, `aria-invalid` only on error, `aria-errormessage`, 44 px (`min-h-11`) label target, and visible focus ring. Used by StaffApp security settings.
  - `Badge.tsx`: non-interactive status badge with text-only tone variants; adopted in `AccessPage`, `ApplicationsPage`, `NotificationsPage`, and StaffApp task queue labels.
- **StaffApp shell**:
  - Added `StaffStateShell` with skip link to `#app-main`, focusable `<main id="app-main" tabIndex={-1}>`, and exactly one visible `h1` ("Business workspace") across loading, error, and no-membership/invitation-acceptance states.
  - Replaced the native checkbox with shared `Checkbox`; task labels use shared `Badge`.
- **State screens and shells**:
  - Added skip links and focusable main landmarks to `SessionError`, `SessionLoading`, `ForbiddenPage`, `NotFoundPage`, and `ConfigNotice` (now with `<main>`).
  - Added skip links to `FoundationPage` and `HealthPage`; Foundation nav/return links have 44 px minimum height.
  - Raised account-menu links/actions in `PortalHeader` to `min-h-11`.
- **Regression tests added**:
  - `Badge.test.tsx`, `Checkbox.test.tsx` (label, hint/error ARIA, touch target).
  - `PortalAccessibility.test.tsx` (six new portal routes: one `h1`, one `main`, skip link target, focusable main).
  - `StaffApp.test.tsx` (loading/error/no-membership skip link + single `h1`).
  - `App.test.tsx` (Foundation skip link/main/`h1`).
  - `useRouteFocus.test.tsx` (route change focuses the main landmark).
- **Shared components intentionally not invented**: `Textarea`, `Radio`, generic `FormField`, and a second `Dialog` still have no current callers; `ResponsiveNavigationDrawer` remains the dialog/focus-trap implementation and `TextField`/`SelectField`/`Checkbox` cover current form fields.

### 10. Continuation testing and responsive results

| Check | Actual result |
|---|---|
| `pnpm --filter @formpilot/web exec vitest run --maxWorkers=2` | **Pass** — 33 files, 216 tests |
| `pnpm typecheck` | **Pass** |
| `pnpm lint` | **Pass** |
| `pnpm build` | **Pass** |
| `pnpm test:scripts` | **Pass** — 6 tests |
| `pnpm format:check` | **Pass** after formatting docs/code |
| `pnpm check:links` | **Pass** — 66 Markdown files, 0 broken links |
| `git diff --check` | **Pass** |

Headless Chrome CDP responsive check against the local Vite dev server only (`127.0.0.1:5175`; no Supabase connectivity/auth check):
- Widths: **320, 375, 430, 768, 1024, 1440 px**.
- Routes (16): `/`, `/health`, `/app`, `/portal`, `/portal/profile`, `/portal/documents`, `/portal/access`, `/portal/applications`, `/portal/activity`, `/portal/notifications`, `/portal/settings`, `/portal/support`, `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/portal/reset-password`.
- Samples: **96** (16 routes × 6 widths). Result: **0 failures** — no horizontal overflow (`documentElement.scrollWidth`/`body.scrollWidth` ≤ viewport), one accessible `h1` per route, one `main` landmark per route, and a skip link present for every route.
- Limitation: `/app` in the unauthenticated preview shows the guarded SessionError state; the authenticated StaffApp workspace was verified by component/DOM tests, not a live authenticated browser session (Supabase Auth connectivity intentionally skipped).

### 11. Known limitations / not done

- Not a formal WCAG 2.2 AA audit; no axe/Pa11y automated scan (tooling is not in local dependencies and no new dependencies were installed), no manual screen-reader session, no Playwright visual regression (deferred), exact contrast ratios not certified.
- Supabase Auth connectivity check skipped per owner instruction; `.env.local` remained absent/untouched; credential rotation is owner-deferred.
- Local/hosted SQL suites were not rerun in this frontend-only task because no Supabase files/config/data were changed.
- Out of scope / still pending product decisions: Overview sample metrics, avatar/verification UI policies, invitation email provider, audit retention purge policy, Document Vault prerequisites (D-08–D-11/U-19R + legal), AI/OCR U-01/U-02, Platform Admin (not approved for MVP), hosted rollback RLS rerun for the 10 already-applied migrations.
- Recommended next task: obtain approval for accessibility tooling (axe/Pa11y/Playwright) and a formal U-14/WCAG audit, plus safely configure local auth later when the owner completes credential rotation; do not start Document Vault or AI/OCR automatically.
