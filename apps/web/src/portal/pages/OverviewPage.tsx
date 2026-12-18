import { useCallback, useEffect, useState } from "react";
import { useOptionalAuth } from "../../auth/context";
import { loadCustomerActivity, loadCustomerApplications, loadCustomerDocumentCount } from "../api";
import { ActivityFeed, type ActivityFeedItem } from "../components/ActivityFeed";
import { Alert } from "../components/Alert";
import { Button } from "../components/Button";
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
import type { CustomerActivityRecord, CustomerApplicationRecord } from "../types";
import { formatPortalDate } from "../validation";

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

const COMPLETED_APPLICATION_STATUSES = new Set(["submitted"]);
const TERMINAL_APPLICATION_STATUSES = new Set(["submitted", "rejected", "cancelled"]);

function isActiveApplication(status: string): boolean {
  return !TERMINAL_APPLICATION_STATUSES.has(status);
}

function activityIcon(record: CustomerActivityRecord): ActivityFeedItem["icon"] {
  const key = `${record.eventType} ${record.title}`.toLowerCase();

  if (key.includes("application") || key.includes("status") || key.includes("review")) {
    return "applications";
  }
  if (key.includes("document") || key.includes("vault") || key.includes("scan")) {
    return "documents";
  }
  if (key.includes("profile")) return "profile";
  if (key.includes("access") || key.includes("consent") || key.includes("grant")) return "lock";
  if (key.includes("notification")) return "bell";
  return "activity";
}

function toActivityItem(record: CustomerActivityRecord, index: number): ActivityFeedItem {
  return {
    id: `${record.eventType}-${record.sourceId ?? "event"}-${record.occurredAt}-${index}`,
    icon: activityIcon(record),
    title: record.title,
    description: record.description || `Updated ${formatPortalDate(record.occurredAt)}`,
    badge: formatPortalDate(record.occurredAt),
  };
}

type Loadable<T> = {
  data: T | null;
  loading: boolean;
  error: boolean;
};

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
  const canLoad = configured && authenticated;

  const [documentCount, setDocumentCount] = useState<Loadable<number>>({
    data: null,
    loading: canLoad,
    error: false,
  });
  const [applications, setApplications] = useState<Loadable<CustomerApplicationRecord[]>>({
    data: null,
    loading: canLoad,
    error: false,
  });
  const [activity, setActivity] = useState<Loadable<CustomerActivityRecord[]>>({
    data: null,
    loading: canLoad,
    error: false,
  });

  const loadOverview = useCallback(async () => {
    if (!canLoad) {
      setDocumentCount({ data: null, loading: false, error: false });
      setApplications({ data: null, loading: false, error: false });
      setActivity({ data: null, loading: false, error: false });
      return;
    }

    setDocumentCount((current) => ({ ...current, loading: true, error: false }));
    setApplications((current) => ({ ...current, loading: true, error: false }));
    setActivity((current) => ({ ...current, loading: true, error: false }));

    const [documentsResult, applicationsResult, activityResult] = await Promise.allSettled([
      loadCustomerDocumentCount(),
      loadCustomerApplications(),
      loadCustomerActivity(),
    ]);

    setDocumentCount(
      documentsResult.status === "fulfilled"
        ? { data: documentsResult.value, loading: false, error: false }
        : { data: null, loading: false, error: true },
    );
    setApplications(
      applicationsResult.status === "fulfilled"
        ? { data: applicationsResult.value, loading: false, error: false }
        : { data: null, loading: false, error: true },
    );
    setActivity(
      activityResult.status === "fulfilled"
        ? { data: activityResult.value, loading: false, error: false }
        : { data: null, loading: false, error: true },
    );
  }, [canLoad]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const applicationList = applications.data ?? [];
  const totalApplications = applicationList.length;
  const activeApplications = applicationList.filter((item) =>
    isActiveApplication(item.status),
  ).length;
  const completedApplications = applicationList.filter((item) =>
    COMPLETED_APPLICATION_STATUSES.has(item.status),
  ).length;

  const statCards = [
    {
      key: "applications-total",
      label: "Total applications",
      value: totalApplications,
      hint: "Application workspaces connected to your account.",
      icon: "applications",
      accent: "blue",
      loadable: applications,
      suffix: "",
    },
    {
      key: "applications-active",
      label: "Active applications",
      value: activeApplications,
      hint: "Applications still in preparation or review.",
      icon: "clock",
      accent: "amber",
      loadable: applications,
      suffix: "",
    },
    {
      key: "applications-completed",
      label: "Completed applications",
      value: completedApplications,
      hint: "Applications recorded as submitted.",
      icon: "checkCircle",
      accent: "emerald",
      loadable: applications,
      suffix: "",
    },
    {
      key: "documents-total",
      label: "Total documents",
      value: documentCount.data ?? 0,
      hint: "Document records in your private vault.",
      icon: "documents",
      accent: "cyan",
      loadable: documentCount,
      suffix: "",
    },
  ] as const;

  const unavailableMessage = (loadable: Loadable<unknown>, label: string): string =>
    loadable.error
      ? `${label} could not be loaded. Refresh or try again later.`
      : `Loading ${label.toLowerCase()}…`;

  const workspaceStatus = [
    { label: "Profile", value: "Available", tone: "amber" },
    {
      label: "Documents",
      value: configured
        ? documentCount.loading
          ? "Loading"
          : documentCount.error
            ? "Unavailable"
            : "Connected"
        : "Not connected",
      tone: configured ? "emerald" : "slate",
    },
    {
      label: "Applications",
      value: configured
        ? applications.loading
          ? "Loading"
          : applications.error
            ? "Unavailable"
            : "Connected"
        : "Not connected",
      tone: configured ? "emerald" : "slate",
    },
  ] as const;

  const activityItems = (activity.data ?? []).slice(0, 5).map(toActivityItem);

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
                ? "Profile, documents, applications, and activity are shown from your authenticated account."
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
                ? "Customer profile, vault documents, applications, and activity reads are connected."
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
              ? "Application and document totals come from your authenticated customer account."
              : "Connect authentication to see your real account summary counts."
          }
          action={
            configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                Live data
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                Preview
              </span>
            )
          }
        />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {statCards.map((stat, index) => {
            const loadable = stat.loadable as Loadable<unknown>;
            const loading = configured && loadable.loading;
            const error = configured && loadable.error;
            const value = !configured || error || loading ? "—" : String(stat.value);
            const badge = !configured
              ? "Preview"
              : error
                ? "Unavailable"
                : loading
                  ? "Loading"
                  : "Live";
            const hint = error ? unavailableMessage(loadable, stat.label) : stat.hint;

            return (
              <div
                key={stat.key}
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
        {configured && (applications.error || documentCount.error) ? (
          <div className="mt-3">
            <Alert variant="error" title="Some workspace data is unavailable">
              {applications.error ? "Applications could not be loaded. " : ""}
              {documentCount.error ? "Document totals could not be loaded. " : ""}
              Check your connection and try again.
            </Alert>
          </div>
        ) : null}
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
          {!configured ? (
            <EmptyState
              icon="applications"
              title="Applications preview"
              description="Connect authentication to load your real application workspaces."
              compact
              action={
                <Link href="/portal/applications" className={actionLinkClass}>
                  View applications
                  <PortalIcon name="arrowRight" className="h-3.5 w-3.5" />
                </Link>
              }
            />
          ) : applications.error ? (
            <EmptyState
              icon="applications"
              title="Application data unavailable"
              description="Your application summary could not be loaded. Try again shortly."
              compact
              action={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    void loadOverview();
                  }}
                >
                  Refresh
                </Button>
              }
            />
          ) : applications.loading || applications.data === null ? (
            <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center text-sm text-slate-500">
              Loading your applications…
            </p>
          ) : totalApplications > 0 ? (
            <div className="space-y-3">
              <p className="text-sm font-semibold text-slate-900">
                {totalApplications} application{totalApplications === 1 ? "" : "s"} connected
              </p>
              <ul className="space-y-2">
                {applicationList.slice(0, 3).map((application) => (
                  <li
                    key={application.id}
                    className="rounded-xl border border-slate-200/70 bg-slate-50/60 p-3"
                  >
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {application.title}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {application.destinationName} · {application.status.replace(/_/g, " ")}
                    </p>
                  </li>
                ))}
              </ul>
              <Link href="/portal/applications" className={actionLinkClass}>
                View applications
                <PortalIcon name="arrowRight" className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            <EmptyState
              icon="applications"
              title="No applications yet"
              description="Applications created by your service provider will appear here."
              compact
              action={
                <Link href="/portal/applications" className={actionLinkClass}>
                  View applications
                  <PortalIcon name="arrowRight" className="h-3.5 w-3.5" />
                </Link>
              }
            />
          )}
        </PortalCard>

        <PortalCard
          title="Documents"
          description="Reusable files for your applications will appear here."
          className="portal-card-enter"
        >
          {configured ? (
            documentCount.error ? (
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
            ) : documentCount.loading || documentCount.data === null ? (
              <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center text-sm text-slate-500">
                Loading your document count…
              </p>
            ) : documentCount.data > 0 ? (
              <div className="rounded-xl border border-slate-200/70 bg-slate-50/60 p-4">
                <p className="text-sm font-semibold text-slate-900">
                  {documentCount.data} document record{documentCount.data === 1 ? "" : "s"}{" "}
                  connected
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  Open the document vault to see categories, scan status, and upload new versions.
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
                description="Upload identity or supporting documents from your private vault."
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
          description="Recent account and application updates from your activity history."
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
          {!configured ? (
            <EmptyState
              icon="activity"
              title="Activity preview"
              description="Connect authentication to load your real activity history. No sample events are shown."
              compact
            />
          ) : activity.error ? (
            <Alert variant="error" title="Activity unavailable">
              {activity.data === null
                ? "We couldn't load your activity history. Please try again."
                : "Some activity data could not be refreshed."}
            </Alert>
          ) : activity.loading || activity.data === null ? (
            <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center text-sm text-slate-500">
              Loading your activity…
            </p>
          ) : activityItems.length > 0 ? (
            <div className="mt-1">
              <ActivityFeed items={activityItems} />
            </div>
          ) : (
            <EmptyState
              icon="activity"
              title="No activity yet"
              description="Application status updates, access changes, and profile versions will appear here."
              compact
            />
          )}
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
