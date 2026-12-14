# Phase 3 — Task 18 A2: Routing, Auth Guards & Error Boundaries Report

**Status:** Implemented and unit-validated. Live Supabase auth connectivity remains blocked pending local env/key rotation.
**Date:** 2026-12-14
**Baseline:** `56b999874559fbddcbf694360561ce13571dc803`
**Architecture reference:** [`../architecture/web-routing-auth-guards.md`](../architecture/web-routing-auth-guards.md)

---

## 1. Preflight and security status

- Repository: `H:\Form-Pilot-Ai`, branch `main`; HEAD and `origin/main` both `56b99987…`; working tree clean before work.
- `.env.local` was **absent**; no Vite Supabase configuration exists locally.
- Rotation of the previously exposed legacy JWT/API key could not be independently verified without using the exposed key (forbidden). Owner confirmation/rotation remains required.
- Frontend code references only `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`; no service-role or secret key is referenced by browser code.
- No Supabase migrations or remote changes were made in Task 18.

## 2. Existing architecture audit findings

| Area | Finding |
|---|---|
| Routing | Manual `if/else` pathname matching in `App.tsx`/`PortalApp.tsx`; no centralized route registry or metadata |
| Lazy loading | All pages eagerly imported |
| Guards | `ProtectedRoute` handled auth loading/error/redirect only; no role or access-class support; dev preview bypass for all protected routes |
| Role handling | Shared role contracts existed; UI had no role hint or staff/customer separation; `/app` was public placeholder |
| Error handling | No application ErrorBoundary; render errors would blank the app |
| Metadata | Single static title/meta; no per-route title/description, scroll or focus handling |
| Unknown routes | Portal unknown handled inside layout; global unknown fell back to foundation shell |
| Auth | Supabase session persistence/refresh/subscription already implemented in `AuthProvider`; no live env configured |

## 3. Routing implementation

- Added centralized route registry: `apps/web/src/routing/routes.ts`.
  - Route definition includes id, path, title, description, access class (`public`, `authenticated`, `staff`), layout, and optional staff role allowlist.
  - Matching handles trailing slashes, `/portal/*` not-found inside portal layout, `/app/*` staff layout, and global not-found.
- `App.tsx` now renders from `matchRoute` instead of hard-coded branches.
- `PortalApp.tsx` lazy-loads Overview, Profile, Documents, Login, Register, ForgotPassword, ResetPassword with `React.lazy` + `Suspense` fallbacks; ComingSoon remains eager.
- Portal pages remain inside `PortalLayout`; auth pages use `AuthShell`; foundation/staff/forbidden/not-found use consistent responsive shells.
- Direct URL navigation and browser refresh continue to work through the pathname router (no server rewrite changes in this scope).

### Implemented routes

| Route | Access | Result |
|---|---|---|
| `/` | public | Foundation status |
| `/health` | public | Static health |
| `/app`, `/app/*` | staff | Guarded staff placeholder (no staff workspace/data) |
| `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/portal/reset-password` | public | Lazy auth pages |
| `/portal`, `/portal/overview`, `/portal/profile`, `/portal/documents`, `/portal/applications`, `/portal/activity`, `/portal/settings` | authenticated | Lazy portal pages |
| unknown `/portal/*` | authenticated | Portal "Page not found" in layout |
| other unknown paths | public | Global "Page not found" |

## 4. Authentication and session guards

- Loading/error/retry/session restoration/refresh/subscription behavior retained from `AuthProvider`.
- `ProtectedRoute` now accepts `access` (`authenticated` or `staff`) and optional `allowedRoles`.
- Unauthenticated protected navigation redirects to `/portal/login?returnTo=<encoded>`; redirect target is compared against the current URL to prevent duplicate redirects/loops.
- Staff routes fail closed when role metadata is missing/unknown, and the development preview bypass is disabled for staff routes.
- Staff role hint is derived only from `user.app_metadata.role`; `user_metadata` is never accepted as staff elevation.
- Customer portal denies authenticated staff roles with a link to `/app`; legacy/customer sessions without role hint continue to use the portal (server RLS remains authoritative).
- `getSafeReturnTo` remains the only post-login redirect resolver; external/protocol-relative targets fall back to `/portal`.

## 5. Role-aware routing results

- UI role hints: `customer`, `owner`, `admin`, `operator`, `reviewer` via `apps/web/src/auth/role.ts`.
- Platform Admin is **not** registered as a route/role; it remains outside approved MVP scope.
- No organization/member/assignment/per-application authorization UI or policy was invented.
- Hidden navigation is never treated as authorization; server-side RLS/API remains mandatory.
- D-07 staff authorization and related schema remain blockers for real staff workspaces.

## 6. ErrorBoundary

- Added `apps/web/src/errors/AppErrorBoundary.tsx` and wrapped the application in `main.tsx`.
- Fallback: consistent responsive card, "Try again" resets the boundary, "Reload application" reloads.
- Production UI shows no stack trace or raw error detail; development shows only error name/message and logs diagnostics to console.
- Added tests for fallback rendering and successful retry recovery.

## 7. Metadata and navigation

- `useRouteMetadata` sets `<page> | FormPilot AI` document title and updates/creates `meta[name="description"]`.
- `useRouteFocus` resets scroll and focuses the main landmark on route changes (guarded for test environments).
- Active portal navigation continues to come from central `portalNavItems`; no duplicate navigation config added.
- No breadcrumbs added because current routes are flat; route metadata is ready for them later.
- Added `id="app-main"`/`tabIndex=-1` to AuthShell/NotFound/Forbidden/ErrorBoundary/foundation mains for focus targets.

## 8. Tests added/updated

New files:
- `apps/web/src/routing/routes.test.ts` — registry, normalization, matching, not-found, metadata.
- `apps/web/src/auth/role.test.ts` — staff role only from `app_metadata`; no user_metadata elevation; allowlists.
- `apps/web/src/errors/AppErrorBoundary.test.tsx` — fallback and retry recovery.

Updated:
- `apps/web/src/auth/ProtectedRoute.test.tsx` — staff/customer separation, forbidden states, missing role, redirect-loop prevention, no staff dev-preview bypass.
- `apps/web/src/App.test.tsx` — lazy auth pages, guarded staff route, global not-found, route titles/descriptions.

## 9. Validation results

| Check | Result |
|---|---|
| `pnpm --filter @formpilot/web test:run` | Pass — 21 files, 159 tests |
| `pnpm --filter @formpilot/web typecheck` | Pass |
| `pnpm lint` | Pass |
| `pnpm build` (Node 26.13.0) | Pass |
| `pnpm check:links` | Pass — 60 Markdown files, 0 broken links |
| `pnpm format:check` | Pass |
| `git diff --check` | Pass |

No existing tests were weakened; two App tests were updated for lazy loading/staff guard behavior, and new assertions cover the changed behavior.

## 10. Live Supabase connectivity

- **Blocked / not verified:** `.env.local` absent; new publishable/anon key after owner rotation not configured.
- No claim is made that real Supabase authentication or RLS works from the web app.
- All guard tests use mocked auth contexts; server-side RLS remains mandatory and was separately validated in Task 17 against the hosted database.

## 11. Remaining blockers and next recommended task

- Owner: rotate exposed legacy key/secret and configure `.env.local` with the new publishable key only; then run live auth smoke validation.
- D-07 staff authorization/organization-member-assignment schema and D-08/D-09/U-19R/legal decisions remain unresolved.
- Next roadmap task: A3 role/account-type separation (requires D-07/schema clarity for real staff membership), or owner env validation + A5 accessibility/responsive foundation. Do not start Document Vault or Task 19 automatically.
