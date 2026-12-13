import { useEffect, useState } from "react";
import { EmptyState } from "../components/EmptyState";
import { Link } from "../components/Link";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalIcon, type PortalIconName } from "../components/PortalIcon";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { StatCard } from "../components/StatCard";
import { portalNavItems } from "../navigation";

const quickLinks: Array<{
  href: string;
  label: string;
  description: string;
  icon: PortalIconName;
}> = [
  {
    href: "/portal/profile",
    label: "My Profile",
    description: "Keep your personal details ready for applications.",
    icon: "profile",
  },
  {
    href: "/portal/documents",
    label: "My Documents",
    description: "A secure home for reusable identity documents.",
    icon: "documents",
  },
  {
    href: "/portal/applications",
    label: "Applications",
    description: "Follow applications prepared on your behalf.",
    icon: "applications",
  },
  {
    href: "/portal/activity",
    label: "Activity",
    description: "Review account and application events.",
    icon: "activity",
  },
];

export function OverviewPage() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 180);
    return () => window.clearTimeout(timer);
  }, []);

  if (!ready) {
    return (
      <div className="portal-page-enter space-y-5 sm:space-y-6">
        <LoadingSkeletonCard label="Loading portal overview" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <LoadingSkeletonCard />
          <LoadingSkeletonCard />
          <LoadingSkeletonCard />
          <LoadingSkeletonCard />
        </div>
        <LoadingSkeletonCard label="Loading overview sections" />
      </div>
    );
  }

  return (
    <PortalPageContainer
      eyebrow="Customer workspace"
      title="Overview"
      description="A clear starting point for your profile, documents, and applications."
    >
      <section className="portal-card-enter relative overflow-hidden rounded-2xl bg-navy-900 p-6 text-white shadow-[0_24px_60px_-32px_rgba(15,23,42,0.75)] sm:p-8">
        <div
          aria-hidden="true"
          className="absolute -right-16 -top-20 h-56 w-56 rounded-full bg-blue-500/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-24 left-1/3 h-48 w-48 rounded-full bg-cyan-400/10 blur-3xl"
        />
        <div className="relative max-w-2xl">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-cyan-100">
            <PortalIcon name="sparkles" className="h-3.5 w-3.5" />
            UI preview
          </span>
          <h2 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl">
            Welcome to your customer portal
          </h2>
          <p className="mt-3 max-w-xl text-sm leading-6 text-slate-300 sm:text-base sm:leading-7">
            Your personalized account overview will appear here once authentication and customer
            data are connected. This shell is ready for the next Phase 3 features.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Link
              href="/portal/profile"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-navy-900 transition hover:bg-cyan-50"
            >
              Explore profile area
              <PortalIcon name="arrowRight" className="h-4 w-4" />
            </Link>
            <Link
              href="/portal/documents"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
            >
              View documents area
            </Link>
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="portal-card-enter" style={{ animationDelay: "40ms" }}>
          <StatCard
            label="Account status"
            value="Not connected"
            hint="Authentication will be enabled later."
          />
        </div>
        <div className="portal-card-enter" style={{ animationDelay: "80ms" }}>
          <StatCard
            label="Profile completion"
            value="—"
            hint="Profile data is not connected yet."
          />
        </div>
        <div className="portal-card-enter" style={{ animationDelay: "120ms" }}>
          <StatCard label="Documents" value="—" hint="The Document Vault is a later task." />
        </div>
        <div className="portal-card-enter" style={{ animationDelay: "160ms" }}>
          <StatCard label="Applications" value="—" hint="Application data is not connected yet." />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <PortalCard
          title="Profile completion"
          description="A visual guide for the details that will strengthen your applications."
          className="portal-card-enter"
        >
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-3xl font-semibold tracking-tight text-slate-950">0%</p>
              <p className="mt-1 text-sm text-slate-500">Waiting for account data</p>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500">
              Not started
            </span>
          </div>
          <div
            className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-label="Profile completion"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={0}
          >
            <div className="h-full w-0 rounded-full bg-blue-600" />
          </div>
          <ul className="mt-5 space-y-3">
            {["Personal details", "Contact information", "Profile photo"].map((item) => (
              <li key={item} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-2 text-slate-600">
                  <span className="grid h-5 w-5 place-items-center rounded-full border border-slate-200 bg-slate-50 text-slate-400">
                    <PortalIcon name="lock" className="h-3 w-3" />
                  </span>
                  {item}
                </span>
                <span className="text-xs font-medium text-slate-400">Waiting</span>
              </li>
            ))}
          </ul>
        </PortalCard>

        <PortalCard
          title="Account status"
          description="Your access and account state will be shown here."
          className="portal-card-enter"
          tone="muted"
        >
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              <p className="text-sm font-semibold text-slate-800">Not connected</p>
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              Sign-in, session state, and account status will be connected in a later Phase 3 task.
              No customer information is displayed here yet.
            </p>
          </div>
        </PortalCard>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <PortalCard title="Documents" description="Reusable files for your applications.">
          <EmptyState
            icon="documents"
            title="No document data connected"
            description="Your secure Document Vault will be added in a later task. Counts and files are intentionally not simulated."
            compact
          />
        </PortalCard>
        <PortalCard title="Applications" description="Applications prepared on your behalf.">
          <EmptyState
            icon="applications"
            title="No application data connected"
            description="Application summaries will appear here after the application workflow is implemented."
            compact
          />
        </PortalCard>
      </div>

      <PortalCard
        title="Recent activity"
        description="Account and application events will be listed here."
        action={
          <Link
            href="/portal/activity"
            className="text-xs font-semibold text-blue-700 underline-offset-4 hover:underline"
          >
            View activity
          </Link>
        }
      >
        <EmptyState
          icon="activity"
          title="No activity to show"
          description="There are no live account events in this UI shell. Activity will appear after authentication and application workflows are connected."
        />
      </PortalCard>

      <section aria-labelledby="quick-navigation-heading">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 id="quick-navigation-heading" className="text-base font-semibold text-slate-900">
              Quick navigation
            </h2>
            <p className="mt-1 text-sm text-slate-500">Jump to a portal area.</p>
          </div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {quickLinks.map((link, index) => {
            const item = portalNavItems.find((candidate) => candidate.href === link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                className="portal-card-enter group rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-[0_18px_40px_-24px_rgba(37,99,235,0.45)]"
                style={{ animationDelay: `${index * 40}ms` }}
              >
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-700 transition group-hover:bg-blue-100">
                  <PortalIcon name={link.icon} className="h-5 w-5" />
                </span>
                <span className="mt-4 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{link.label}</span>
                  <PortalIcon
                    name="arrowRight"
                    className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-blue-600"
                  />
                </span>
                <span className="mt-1 block text-xs leading-5 text-slate-500">
                  {link.description}
                </span>
                {item?.comingSoon === true ? (
                  <span className="mt-3 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Coming soon
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      </section>
    </PortalPageContainer>
  );
}
