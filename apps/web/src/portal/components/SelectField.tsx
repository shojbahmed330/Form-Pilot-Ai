import { useId, type SelectHTMLAttributes } from "react";

export type SelectOption = {
  value: string;
  label: string;
};

type SelectFieldProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  options: readonly SelectOption[];
  error?: string | undefined;
  hint?: string | undefined;
};

export function SelectField({
  label,
  options,
  error,
  hint,
  id,
  className,
  ...props
}: SelectFieldProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const describedBy =
    [
      error === undefined ? null : `${selectId}-error`,
      hint === undefined ? null : `${selectId}-hint`,
    ]
      .filter((value) => value !== null)
      .join(" ") || undefined;

  return (
    <div className={className}>
      <label htmlFor={selectId} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <select
        id={selectId}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy}
        aria-errormessage={error === undefined ? undefined : `${selectId}-error`}
        className={`mt-2 min-h-11 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 focus-visible:!outline-none ${
          error === undefined ? "border-slate-300" : "border-rose-400"
        }`}
        {...props}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint === undefined ? null : (
        <p id={`${selectId}-hint`} className="mt-1.5 text-xs text-slate-500">
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p id={`${selectId}-error`} className="mt-1.5 text-xs font-medium text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}
