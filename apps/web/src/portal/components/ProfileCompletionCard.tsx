import { Button } from "./Button";
import { PortalCard } from "./PortalCard";
import { PortalIcon } from "./PortalIcon";

type ProfileCompletionCardProps = {
  percent: number;
  missing: readonly string[];
  onEdit?: (() => void) | undefined;
  editing?: boolean;
};

export function ProfileCompletionCard({
  percent,
  missing,
  onEdit,
  editing = false,
}: ProfileCompletionCardProps) {
  const complete = percent >= 100;
  const clamped = Math.max(0, Math.min(100, percent));

  return (
    <PortalCard
      title="Profile completion"
      description="A preview calculation based on the fields on this page."
      action={
        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
          {editing ? "Live preview" : "Preview"}
        </span>
      }
    >
      <div className="flex items-end justify-between gap-3">
        <p className="text-3xl font-semibold tracking-tight text-slate-950">{clamped}%</p>
        <span
          className={`mb-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
            complete ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
          }`}
        >
          {complete ? (
            <PortalIcon name="checkCircle" className="h-3.5 w-3.5" />
          ) : (
            <PortalIcon name="clock" className="h-3.5 w-3.5" />
          )}
          {complete ? "Complete" : "In progress"}
        </span>
      </div>

      <div
        className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"
        role="progressbar"
        aria-label="Profile completion"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${
            complete ? "bg-emerald-500" : "bg-blue-600"
          }`}
          style={{ width: `${clamped}%` }}
        />
      </div>

      <p className="mt-3 text-xs leading-5 text-slate-500">
        {complete
          ? "All preview fields are filled. Nothing has been saved to an account."
          : `${missing.length} field${missing.length === 1 ? "" : "s"} still need attention.`}
      </p>

      {missing.length > 0 ? (
        <ul className="mt-4 space-y-2">
          {missing.slice(0, 4).map((label) => (
            <li key={label} className="flex items-start gap-2 text-xs text-slate-600">
              <PortalIcon
                name="alertCircle"
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500"
              />
              {label}
            </li>
          ))}
          {missing.length > 4 ? (
            <li className="pl-5 text-xs text-slate-400">+{missing.length - 4} more</li>
          ) : null}
        </ul>
      ) : null}

      {onEdit === undefined ? null : (
        <Button type="button" variant="portal" onClick={onEdit} className="mt-5 w-full">
          Complete profile
        </Button>
      )}

      <p className="mt-3 text-[11px] leading-5 text-slate-400">
        This percentage is calculated locally from the preview fields and is not stored.
      </p>
    </PortalCard>
  );
}
