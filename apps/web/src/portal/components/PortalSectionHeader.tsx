import type { ReactNode } from "react";

type PortalSectionHeaderProps = {
  title: string;
  description?: string;
  action?: ReactNode;
  id?: string;
};

export function PortalSectionHeader({ title, description, action, id }: PortalSectionHeaderProps) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h2 id={id} className="text-lg font-semibold tracking-tight text-slate-950">
          {title}
        </h2>
        {description === undefined ? null : (
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">{description}</p>
        )}
      </div>
      {action === undefined ? null : <div className="shrink-0">{action}</div>}
    </div>
  );
}
