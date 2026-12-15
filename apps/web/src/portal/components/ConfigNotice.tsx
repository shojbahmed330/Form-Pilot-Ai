import { Link } from "./Link";

export function ConfigNotice() {
  return (
    <>
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to configuration notice
      </a>
      <main
        id="app-main"
        tabIndex={-1}
        className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 outline-none"
      >
        <div className="w-full max-w-xl rounded-2xl border border-amber-200 bg-white p-7 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700">
            Portal configuration
          </p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">
            Connect Supabase to use the customer portal
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            Set <code className="rounded bg-slate-100 px-1.5 py-0.5">VITE_SUPABASE_URL</code> and{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5">VITE_SUPABASE_ANON_KEY</code> to
            your local Supabase values, then restart the Vite server. Never use a service-role key
            in the browser.
          </p>
          <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
            Get the local values with <code className="font-mono">supabase status</code>. The anon
            key is a public browser key; keep the service-role key server-side.
          </p>
          <p className="mt-6">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center font-semibold text-teal-800 underline underline-offset-4"
            >
              Return to the landing page
            </Link>
          </p>
        </div>
      </main>
    </>
  );
}
