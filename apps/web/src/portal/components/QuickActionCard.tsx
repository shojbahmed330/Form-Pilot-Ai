import { Link } from "./Link";
import { PortalIcon, type PortalIconName } from "./PortalIcon";

type QuickActionCardProps = {
  href: string;
  title: string;
  description: string;
  icon: PortalIconName;
  comingSoon?: boolean;
};

export function QuickActionCard({
  href,
  title,
  description,
  icon,
  comingSoon = false,
}: QuickActionCardProps) {
  return (
    <Link
      href={href}
      className="group flex h-full flex-col rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-22px_rgba(15,23,42,0.3)] transition duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-[0_18px_40px_-24px_rgba(37,99,235,0.45)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-100 transition group-hover:bg-blue-100">
          <PortalIcon name={icon} className="h-5 w-5" />
        </span>
        <PortalIcon
          name="arrowRight"
          className="mt-1 h-4 w-4 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-blue-600"
        />
      </span>
      <span className="mt-4 text-sm font-semibold text-slate-900">{title}</span>
      <span className="mt-1 block text-xs leading-5 text-slate-500">{description}</span>
      {comingSoon ? (
        <span className="mt-3 inline-flex w-fit rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
          Soon
        </span>
      ) : null}
    </Link>
  );
}
