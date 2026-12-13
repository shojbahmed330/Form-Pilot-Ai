import { Link } from "./Link";
import { PortalIcon } from "./PortalIcon";
import { findPortalNavItem } from "../navigation";

type PortalHeaderProps = {
  pathname: string;
  onOpenNavigation: () => void;
};

export function PortalHeader({ pathname, onOpenNavigation }: PortalHeaderProps) {
  const current = findPortalNavItem(pathname);

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onOpenNavigation}
          className="grid h-10 w-10 place-items-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-950 lg:hidden"
          aria-label="Open navigation"
        >
          <PortalIcon name="menu" className="h-5 w-5" />
        </button>

        <Link
          href="/portal"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-navy-900 text-[11px] font-bold tracking-tight text-white shadow-sm lg:hidden"
        >
          <span aria-hidden="true">FP</span>
          <span className="sr-only">FormPilot AI customer portal home</span>
        </Link>

        <div className="min-w-0 flex-1">
          <p className="hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400 sm:block">
            Customer portal
          </p>
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold tracking-tight text-slate-900">
              {current.label}
            </h2>
            {current.comingSoon ? (
              <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 sm:inline">
                Coming soon
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            disabled
            className="grid h-10 w-10 place-items-center rounded-xl text-slate-400 transition disabled:cursor-not-allowed"
            aria-label="Notifications are not available in this UI shell"
            title="Notifications will be available in a later task"
          >
            <PortalIcon name="bell" className="h-5 w-5" />
          </button>

          <details className="group relative">
            <summary
              className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-xl px-1.5 py-1.5 transition hover:bg-slate-100 [&::-webkit-details-marker]:hidden"
              aria-label="Open account menu"
            >
              <span className="grid h-8 w-8 place-items-center rounded-full border border-slate-200 bg-slate-50 text-slate-500">
                <PortalIcon name="user" className="h-4 w-4" />
              </span>
              <span className="hidden text-xs font-medium text-slate-600 sm:block">Account</span>
              <PortalIcon
                name="chevronDown"
                className="hidden h-4 w-4 text-slate-400 transition group-open:rotate-180 sm:block"
              />
            </summary>

            <div className="absolute right-0 top-full z-40 mt-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              <div className="border-b border-slate-100 px-4 py-3">
                <p className="text-xs font-semibold text-slate-800">Guest preview</p>
                <p className="mt-0.5 text-xs leading-5 text-slate-500">
                  Account access will appear here after authentication is connected.
                </p>
              </div>
              <div className="p-1.5">
                <Link
                  href="/portal/settings"
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 transition hover:bg-slate-50"
                >
                  <PortalIcon name="settings" className="h-4 w-4 text-slate-400" />
                  Account settings
                </Link>
                <button
                  type="button"
                  disabled
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-400 disabled:cursor-not-allowed"
                  title="Authentication will be implemented in a later task"
                >
                  <PortalIcon name="lock" className="h-4 w-4" />
                  Sign in — later task
                </button>
                <button
                  type="button"
                  disabled
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-400 disabled:cursor-not-allowed"
                  title="Help and support will be added later"
                >
                  <PortalIcon name="sparkles" className="h-4 w-4" />
                  Help &amp; support
                </button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
