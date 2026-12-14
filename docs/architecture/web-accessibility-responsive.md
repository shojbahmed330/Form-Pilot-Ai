# Web Accessibility & Responsive Foundation

**Status:** Implemented for existing web screens; not a full WCAG audit.
**Date:** 2026-12-15
**Related:** [`../audit/phase-3-task-19-a5-accessibility-responsive-report.md`](../audit/phase-3-task-19-a5-accessibility-responsive-report.md), [`web-routing-auth-guards.md`](web-routing-auth-guards.md)

## 1. Scope

This foundation covers the existing customer portal, auth pages, routing states, and shared primitives. It does not add new product screens, staff workspaces, Document Vault UI, or a second styling system.

## 2. Landmarks, headings, and keyboard access

- Each route renders one visible `main` landmark (`#app-main`, focusable `tabIndex={-1}`); PortalLayout has a skip link to `#portal-main`, AuthShell has a skip link to `#app-main`.
- Portal pages have one visible `h1` from `PortalPageContainer`; AuthShell provides a mobile-only accessible `h1` while the desktop marketing `h1` is shown at `lg+`.
- Global `:focus-visible` uses a 3px teal outline with offset; component focus rings remain for portal/auth primitives.
- `PortalCard` sections use `aria-labelledby` when a title exists; untitled cards do not emit an empty labelled section.
- Modal navigation drawer: `role="dialog"`, `aria-modal="true"`, initial focus, Tab/Shift+Tab trap, Escape close, focus restoration, background `inert`/`aria-hidden` and scroll lock.
- Account menu: native `<details>/<summary>` keyboard support, Escape close with focus return, outside-interaction close, and close on navigation. Dropdown width is constrained to `calc(100vw - 1.5rem)`.
- Interactive targets use `min-h-11` (44px) for primary buttons/links and header/sidebar controls; `Button` defaults to `type="button"` and exposes `aria-busy` while loading.

## 3. Forms and feedback

- `TextField` and `SelectField` generate unique hint/error IDs, use `aria-describedby`, set `aria-invalid` only on error, and expose `aria-errormessage` when an error exists.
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
- Existing missing primitives (`Textarea`, `Checkbox`, `Radio`, shared `Dialog`, shared `Badge`, generic `FormField`) have no current callers and were not invented in A5; they should be added with the first real screen that needs them, following these contracts.

## 6. Verification

- Automated: web unit tests (including field ID/ARIA, card labelling, AuthShell heading/skip link, ErrorBoundary, routing/auth guards).
- Responsive: headless Chrome (CDP) at 320, 375, 430, 768, 1024, 1440 px across `/portal`, `/portal/profile`, `/portal/documents`, `/portal/applications`, `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/app`, `/` — no horizontal overflow or missing main landmarks; single visible `h1` per route.
- Not performed: full WCAG audit, axe/Pa11y automated scan, screen-reader manual session, Playwright visual regression (Playwright remains deferred).
- Live Supabase auth remains blocked until owner key rotation and `.env.local` configuration; this task did not touch `.env.local` or credentials.
