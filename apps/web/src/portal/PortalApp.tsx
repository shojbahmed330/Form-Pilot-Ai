import { EmptyState } from "./components/EmptyState";
import { Link } from "./components/Link";
import { PortalCard } from "./components/PortalCard";
import { PortalLayout } from "./components/PortalLayout";
import { PortalPageContainer } from "./components/PortalPageContainer";
import { findPortalNavItem, portalNavItems } from "./navigation";
import { ComingSoonPage } from "./pages/ComingSoonPage";
import { DocumentsPage } from "./pages/DocumentsPage";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ProfilePage } from "./pages/ProfilePage";
import { RegisterPage } from "./pages/RegisterPage";

type PortalAppProps = {
  pathname: string;
};

const authPaths = new Set(["/portal/forgot-password"]);

export function PortalApp({ pathname }: PortalAppProps) {
  const normalized = pathname.replace(/\/+$/, "") || "/portal";

  if (normalized === "/portal/register") {
    return <RegisterPage />;
  }

  if (normalized === "/portal/login") {
    return <LoginPage />;
  }

  const item = findPortalNavItem(normalized);
  const isOverview = normalized === "/portal" || normalized === "/portal/overview";
  const isProfile = normalized === "/portal/profile";
  const isDocuments = normalized === "/portal/documents";
  const isKnownDestination =
    isOverview || portalNavItems.some((candidate) => candidate.href === normalized);

  return (
    <PortalLayout pathname={normalized}>
      {authPaths.has(normalized) ? (
        <ComingSoonPage
          title="Account access"
          description="Authentication will be connected in a later Phase 3 task. This shell does not implement login, registration, or password recovery."
          icon="lock"
        />
      ) : isOverview ? (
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
                  className="inline-flex min-h-10 items-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-800"
                >
                  Return to overview
                </Link>
              }
            />
          </PortalCard>
        </PortalPageContainer>
      )}
    </PortalLayout>
  );
}
