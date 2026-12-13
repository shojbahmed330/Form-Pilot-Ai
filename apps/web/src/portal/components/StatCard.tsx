import type { ReactNode } from "react";
import { PortalIcon, type PortalIconName } from "./PortalIcon";

type StatCardProps = {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: PortalIconName;
  accent?: "blue" | "amber" | "emerald" | "cyan";
  badge?: string;
};

const accents = {
  blue: "bg-blue-50 text-blue-700 ring-blue-100",
  amber: "bg-amber-50 text-amber-700 ring-amber-100",
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  cyan: "bg-cyan-50 text-cyan-700 ring-cyan-100",
} as const;

export function StatCard({ label, value, hint, icon, accent = "blue", badge }: StatCardProps) {
  return (
    <div className="group flex h-full flex-col rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-22px_rgba(15,23,42,0.3)] transition duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-[0_18px_36px_-24px_rgba(37,99,235,0.4)] sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="min-h-10 text-sm font-medium text-slate-600 sm:min-h-0">{label}</p>
        {icon === undefined ? null : (
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1 ring-inset ${accents[accent]}`}
          >
            <PortalIcon name={icon} className="h-4 w-4" />
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <p className="text-3xl font-semibold tracking-tight text-slate-950">{value}</p>
        {badge === undefined ? null : (
          <span className="mb-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
            {badge}
          </span>
        )}
      </div>
      {hint === undefined ? null : <p className="mt-2 text-xs leading-5 text-slate-500">{hint}</p>}
    </div>
  );
}
