import { useId, type InputHTMLAttributes } from "react";

type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  tone?: "teal" | "blue";
};

export function TextField({
  label,
  error,
  hint,
  tone = "teal",
  id,
  className,
  ...props
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const describedBy =
    [error === undefined ? null : `${inputId}-error`, hint === undefined ? null : `${inputId}-hint`]
      .filter((value) => value !== null)
      .join(" ") || undefined;
  const focusClasses =
    tone === "blue"
      ? "focus:border-blue-500 focus:ring-blue-100"
      : "focus:border-teal-600 focus:ring-teal-100";

  return (
    <div className={className}>
      <label htmlFor={inputId} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy}
        aria-errormessage={error === undefined ? undefined : `${inputId}-error`}
        className={`mt-2 min-h-11 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-500 focus:ring-2 focus-visible:!outline-none ${focusClasses} ${
          error === undefined ? "border-slate-300" : "border-rose-400"
        }`}
        {...props}
      />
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
