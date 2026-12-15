import { Link } from "../portal/components/Link";
import { PortalIcon } from "../portal/components/PortalIcon";

type ForbiddenPageProps = {
  title?: string;
  description?: string;
  primaryHref?: string;
  primaryLabel?: string;
};

export function ForbiddenPage({
  title = "Access denied",
  description = "Your account does not have permission to open this area. If you believe this is a mistake, contact your administrator.",
  primaryHref = "/",
  primaryLabel = "Return to home",
}: ForbiddenPageProps) {
  return (
    <>
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to access message
      </a>
      <main
        id="app-main"
        tabIndex={-1}
        className="flex min-h-screen items-center justify-center bg-[#f4f7fb] px-4 py-10 text-slate-900 outline-none"
      >
        <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04),0_24px_60px_-32px_rgba(15,23,42,0.35)]">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-amber-200 bg-amber-50 text-amber-700">
            <PortalIcon name="lock" className="h-5 w-5" />
          </span>
          <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-700">
            Forbidden
          </p>
          <h1 className="mt-2 text-lg font-semibold tracking-tight text-slate-950">{title}</h1>
          <p role="alert" className="mt-2 text-sm leading-6 text-slate-500">
            {description}
          </p>
          <Link
            href={primaryHref}
            className="mt-6 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
          >
            {primaryLabel}
          </Link>
          <Link
            href="/"
            className="mt-4 inline-flex min-h-11 items-center justify-center text-xs font-semibold text-blue-700 underline-offset-4 transition hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
          >
            Return to home
          </Link>
        </div>
      </main>
    </>
  );
}
