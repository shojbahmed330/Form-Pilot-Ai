# Web Accessibility & Responsive Foundation

**Status:** Implemented for existing web screens including Task 20 customer/staff screens; not a full WCAG audit.
**Date:** 2026-12-15 (continued after Task 20)
**Related:** [`../audit/phase-3-task-19-a5-accessibility-responsive-report.md`](../audit/phase-3-task-19-a5-accessibility-responsive-report.md), [`web-routing-auth-guards.md`](web-routing-auth-guards.md)

## 1. Scope

This foundation covers the existing customer portal, auth pages, routing states, staff workspace, and shared primitives. It does not add new product screens, Document Vault UI, or a second styling system.

## 2. Landmarks, headings, and keyboard access

- Each route renders one visible `main` landmark (`#app-main`, focusable `tabIndex={-1}`); PortalLayout has a skip link to `#portal-main`, AuthShell, StaffApp, FoundationPage, HealthPage, SessionError, SessionLoading, ForbiddenPage, NotFoundPage, and ConfigNotice have skip links to `#app-main`.
- Portal pages have one visible `h1` from `PortalPageContainer`; AuthShell provides a mobile-only accessible `h1` while the desktop marketing `h1` is shown at `lg+`. StaffApp renders one `h1` ("Business workspace") in loading/error/no-membership states and the organization `h1` in the loaded workspace; page titles and card titles use `h2`.
- Global `:focus-visible` uses a 3px teal outline with offset; component focus rings remain for portal/auth primitives.
- `PortalCard` sections use `aria-labelledby` when a title exists; untitled cards do not emit an empty labelled section.
- Modal navigation drawer: `role="dialog"`, `aria-modal="true"`, initial focus, Tab/Shift+Tab trap, Escape close, focus restoration, background `inert`/`aria-hidden` and scroll lock.
- Account menu: native `<details>/<summary>` keyboard support, Escape close with focus return, outside-interaction close, and close on navigation. Dropdown width is constrained to `calc(100vw - 1.5rem)`.
- Interactive targets use `min-h-11` (44px) for primary buttons/links and header/sidebar controls; `Button` defaults to `type="button"` and exposes `aria-busy` while loading.

## 3. Forms and feedback

- `TextField`, `SelectField`, and `Checkbox` generate unique hint/error IDs, use `aria-describedby`, set `aria-invalid` only on error, and expose `aria-errormessage` when an error exists. `Checkbox` uses a 44 px (`min-h-11`) label target.
- `Badge` provides text-only status styling (never color-only communication) with neutral/info/success/warning/danger/accent tones.
- Validation summaries use `role="alert"` and receive focus; field errors are associated with the input; hint/error text uses AA-oriented palette (`slate-600`/`rose-700`).
- `Alert` maps error to `role="alert"` and info/success to `role="status"`; loading skeletons use `role="status"`/`aria-live="polite"`.
- Status is never conveyed by color alone: badges include text, and workspace status rows include text values. Disabled controls include explanatory text/title.
- `prefers-reduced-motion: reduce` disables animations/transitions and scroll behavior.

## 4. Contrast and typography

- Replaced low-contrast `text-slate-400` on light surfaces with `text-slate-600`; dark navy hero secondary text uses `text-slate-300`.
- Placeholder text is `text-slate-500`; primary body uses `slate-700/800/900`.
- No new font system was introduced; existing Inter/system stack and Tailwind tokens continue.
- Exact contrast ratios and WCAG compliance are not claimed without a dedicated contrast audit.

## 5. Responsive foundation

- Existing Tailwind breakpoint system (`sm` 640, `md` 768, `lg` 1024, `xl` 1280) remains; no second CSS system.
- Portal sidebar becomes a drawer below `lg`; auth brand panel hides below `lg`; grids collapse to 1–2 columns.
- Dialogs/drawers use viewport-relative width (`w-[86%] max-w-sm`), account menu is viewport-constrained, and long text wraps (`overflow-wrap: break-word`).
- `scroll-padding-top: 5rem` accounts for the sticky portal header.
- No `<table>` exists in the current UI. Future staff tables must use a responsive container (horizontal scroll with accessible label, or stacked card rows below `md`) before shipping.
- `Checkbox` and `Badge` were added after Task 20 provided real callers. `Textarea`, `Radio`, generic `FormField`, and a second shared `Dialog` still have no current callers; `ResponsiveNavigationDrawer` remains the dialog/focus-trap implementation and should be extracted only when a second dialog caller appears.

## 6. Verification

- Automated: web unit tests (including field ID/ARIA, card labelling, AuthShell heading/skip link, ErrorBoundary, routing/auth guards).
- Responsive: headless Chrome (CDP) at 320, 375, 430, 768, 1024, 1440 px across 16 routes (including the new access, activity, notifications, settings, support, and applications pages) — 96 samples, 0 failures: no horizontal overflow, one accessible `h1`, one `main`, and skip link presence verified. The `/app` preview shows the guarded auth-state screen; the authenticated staff workspace is covered by component/DOM tests because Supabase Auth connectivity was intentionally skipped.
- Automated accessibility tests: new `Badge`/`Checkbox` tests, `PortalAccessibility.test.tsx` route landmark/skip-link checks, StaffApp early-state landmark/skip-link test, Foundation skip-link test, and `useRouteFocus` test.
- Not performed: full WCAG audit, axe/Pa11y automated scan (tooling not installed; no new dependencies), screen-reader manual session, Playwright visual regression (Playwright remains deferred), certified contrast measurements.
- Live Supabase auth remains blocked until owner key rotation and `.env.local` configuration; this task did not touch `.env.local`, credentials, Supabase configuration, database, Auth, or remote data.
