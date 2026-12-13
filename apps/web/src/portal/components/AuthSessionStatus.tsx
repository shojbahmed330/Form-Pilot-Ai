import type { ReactNode } from "react";
import { AuthShell } from "./AuthShell";
import { Link } from "./Link";

type AuthSessionStatusProps = {
  title: string;
  description: string;
  message: string;
  footer?: ReactNode;
};

export function AuthSessionStatus({ title, description, message, footer }: AuthSessionStatusProps) {
  return (
    <AuthShell
      title={title}
      subtitle={description}
      footer={
        footer ?? (
          <p>
            Need to sign in instead?{" "}
            <Link href="/portal/login" className="font-semibold text-teal-800">
              Go to sign in
            </Link>
          </p>
        )
      }
    >
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50/60 p-4 text-sm text-blue-900"
      >
        <span
          aria-hidden="true"
          className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-blue-700 border-t-transparent"
        />
        <span>{message}</span>
      </div>
    </AuthShell>
  );
}
