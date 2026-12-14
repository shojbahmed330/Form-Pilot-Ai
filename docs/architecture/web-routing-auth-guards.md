# Web Routing, Auth Guards & Error Boundaries (A2)

**Status:** Implemented in `apps/web`; live Supabase auth connectivity pending local env/key rotation.
**Date:** 2026-12-14
**Related:** [`../audit/phase-3-task-18-a2-routing-auth-guards-report.md`](../audit/phase-3-task-18-a2-routing-auth-guards-report.md), [`../phase-0/role-permission-matrix.md`](../phase-0/role-permission-matrix.md)

## 1. Route registry

`apps/web/src/routing/routes.ts` is the single source of truth for route paths, layouts, access class, titles/descriptions, and staff role allowlists.

| Route | Layout | Access | Notes |
|---|---|---|---|
| `/` | foundation | public | Gate 1 foundation shell |
| `/health` | none | public | Static web shell health |
| `/app` `/app/*` | staff | staff | Guarded placeholder; no staff workspace/data yet |
| `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/portal/reset-password` | auth | public | Lazy-loaded auth pages |
| `/portal`, `/portal/overview`, `/portal/profile`, `/portal/documents`, `/portal/access`, `/portal/settings`, `/portal/support`, `/portal/applications`, `/portal/activity` | portal | authenticated | Lazy-loaded portal pages inside `PortalLayout` |
| unknown `/portal/*` | portal | authenticated | Portal not-found inside the layout |
| unknown global path | foundation | public | Global 404 component |

No platform-admin route is registered; platform admin remains outside approved MVP scope. Staff routes beyond `/app` are not invented.

## 2. Guards and redirects

`ProtectedRoute` is the route boundary:

- **Loading:** renders session loading until auth status resolves.
- **Unauthenticated:** redirects to `/portal/login?returnTo=<encoded path>`; the target is compared with the current URL to prevent duplicate redirects/loops.
- **Authenticated:** renders the route.
- **Customer portal:** authenticated customers (and legacy sessions without role metadata) are allowed by the UI; a staff role is denied with a link to `/app`. Server-side RLS remains authoritative.
- **Staff:** requires an authenticated session and a staff role from **server-controlled `app_metadata.role`** (`owner`, `admin`, `operator`, `reviewer`). Missing/customer/unknown roles are denied (fail closed). The development preview bypass is disabled for staff routes.
- **Forbidden handling:** consistent `ForbiddenPage` with no raw errors. Unauthorized never grants access when role metadata is absent.

`getSafeReturnTo` restricts post-login navigation to internal portal paths; external/protocol-relative values fall back to `/portal` (existing tests retained).

## 3. Role handling

- UI role hint: `apps/web/src/auth/role.ts` (`customer` + shared staff roles).
- Staff roles come only from `user.app_metadata.role`; `user_metadata` is never accepted as staff elevation. Customer account metadata is used only for UX routing hints.
- UI role checks are **not authorization**. Supabase RLS/API/server checks remain mandatory; hiding navigation is not a security control.
- Missing organization/member/assignment tables and D-07 per-application authorization remain blockers; A2 does not create staff permissions or tenant shortcuts.

## 4. Error boundary

- `apps/web/src/errors/AppErrorBoundary.tsx` wraps the app in `main.tsx`.
- Unexpected render errors show a consistent fallback with **Try again** (resets the boundary) and **Reload application**.
- Production fallback shows no stack trace or raw error detail.
- Development may show `error.name`/`error.message` only; diagnostics are logged to the console in development.
- Loading, empty, error, forbidden, and not-found states reuse the existing visual primitives.

## 5. Metadata and focus

- `useRouteMetadata` sets `document.title` (`<page> | FormPilot AI`) and updates `meta[name="description"]` from centralized route metadata.
- `useRouteFocus` resets scroll and moves focus to the main landmark on client-side route changes.
- Active portal navigation remains derived from the central `portalNavItems`; `PortalApp` uses lazy-loaded page chunks inside `PortalLayout`.
- No breadcrumbs are added because all current routes are flat; the metadata shape can support them later.

## 6. Live connection status

`.env.local` was absent at implementation time and the previously exposed legacy Supabase key still required owner rotation confirmation. Live auth connectivity is therefore **not verified**; all routing/guard behavior is validated with mocked auth/session contexts and unit tests. No service-role key is referenced by browser code (`apps/web/src/lib/supabase.ts` uses only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`).
