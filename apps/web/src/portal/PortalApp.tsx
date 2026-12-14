import { Suspense, lazy } from "react";
import { SessionLoading } from "../auth/SessionLoading";
import { EmptyState } from "./components/EmptyState";
import { Link } from "./components/Link";
import { LoadingSkeletonCard } from "./components/LoadingSkeleton";
import { PortalCard } from "./components/PortalCard";
import { PortalLayout } from "./components/PortalLayout";
import { PortalPageContainer } from "./components/PortalPageContainer";
import { findPortalNavItem, portalNavItems } from "./navigation";
import { ComingSoonPage } from "./pages/ComingSoonPage";

const OverviewPage = lazy(() =>
  import("./pages/OverviewPage").then((module) => ({ default: module.OverviewPage })),
);
const ProfilePage = lazy(() =>
  import("./pages/ProfilePage").then((module) => ({ default: module.ProfilePage })),
);
const DocumentsPage = lazy(() =>
  import("./pages/DocumentsPage").then((module) => ({ default: module.DocumentsPage })),
);
const LoginPage = lazy(() =>
  import("./pages/LoginPage").then((module) => ({ default: module.LoginPage })),
);
const RegisterPage = lazy(() =>
  import("./pages/RegisterPage").then((module) => ({ default: module.RegisterPage })),
);
const ForgotPasswordPage = lazy(() =>
  import("./pages/ForgotPasswordPage").then((module) => ({
    default: module.ForgotPasswordPage,
  })),
);
const ResetPasswordPage = lazy(() =>
  import("./pages/ResetPasswordPage").then((module) => ({
    default: module.ResetPasswordPage,
  })),
);

function PortalRouteFallback() {
  return (
    <div className="portal-page-enter space-y-5" aria-busy="true">
      <LoadingSkeletonCard label="Loading portal page" />
    </div>
  );
}

type PortalAppProps = {
  pathname: string;
};

export function PortalApp({ pathname }: PortalAppProps) {
  const normalized = pathname.replace(/\/+$/, "") || "/portal";

  if (normalized === "/portal/register") {
    return (
      <Suspense fallback={<SessionLoading title="Loading registration" />}>
        <RegisterPage />
      </Suspense>
    );
  }

  if (normalized === "/portal/login") {
    return (
      <Suspense fallback={<SessionLoading title="Loading sign in" />}>
        <LoginPage />
      </Suspense>
    );
  }

  if (normalized === "/portal/forgot-password") {
    return (
      <Suspense fallback={<SessionLoading title="Loading password recovery" />}>
        <ForgotPasswordPage />
      </Suspense>
    );
  }

  if (normalized === "/portal/reset-password") {
    return (
      <Suspense fallback={<SessionLoading title="Loading password reset" />}>
        <ResetPasswordPage />
      </Suspense>
    );
  }

  const item = findPortalNavItem(normalized);
  const isOverview = normalized === "/portal" || normalized === "/portal/overview";
  const isProfile = normalized === "/portal/profile";
  const isDocuments = normalized === "/portal/documents";
  const isKnownDestination =
    isOverview || portalNavItems.some((candidate) => candidate.href === normalized);

  return (
    <PortalLayout pathname={normalized}>
      <Suspense fallback={<PortalRouteFallback />}>
        {isOverview ? (
          <OverviewPage />
        ) : isProfile ? (
          <ProfilePage />
        ) : isDocuments ? (
          <DocumentsPage />
        ) : isKnownDestination ? (
          <ComingSoonPage title={item.label} description={item.description} icon={item.icon} />
        ) : (
          <PortalPageContainer
            eyebrow="Customer portal"
            title="Page not found"
            description="That portal destination is not part of this UI shell."
          >
            <PortalCard>
              <EmptyState
                icon="overview"
                title="Nothing here yet"
                description="Return to the overview to explore the available portal areas."
                action={
                  <Link
                    href="/portal"
                    className="inline-flex min-h-11 items-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-800"
                  >
                    Return to overview
                  </Link>
                }
              />
            </PortalCard>
          </PortalPageContainer>
        )}
      </Suspense>
    </PortalLayout>
  );
}
