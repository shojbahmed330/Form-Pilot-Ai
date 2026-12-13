import type { ReactNode } from "react";

type PortalPageContainerProps = {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
};

export function PortalPageContainer({
  eyebrow,
  title,
  description,
  actions,
  children,
}: PortalPageContainerProps) {
  return (
    <div className="portal-page-enter">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          {eyebrow === undefined ? null : (
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-blue-700">
              {eyebrow}
            </p>
          )}
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">
            {title}
          </h1>
          {description === undefined ? null : (
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">{description}</p>
          )}
        </div>
        {actions === undefined ? null : <div className="flex shrink-0 gap-2">{actions}</div>}
      </header>
      <div className="mt-6 space-y-5 sm:mt-7 sm:space-y-6">{children}</div>
    </div>
  );
}
