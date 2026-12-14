# Phase 3 — Task 19 A5: Accessibility & Responsive Foundation Report

**Status:** Completed and validated with unit/type/build checks and headless-browser responsive checks. Not a full WCAG audit.
**Date:** 2026-12-15
**Baseline:** `ed772684b592caabc66e9503e71eaa4b12e03bd4`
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
