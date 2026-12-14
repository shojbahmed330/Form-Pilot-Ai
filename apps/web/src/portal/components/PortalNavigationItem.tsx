import { Link } from "./Link";
import { PortalIcon } from "./PortalIcon";
import type { PortalNavItem } from "../navigation";

type PortalNavigationItemProps = {
  item: PortalNavItem;
  pathname: string;
  collapsed?: boolean;
  onNavigate?: (() => void) | undefined;
};

export function PortalNavigationItem({
  item,
  pathname,
  collapsed = false,
  onNavigate,
}: PortalNavigationItemProps) {
  const active =
    item.href === "/portal"
      ? pathname === "/portal" || pathname === "/portal/overview"
      : pathname.startsWith(item.href);

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={`group relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors duration-200 ${
        active
          ? "bg-blue-50 text-blue-800"
          : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-950"
      } ${collapsed ? "justify-center px-2" : ""}`}
      title={collapsed ? item.label : undefined}
    >
      {active ? (
        <span
          aria-hidden="true"
          className="absolute -left-3 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-blue-600"
        />
      ) : null}
      <PortalIcon
        name={item.icon}
        className={`h-5 w-5 shrink-0 transition-transform duration-200 group-hover:scale-105 ${
          active ? "text-blue-700" : "text-slate-600 group-hover:text-slate-600"
        }`}
      />
      {collapsed ? (
        <span className="sr-only">{item.label}</span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <span className="truncate">{item.label}</span>
          {item.comingSoon ? (
            <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Soon
            </span>
          ) : null}
        </span>
      )}
      {active ? <span className="sr-only">(current page)</span> : null}
    </Link>
  );
}
