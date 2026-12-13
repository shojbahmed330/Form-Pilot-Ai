import type { ReactNode } from "react";

type AlertProps = {
  variant?: "info" | "success" | "error";
  title?: string;
  children: ReactNode;
};

const styles = {
  info: "border-sky-200 bg-sky-50 text-sky-900",
  success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  error: "border-rose-200 bg-rose-50 text-rose-900",
} as const;

export function Alert({ variant = "info", title, children }: AlertProps) {
  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={`rounded-xl border px-4 py-3 text-sm leading-6 ${styles[variant]}`}
    >
      {title === undefined ? null : <p className="font-semibold">{title}</p>}
      <div className={title === undefined ? "" : "mt-1"}>{children}</div>
    </div>
  );
}
