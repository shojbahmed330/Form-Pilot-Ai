import { PortalIcon, type PortalIconName } from "./PortalIcon";

export type ActivityFeedItem = {
  id: string;
  icon: PortalIconName;
  title: string;
  description: string;
  badge?: string;
};

type ActivityFeedProps = {
  items: readonly ActivityFeedItem[];
};

export function ActivityFeed({ items }: ActivityFeedProps) {
  return (
    <ol className="space-y-0">
      {items.map((item, index) => (
        <li key={item.id} className="relative flex gap-3.5 pb-5 last:pb-0">
          {index < items.length - 1 ? (
            <span
              aria-hidden="true"
              className="absolute left-[19px] top-10 h-[calc(100%-2.75rem)] w-px bg-slate-200"
            />
          ) : null}
          <span className="relative z-10 grid h-10 w-10 shrink-0 place-items-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm">
            <PortalIcon name={item.icon} className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-slate-900">{item.title}</p>
              {item.badge === undefined ? null : (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                  {item.badge}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-5 text-slate-500">{item.description}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
