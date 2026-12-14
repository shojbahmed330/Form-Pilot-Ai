import { useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import { loadCustomerDocumentCount } from "../api";
import { ActivityFeed, type ActivityFeedItem } from "../components/ActivityFeed";
import { EmptyState } from "../components/EmptyState";
import { Link } from "../components/Link";
import { LoadingSkeletonCard } from "../components/LoadingSkeleton";
import { PortalCard } from "../components/PortalCard";
import { PortalIcon } from "../components/PortalIcon";
import { PortalPageContainer } from "../components/PortalPageContainer";
import { PortalSectionHeader } from "../components/PortalSectionHeader";
import { QuickActionCard } from "../components/QuickActionCard";
import { StatCard } from "../components/StatCard";
import { portalNavItems } from "../navigation";

const stats = [
  {
    label: "Total applications",
    value: "6",
    hint: "Across all application workspaces",
    icon: "applications",
    accent: "blue",
  },
  {
    label: "Active applications",
    value: "2",
    hint: "Currently in progress",
    icon: "clock",
    accent: "amber",
  },
  {
    label: "Completed applications",
    value: "4",
    hint: "Finished application workspaces",
    icon: "checkCircle",
    accent: "emerald",
  },
  {
    label: "Total documents",
    value: "5",
    hint: "Files stored in the document vault",
    icon: "documents",
    accent: "cyan",
  },
] as const;

const quickActions = [
  {
    href: "/portal/applications",
    title: "View applications",
    description: "See application workspaces and their progress.",
    icon: "applications",
  },
  {
    href: "/portal/documents",
    title: "View documents",
    description: "Open your secure document vault.",
    icon: "documents",
  },
  {
    href: "/portal/profile",
    title: "Complete profile",
    description: "Add the personal details applications need.",
    icon: "profile",
  },
  {
    href: "/portal/activity",
    title: "View activity",
    description: "Review account and application events.",
    icon: "activity",
  },
] as const;

const activityItems: readonly ActivityFeedItem[] = [
  {
    id: "application-workspace",
    icon: "applications",
    title: "Application workspace created",
    description: "A sample event showing where a new application workspace will appear.",
    badge: "Sample",
  },
  {
    id: "profile-checklist",
    icon: "profile",
    title: "Profile details awaiting completion",
    description: "A sample reminder showing where profile tasks will appear.",
    badge: "Sample",
  },
  {
    id: "document-vault",
    icon: "documents",
    title: "Document activity preview",
    description: "A sample event showing where document activity will appear.",
    badge: "Sample",
  },
];

const gettingStartedSteps = [
  {
    href: "/portal/profile",
    title: "Review your profile",
    description: "Check the personal details applications will use.",
  },
  {
    href: "/portal/documents",
    title: "Explore documents",
    description: "See where reusable identity files will live.",
  },
  {
    href: "/portal/applications",
    title: "Check applications",
    description: "Preview the application workspace.",
  },
] as const;

const actionLinkClass =
  "inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100";

function DemoBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-500" />
      Demo data
    </span>
  );
}

export function OverviewSkeleton() {
  return (
    <div className="portal-page-enter space-y-5 sm:space-y-6">
      <LoadingSkeletonCard label="Loading dashboard welcome" />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <LoadingSkeletonCard key={index} label="Loading dashboard statistics" />
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <LoadingSkeletonCard key={index} label="Loading quick actions" />
        ))}
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <LoadingSkeletonCard label="Loading applications overview" />
        <LoadingSkeletonCard label="Loading documents overview" />
      </div>
    </div>
  );
}

export function OverviewPage() {
  const auth = useOptionalAuth();
  const configured = auth?.configured ?? false;
  const authenticated = auth?.status === "authenticated";
  const [documentCount, setDocumentCount] = useState<number | null>(null);
  const [documentCountLoading, setDocumentCountLoading] = useState(configured && authenticated);
  const [documentCountError, setDocumentCountError] = useState(false);

  useEffect(() => {
    if (!configured || !authenticated) return;

    let active = true;
    setDocumentCountLoading(true);
    setDocumentCountError(false);

    loadCustomerDocumentCount()
      .then((count) => {
        if (active) setDocumentCount(count);
      })
      .catch(() => {
        if (active) setDocumentCountError(true);
      })
      .finally(() => {
        if (active) setDocumentCountLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authenticated, configured]);

  const workspaceStatus = [
    { label: "Profile", value: "Available", tone: "amber" },
    {
      label: "Documents",
      value: configured
        ? documentCountLoading
          ? "Loading"
          : documentCountError
            ? "Unavailable"
            : "Connected"
        : "Not connected",
      tone: configured ? "emerald" : "slate",
    },
    { label: "Applications", value: "Not connected", tone: "slate" },
  ] as const;

  return (
    <PortalPageContainer
      eyebrow="Customer workspace"
      title="Overview"
      description="A clear starting point for your profile, documents, and applications."
    >
      <section className="portal-card-enter relative overflow-hidden rounded-2xl bg-navy-900 text-white shadow-[0_24px_60px_-32px_rgba(15,23,42,0.75)]">
        <div
          aria-hidden="true"
          className="absolute -right-16 -top-24 h-64 w-64 rounded-full bg-blue-500/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-28 left-1/4 h-56 w-56 rounded-full bg-cyan-400/10 blur-3xl"
        />
        <div className="relative grid gap-6 p-6 sm:p-8 lg:grid-cols-[1.2fr_0.8fr] lg:items-center">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-cyan-100">
              <PortalIcon name="sparkles" className="h-3.5 w-3.5" />
              Your workspace
            </span>
            <h2 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl">
              Welcome back!
            </h2>
            <p className="mt-3 max-w-xl text-sm leading-6 text-slate-300 sm:text-base sm:leading-7">
              This is your personal workspace for keeping profile details, documents, and
              applications in one place.
            </p>
            <p className="mt-2 text-xs leading-5 text-slate-300">
              {configured
                ? "Profile and document data are shown from your authenticated account."
                : "Account data will appear here once authentication is connected."}
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Link
                href="/portal/profile"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-navy-900 transition hover:bg-cyan-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-cyan-200/60"
              >
                Complete your profile
                <PortalIcon name="arrowRight" className="h-4 w-4" />
              </Link>
              <Link
                href="/portal/documents"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/20"
              >
                View documents
              </Link>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300">
                Workspace status
              </p>
              <PortalIcon name="lock" className="h-4 w-4 text-slate-300" />
            </div>
            <dl className="mt-4 space-y-3">
              {workspaceStatus.map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-3">
                  <dt className="text-sm text-slate-300">{row.label}</dt>
                  <dd className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        row.tone === "amber"
                          ? "bg-amber-400"
                          : row.tone === "emerald"
                            ? "bg-emerald-400"
                            : "bg-slate-400"
                      }`}
                    />
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-[11px] leading-5 text-slate-300">
              {configured
                ? "Customer profile and document reads are connected. Application data is not connected."
                : "Preview only. No account data is connected."}
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="workspace-stats-heading">
        <PortalSectionHeader
          id="workspace-stats-heading"
          title="Workspace at a glance"
          description={
            configured
              ? "Application cards are sample data; the document total comes from your customer account."
              : "A preview of the summary cards your connected account will use."
          }
          action={
            configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                Documents live
              </span>
            ) : (
              <DemoBadge />
            )
          }
        />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {stats.map((stat, index) => {
            const isDocumentStat = stat.label === "Total documents";
            const value =
              isDocumentStat && configured
                ? documentCountError
                  ? "—"
                  : documentCountLoading || documentCount === null
                    ? "—"
                    : String(documentCount)
                : stat.value;
            const badge =
              isDocumentStat && configured
                ? documentCountError
                  ? "Unavailable"
                  : documentCountLoading || documentCount === null
                    ? "Loading"
                    : "Live"
                : "Sample";
            const hint =
              isDocumentStat && configured
                ? "Document records associated with your account."
                : stat.hint;

            return (
              <div
                key={stat.label}
                className="portal-card-enter h-full"
                style={{ animationDelay: `${index * 40}ms` }}
              >
                <StatCard
                  label={stat.label}
                  value={value}
                  hint={hint}
                  icon={stat.icon}
                  accent={stat.accent}
                  badge={badge}
                />
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-600">
          {configured
            ? "Application cards remain sample data. The document total is loaded from your customer account."
            : "Illustrative values only. Live counts appear after your account is connected."}
        </p>
      </section>

      <section aria-labelledby="quick-actions-heading">
        <PortalSectionHeader
          id="quick-actions-heading"
          title="Quick actions"
          description="Jump straight to the areas you will use most."
        />
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {quickActions.map((action, index) => {
            const navItem = portalNavItems.find((candidate) => candidate.href === action.href);

            return (
              <div
                key={action.href}
                className="portal-card-enter h-full"
                style={{ animationDelay: `${index * 40}ms` }}
              >
                <QuickActionCard
                  href={action.href}
                  title={action.title}
                  description={action.description}
                  icon={action.icon}
                  comingSoon={navItem?.comingSoon === true}
                />
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-2">
        <PortalCard
          title="Applications"
          description="Applications prepared on your behalf will appear here."
          className="portal-card-enter"
        >
          <EmptyState
            icon="applications"
            title="No applications connected yet"
            description="Your application workspace is ready for the next Phase 3 task. No application records are simulated in this section."
            compact
            action={
              <Link href="/portal/applications" className={actionLinkClass}>
                View applications
                <PortalIcon name="arrowRight" className="h-3.5 w-3.5" />
              </Link>
            }
          />
        </PortalCard>

        <PortalCard
          title="Documents"
          description="Reusable files for your applications will appear here."
          className="portal-card-enter"
        >
          {configured ? (
            documentCountError ? (
              <EmptyState
                icon="documents"
                title="Document data unavailable"
                description="Your document count could not be loaded. Refresh the page or try again later."
                compact
                action={
                  <Link href="/portal/documents" className={actionLinkClass}>
                    Open documents
                    <PortalIcon name="arrowRight" className="h-3.5 w-3.5" />
                  </Link>
                }
              />
            ) : documentCountLoading || documentCount === null ? (
              <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center text-sm text-slate-500">
                Loading your document count…
              </p>
            ) : documentCount > 0 ? (
              <div className="rounded-xl border border-slate-200/70 bg-slate-50/60 p-4">
                <p className="text-sm font-semibold text-slate-900">
                  {documentCount} document record{documentCount === 1 ? "" : "s"} connected
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  Names, categories, file types, and review statuses are not stored in the current
                  document index. The private Storage path is not displayed.
                </p>
                <Link href="/portal/documents" className={`${actionLinkClass} mt-3`}>
                  View documents
                  <PortalIcon name="arrowRight" className="h-3.5 w-3.5" />
                </Link>
              </div>
            ) : (
              <EmptyState
                icon="documents"
                title="No documents in your vault yet"
                description="Uploads are not connected yet. Documents added to your authenticated account will appear here."
                compact
                action={
                  <Link href="/portal/documents" className={actionLinkClass}>
                    View documents
                    <PortalIcon name="arrowRight" className="h-3.5 w-3.5" />
                  </Link>
                }
              />
            )
          ) : (
            <EmptyState
              icon="documents"
              title="Document vault preview"
              description="No account data is connected in this preview. Document records appear after authentication is configured."
              compact
              action={
                <Link href="/portal/documents" className={actionLinkClass}>
                  View documents
                  <PortalIcon name="arrowRight" className="h-3.5 w-3.5" />
                </Link>
              }
            />
          )}
        </PortalCard>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.25fr_0.75fr]">
        <PortalCard
          title="Recent activity"
          description="A preview of how account and application updates will appear."
          className="portal-card-enter"
          action={
            <Link
              href="/portal/activity"
              className="text-xs font-semibold text-blue-700 underline-offset-4 transition hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
            >
              View activity
            </Link>
          }
        >
          <div className="flex items-start gap-2.5 rounded-xl border border-blue-100 bg-blue-50/60 px-3.5 py-3 text-xs leading-5 text-blue-900">
            <PortalIcon name="sparkles" className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
            <p>
              <span className="font-semibold">Demo preview.</span> These sample events show the
              activity layout; no real account events are recorded yet.
            </p>
          </div>
          <div className="mt-4">
            <ActivityFeed items={activityItems} />
          </div>
        </PortalCard>

        <PortalCard
          title="Getting started"
          description="Three short steps to prepare your workspace."
          className="portal-card-enter"
          tone="muted"
        >
          <ol className="space-y-1">
            {gettingStartedSteps.map((step, index) => (
              <li key={step.href}>
                <Link
                  href={step.href}
                  className="group flex items-start gap-3 rounded-xl px-2 py-2.5 transition hover:bg-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-slate-200 bg-white text-xs font-semibold text-slate-600 transition group-hover:border-blue-200 group-hover:text-blue-700">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-800">
                      {step.title}
                      <PortalIcon
                        name="arrowRight"
                        className="h-3.5 w-3.5 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-blue-600"
                      />
                    </span>
                    <span className="mt-0.5 block text-xs leading-5 text-slate-500">
                      {step.description}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </PortalCard>
      </div>
    </PortalPageContainer>
  );
}
