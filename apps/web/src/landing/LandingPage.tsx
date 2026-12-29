import { appEnv } from "../config/env";
import { Link } from "../portal/components/Link";

const FEATURES = [
  {
    title: "Chat-first workspace",
    description:
      "Connect a customer by email or phone with OTP, then start an application by typing what you need in English, Banglish or Bengali.",
  },
  {
    title: "Guided application autopilot",
    description:
      "AI reads the approved application page, maps the customer's profile and vault documents, and shows exactly what is still missing.",
  },
  {
    title: "Human approval before submit",
    description:
      "Nothing is submitted silently. Review the prepared application and confirm with a two-step Approve & Submit; sensitive steps always stop for a person.",
  },
] as const;

export function LandingPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-white to-blue-50/60 text-slate-900">
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to main content
      </a>

      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-8">
        <Link href="/" className="inline-flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-blue-900 to-teal-600 text-white shadow-md shadow-blue-900/20">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5">
              <path
                d="M12 2.5l1.9 5.4 5.6 2.1-5.6 2.1L12 17.5l-1.9-5.4L4.5 10l5.6-2.1L12 2.5z"
                fill="currentColor"
              />
              <path
                d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z"
                fill="currentColor"
                opacity="0.7"
              />
            </svg>
          </span>
          <span className="text-base font-semibold tracking-tight text-slate-950">
            {appEnv.appName}
          </span>
        </Link>
        <nav aria-label="Account" className="flex items-center gap-1.5 sm:gap-2">
          <Link
            href="/portal/login"
            className="inline-flex min-h-11 items-center rounded-xl px-3.5 text-sm font-semibold text-slate-700 transition hover:bg-white hover:text-slate-950"
          >
            Customer sign in
          </Link>
          <Link
            href="/portal/login?returnTo=%2Fapp"
            className="inline-flex min-h-11 items-center rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800"
          >
            Staff sign in
          </Link>
        </nav>
      </header>

      <main
        id="app-main"
        tabIndex={-1}
        className="mx-auto max-w-6xl px-5 pb-16 pt-8 outline-none sm:px-8 sm:pt-14"
      >
        <section className="mx-auto max-w-3xl text-center">
          <p className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-blue-800 shadow-sm">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            AI-powered application workspace
          </p>
          <h1 className="mt-6 text-4xl font-semibold tracking-tight text-slate-950 sm:text-5xl">
            Run customer applications from one chat.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-slate-600 sm:text-lg">
            FormPilot AI helps business teams connect customers with OTP verification, prepare
            applications with AI, collect missing documents by QR and submit only after a human
            approves.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/portal/login?returnTo=%2Fapp"
              className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-gradient-to-r from-slate-900 via-blue-900 to-blue-800 px-6 text-sm font-semibold text-white shadow-md shadow-blue-900/15 transition hover:brightness-110 sm:w-auto"
            >
              Open staff workspace
            </Link>
            <Link
              href="/portal/register"
              className="inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-6 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-blue-200 hover:text-blue-800 sm:w-auto"
            >
              Create customer account
            </Link>
          </div>
          <p className="mt-4 text-xs text-slate-500">
            Staff sign in uses the same secure sign-in page and returns you to your workspace.
          </p>
        </section>

        <section aria-label="How FormPilot AI works" className="mt-16 grid gap-4 sm:grid-cols-3">
          {FEATURES.map((feature, index) => (
            <article
              key={feature.title}
              className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_16px_36px_-28px_rgba(15,23,42,0.45)]"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-50 to-teal-50 text-sm font-bold text-blue-700 ring-1 ring-blue-100">
                {index + 1}
              </span>
              <h2 className="mt-4 text-base font-semibold text-slate-900">{feature.title}</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">{feature.description}</p>
            </article>
          ))}
        </section>
      </main>

      <footer className="border-t border-slate-200/70 bg-white/70">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-5 py-6 text-xs text-slate-500 sm:flex-row sm:px-8">
          <p>© {new Date().getFullYear()} FormPilot AI</p>
          <nav aria-label="Footer" className="flex items-center gap-4">
            <Link href="/portal/login" className="font-medium text-slate-600 hover:text-slate-900">
              Customer sign in
            </Link>
            <Link
              href="/portal/login?returnTo=%2Fapp"
              className="font-medium text-slate-600 hover:text-slate-900"
            >
              Staff sign in
            </Link>
            <Link href="/health" className="font-medium text-slate-600 hover:text-slate-900">
              Health
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
