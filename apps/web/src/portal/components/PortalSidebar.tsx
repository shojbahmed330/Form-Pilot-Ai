import { Link } from "./Link";
import { PortalIcon } from "./PortalIcon";
import { PortalNavigationItem } from "./PortalNavigationItem";
import { portalNavItems } from "../navigation";

type PortalSidebarProps = {
  pathname: string;
  collapsed?: boolean;
  onToggle?: () => void;
  onClose?: () => void;
  onNavigate?: () => void;
  className?: string;
};

export function PortalSidebar({
  pathname,
  collapsed = false,
  onToggle,
  onClose,
  onNavigate,
  className,
}: PortalSidebarProps) {
  return (
    <div className={`flex h-full flex-col bg-white ${className ?? ""}`}>
      <div
        className={`flex items-center gap-3 border-b border-slate-100 px-4 py-4 ${collapsed ? "justify-center" : "justify-between"}`}
      >
        <Link href="/portal" onClick={onNavigate} className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-navy-900 text-sm font-bold tracking-tight text-white shadow-sm">
            FP
          </span>
          {collapsed ? null : (
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold tracking-tight text-slate-950">
                FormPilot AI
              </span>
              <span className="block truncate text-[11px] font-medium uppercase tracking-[0.14em] text-slate-600">
                Customer portal
              </span>
            </span>
          )}
        </Link>

        {onClose === undefined ? null : (
          <button
            type="button"
            onClick={onClose}
            className="grid h-11 w-11 place-items-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close navigation"
          >
            <PortalIcon name="close" className="h-5 w-5" />
          </button>
        )}

        {onToggle === undefined ? null : (
          <button
            type="button"
            onClick={onToggle}
            className="hidden h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-700 lg:grid"
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            aria-expanded={!collapsed}
          >
            <PortalIcon name="panelLeft" className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav aria-label="Customer portal" className="flex-1 overflow-y-auto px-3 py-4">
        <p
          className={`mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600 ${
            collapsed ? "sr-only" : ""
          }`}
        >
          Workspace
        </p>
        <ul className="space-y-1">
          {portalNavItems.map((item) => (
            <li key={item.href}>
              <PortalNavigationItem
                item={item}
                pathname={pathname}
                collapsed={collapsed}
                onNavigate={onNavigate}
              />
            </li>
          ))}
        </ul>
      </nav>

      <div className={`border-t border-slate-100 p-3 ${collapsed ? "hidden" : ""}`}>
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <PortalIcon name="lock" className="h-4 w-4 text-slate-600" />
            Portal preview
          </div>
          <p className="mt-1.5 text-xs leading-5 text-slate-500">
            Profile and document reads are connected where configured. Applications and settings
            remain previews.
          </p>
        </div>
      </div>
    </div>
  );
}
