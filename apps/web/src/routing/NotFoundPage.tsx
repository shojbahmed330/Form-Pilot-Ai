import { Link } from "../portal/components/Link";
import { PortalIcon } from "../portal/components/PortalIcon";

export function NotFoundPage() {
  return (
    <>
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to page content
      </a>
      <main
        id="app-main"
        tabIndex={-1}
        className="flex min-h-screen items-center justify-center bg-[#f4f7fb] px-4 py-10 text-slate-900 outline-none"
      >
        <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04),0_24px_60px_-32px_rgba(15,23,42,0.35)]">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-slate-200 bg-slate-50 text-slate-500">
            <PortalIcon name="overview" className="h-5 w-5" />
          </span>
          <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-600">
            404
          </p>
          <h1 className="mt-2 text-lg font-semibold tracking-tight text-slate-950">
            Page not found
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            The page you requested does not exist or may have moved.
          </p>
          <Link
            href="/"
            className="mt-6 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            Return to home
          </Link>
        </div>
      </main>
    </>
  );
}
