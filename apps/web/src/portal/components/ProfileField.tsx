import { PortalIcon, type PortalIconName } from "./PortalIcon";

type ProfileFieldProps = {
  icon: PortalIconName;
  label: string;
  value: string;
};

export function ProfileField({ icon, label, value }: ProfileFieldProps) {
  const isEmpty = value.trim().length === 0;

  return (
    <div className="flex items-start gap-3 rounded-xl border border-slate-200/70 bg-slate-50/60 p-3.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500">
        <PortalIcon name={icon} className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">
          {label}
        </dt>
        <dd
          className={`mt-0.5 break-words text-sm ${
            isEmpty ? "text-slate-400" : "font-medium text-slate-800"
          }`}
        >
          {isEmpty ? "Not provided" : value}
        </dd>
      </div>
    </div>
  );
}
