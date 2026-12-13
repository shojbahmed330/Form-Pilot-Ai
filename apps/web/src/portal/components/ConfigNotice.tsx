import { Link } from "./Link";

export function ConfigNotice() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-xl rounded-2xl border border-amber-200 bg-white p-7 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700">
          Portal configuration
        </p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">
          Connect Supabase to use the customer portal
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Set <code className="rounded bg-slate-100 px-1.5 py-0.5">VITE_SUPABASE_URL</code> and{" "}
          <code className="rounded bg-slate-100 px-1.5 py-0.5">VITE_SUPABASE_ANON_KEY</code> to your
          local Supabase values, then restart the Vite server. Never use a service-role key in the
          browser.
        </p>
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
          Get the local values with <code className="font-mono">supabase status</code>. The anon key
          is a public browser key; keep the service-role key server-side.
        </p>
        <p className="mt-6">
          <Link href="/" className="font-semibold text-teal-800 underline underline-offset-4">
            Return to the landing page
          </Link>
        </p>
      </div>
    </div>
  );
}
