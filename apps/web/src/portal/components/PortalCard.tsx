import { useId, type ReactNode } from "react";

type PortalCardProps = {
  title?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  tone?: "default" | "muted" | "accent";
};

const tones = {
  default: "border-slate-200/80 bg-white",
  muted: "border-slate-200/70 bg-slate-50/70",
  accent: "border-blue-100 bg-blue-50/60",
} as const;

export function PortalCard({
  title,
  description,
  action,
  children,
  className,
  tone = "default",
}: PortalCardProps) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={title === undefined ? undefined : titleId}
      className={`rounded-2xl border p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.25)] sm:p-6 ${tones[tone]} ${className ?? ""}`}
    >
      {title === undefined && description === undefined && action === undefined ? null : (
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            {title === undefined ? null : (
              <h2 id={titleId} className="text-base font-semibold tracking-tight text-slate-900">
                {title}
              </h2>
            )}
            {description === undefined ? null : (
              <p className="mt-1 text-sm leading-6 text-slate-500">{description}</p>
            )}
          </div>
          {action === undefined ? null : <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={title === undefined && description === undefined ? "" : "mt-5"}>
        {children}
      </div>
    </section>
  );
}
