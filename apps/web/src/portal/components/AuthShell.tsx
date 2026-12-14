import type { ReactNode } from "react";
import { Link } from "./Link";

type AuthShellProps = {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
};

export function AuthShell({ title, subtitle, children, footer }: AuthShellProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-teal-800 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to account form
      </a>
      <div className="mx-auto grid min-h-screen max-w-6xl lg:grid-cols-[1.05fr_1fr]">
        <section className="relative hidden overflow-hidden bg-teal-900 p-10 text-white lg:flex lg:flex-col lg:justify-between">
          <Link href="/" className="relative z-10 flex items-center gap-3 text-white">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/15 text-sm font-bold">
              FP
            </span>
            <span className="text-sm font-semibold">FormPilot AI</span>
          </Link>

          <div className="relative z-10 max-w-md">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-teal-200">
              Customer portal
            </p>
            <h1 className="mt-4 text-4xl font-semibold tracking-tight">
              Keep your application details ready.
            </h1>
            <p className="mt-4 text-base leading-7 text-teal-100">
              Access your profile, documents, and application updates in one secure customer
              workspace.
            </p>
            <ul className="mt-8 space-y-3 text-sm text-teal-100">
              <li>• Your information stays scoped to your account.</li>
              <li>• Keep contact details current before an application.</li>
              <li>• Review documents and application updates in one place.</li>
            </ul>
          </div>

          <p className="relative z-10 text-xs text-teal-200">
            FormPilot AI · Customer account access
          </p>

          <div
            aria-hidden="true"
            className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-teal-700/60 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-emerald-500/20 blur-3xl"
          />
        </section>

        <main
          id="app-main"
          tabIndex={-1}
          className="flex items-center justify-center px-4 py-10 outline-none sm:px-8"
        >
          <div className="w-full max-w-md">
            <div className="mb-8 flex items-center gap-3 lg:hidden">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-teal-700 text-sm font-bold text-white">
                FP
              </span>
              <span className="text-sm font-semibold">FormPilot AI</span>
            </div>
            <h1 className="sr-only lg:hidden">FormPilot AI customer portal</h1>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">{subtitle}</p>
            <div className="mt-7">{children}</div>
            <div className="mt-6 text-sm text-slate-600">{footer}</div>
          </div>
        </main>
      </div>
    </div>
  );
}
