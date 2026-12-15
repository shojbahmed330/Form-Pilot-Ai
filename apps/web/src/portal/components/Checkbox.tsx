import { useId, type InputHTMLAttributes } from "react";

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  tone?: "teal" | "blue";
};

export function Checkbox({
  label,
  error,
  hint,
  tone = "blue",
  id,
  className,
  ...props
}: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const describedBy =
    [error === undefined ? null : `${inputId}-error`, hint === undefined ? null : `${inputId}-hint`]
      .filter((value) => value !== null)
      .join(" ") || undefined;
  const focusClasses = tone === "teal" ? "focus:ring-teal-100" : "focus:ring-blue-100";

  return (
    <div className={className}>
      <label
        htmlFor={inputId}
        className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-slate-700"
      >
        <input
          id={inputId}
          type="checkbox"
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy}
          aria-errormessage={error === undefined ? undefined : `${inputId}-error`}
          className={`h-5 w-5 touch-manipulation rounded border-slate-300 text-blue-700 outline-none focus:ring-2 focus-visible:!outline-none disabled:cursor-not-allowed disabled:opacity-60 ${focusClasses}`}
          {...props}
        />
        <span>{label}</span>
      </label>
      {hint === undefined ? null : (
        <p id={`${inputId}-hint`} className="mt-1.5 text-xs text-slate-500">
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p id={`${inputId}-error`} className="mt-1.5 text-xs font-medium text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}
