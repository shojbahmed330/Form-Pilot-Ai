import type { ButtonHTMLAttributes, ReactNode } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "portal";
  loading?: boolean;
  children: ReactNode;
};

const variants = {
  primary:
    "bg-teal-700 text-white shadow-sm hover:bg-teal-800 focus-visible:ring-teal-200 disabled:bg-teal-700/60",
  secondary:
    "border border-slate-300 bg-white text-slate-800 shadow-sm hover:bg-slate-50 focus-visible:ring-slate-200 disabled:bg-slate-100",
  ghost: "text-slate-700 hover:bg-slate-100 focus-visible:ring-slate-200",
  danger: "bg-rose-700 text-white hover:bg-rose-800 focus-visible:ring-rose-200",
  portal:
    "bg-navy-900 text-white shadow-sm hover:bg-navy-800 focus-visible:ring-blue-200 disabled:bg-navy-900/60",
} as const;

export function Button({
  variant = "primary",
  loading = false,
  className,
  disabled,
  type = "button",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-11 touch-manipulation items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus-visible:!outline-none focus-visible:ring-4 disabled:cursor-not-allowed ${variants[variant]} ${className ?? ""}`}
      disabled={disabled || loading}
      aria-busy={loading ? true : undefined}
      {...props}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      ) : null}
      {children}
    </button>
  );
}
