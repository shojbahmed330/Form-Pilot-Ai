import { appEnv } from "./config/env";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { usePathname } from "./lib/navigate";
import { PortalApp } from "./portal/PortalApp";

const publicPortalPaths = new Set([
  "/portal/login",
  "/portal/register",
  "/portal/forgot-password",
  "/portal/reset-password",
]);

const foundationItems = [
  { label: "Web shell", value: "Ready", state: "ready" },
  { label: "Customer portal UI", value: "Shell ready", state: "ready" },
  { label: "Authentication", value: "Session foundation", state: "ready" },
  { label: "API foundation", value: "Foundation only", state: "pending" },
] as const;

type AppProps = {
  pathname?: string;
};

function PlaceholderPage({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-5 py-12 sm:px-8">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-accent">{eyebrow}</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-slate-600">{description}</p>
        <p className="mt-6">
          <a className="font-semibold underline underline-offset-4" href="/">
            Return to foundation status
          </a>
        </p>
      </main>
    </div>
  );
}

function HealthPage() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-12 sm:px-8">
      <h1 className="text-3xl font-semibold">ok</h1>
      <p className="mt-3 text-slate-600">FormPilot AI Gate 1 web shell is running.</p>
    </main>
  );
}

export default function App({ pathname }: AppProps = {}) {
  const livePathname = usePathname();
  const currentPathname = pathname ?? livePathname;

  if (currentPathname === "/health") {
    return <HealthPage />;
  }

  if (currentPathname.startsWith("/app")) {
    return (
      <PlaceholderPage
        eyebrow="Staff route"
        title="Staff application placeholder"
        description="This route is reserved for the authorized staff application. Authentication, customer data, and product workflows are not implemented in Gate 1."
      />
    );
  }

  if (currentPathname.startsWith("/portal")) {
    const normalizedPortalPath = currentPathname.replace(/\/+$/, "") || "/portal";

    if (publicPortalPaths.has(normalizedPortalPath)) {
      return <PortalApp pathname={currentPathname} />;
    }

    return (
      <ProtectedRoute returnTo={currentPathname}>
        <PortalApp pathname={currentPathname} />
      </ProtectedRoute>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-5 py-8 sm:px-8">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-accent">
            Repository &amp; toolchain foundation
          </p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{appEnv.appName}</h1>
          <p className="max-w-2xl text-base leading-7 text-slate-600">
            Gate 1 provides the buildable workspace and minimal web shell. Product, API, worker,
            queue, database, and automation features are not implemented.
          </p>
          <nav aria-label="Foundation routes" className="mt-2 flex flex-wrap gap-4 text-sm">
            <a className="font-semibold underline underline-offset-4" href="/app">
              Staff route
            </a>
            <a className="font-semibold underline underline-offset-4" href="/portal">
              Customer portal route
            </a>
            <a className="font-semibold underline underline-offset-4" href="/health">
              Health status
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto grid max-w-5xl gap-6 px-5 py-10 sm:px-8 lg:grid-cols-[1.4fr_1fr]">
        <section
          aria-labelledby="foundation-status-heading"
          className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <h2 id="foundation-status-heading" className="text-xl font-semibold">
            Foundation status
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            This page is a development shell only. Portal session handling is separate.
          </p>
          <ul className="mt-6 divide-y divide-slate-200" aria-label="Gate 1 foundation status">
            {foundationItems.map((item) => (
              <li key={item.label} className="flex items-center justify-between gap-4 py-3">
                <span className="text-sm font-medium">{item.label}</span>
                <span
                  className={
                    item.state === "ready"
                      ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700"
                      : "rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600"
                  }
                >
                  {item.value}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <aside className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-semibold">Approved baseline</h2>
          <dl className="mt-4 space-y-4 text-sm">
            <div>
              <dt className="font-medium text-slate-500">Node.js</dt>
              <dd className="mt-1 font-mono text-slate-900">26.13.0 / 26.x</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">pnpm</dt>
              <dd className="mt-1 font-mono text-slate-900">12.27.0 workspace</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Environment</dt>
              <dd className="mt-1 font-mono text-slate-900">{appEnv.appEnv}</dd>
            </div>
          </dl>
          <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-900">
            Gate 1 only. No sign-in UI, product workflow, database, AI, automation, or external
            submission is available from this page.
          </p>
        </aside>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-5 py-6 text-sm text-slate-500 sm:px-8">
          FormPilot AI · Phase 1 Gate 1 · No production data
        </div>
      </footer>
    </div>
  );
}
