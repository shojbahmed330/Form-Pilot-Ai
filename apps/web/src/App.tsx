import { LandingPage } from "./landing/LandingPage";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { usePathname } from "./lib/navigate";
import { NotFoundPage } from "./routing/NotFoundPage";
import { matchRoute } from "./routing/routes";
import { useRouteFocus, useRouteMetadata } from "./routing/useRouteMetadata";
import { PortalApp } from "./portal/PortalApp";
import { StaffApp } from "./staff/StaffApp";

type AppProps = {
  pathname?: string;
};

function HealthPage() {
  return (
    <>
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to health content
      </a>
      <main
        id="app-main"
        tabIndex={-1}
        className="mx-auto max-w-3xl px-5 py-12 outline-none sm:px-8"
      >
        <h1 className="text-3xl font-semibold">ok</h1>
        <p className="mt-3 text-slate-600">FormPilot AI web app is running.</p>
      </main>
    </>
  );
}

export default function App({ pathname }: AppProps = {}) {
  const livePathname = usePathname();
  const currentPathname = pathname ?? livePathname;
  const match = matchRoute(currentPathname);

  useRouteMetadata(match);
  useRouteFocus(match.normalizedPath);

  if (match.notFound) {
    if (match.layout === "portal") {
      return (
        <ProtectedRoute returnTo={currentPathname}>
          <PortalApp pathname={currentPathname} />
        </ProtectedRoute>
      );
    }

    return <NotFoundPage />;
  }

  if (match.layout === "document-request") {
    return (
      <ProtectedRoute returnTo={currentPathname}>
        <PortalApp pathname={currentPathname} />
      </ProtectedRoute>
    );
  }

  const route = match.route;

  if (route === null) {
    return <NotFoundPage />;
  }

  if (route.layout === "staff") {
    return (
      <ProtectedRoute returnTo={currentPathname} access="staff" allowedRoles={route.staffRoles}>
        <StaffApp pathname={currentPathname} />
      </ProtectedRoute>
    );
  }

  if (route.layout === "portal" || route.layout === "auth") {
    if (route.access === "public") {
      return <PortalApp pathname={currentPathname} />;
    }

    return (
      <ProtectedRoute returnTo={currentPathname} access={route.access}>
        <PortalApp pathname={currentPathname} />
      </ProtectedRoute>
    );
  }

  if (route.id === "health") {
    return <HealthPage />;
  }

  return <LandingPage />;
}
