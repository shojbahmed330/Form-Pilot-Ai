import { STAFF_ROLES, type StaffRole } from "@formpilot/shared";

export type RouteLayout = "foundation" | "auth" | "portal" | "staff" | "document-request" | "none";
export type RouteAccess = "public" | "authenticated" | "staff";

export type AppRoute = {
  id: string;
  path: string;
  title: string;
  description: string;
  access: RouteAccess;
  layout: RouteLayout;
  staffRoles?: readonly StaffRole[];
};

export const APP_ROUTES: readonly AppRoute[] = [
  {
    id: "foundation",
    path: "/",
    title: "FormPilot AI",
    description:
      "Run customer applications from one chat: OTP customer connect, AI-guided preparation and human-approved submission.",
    access: "public",
    layout: "foundation",
  },
  {
    id: "health",
    path: "/health",
    title: "Health status",
    description: "FormPilot AI web shell health check.",
    access: "public",
    layout: "none",
  },
  {
    id: "staff-placeholder",
    path: "/app",
    title: "Staff workspace",
    description: "Reserved staff application workspace.",
    access: "staff",
    layout: "staff",
    staffRoles: STAFF_ROLES,
  },
  {
    id: "portal-login",
    path: "/portal/login",
    title: "Sign in",
    description: "Sign in to the FormPilot AI customer portal.",
    access: "public",
    layout: "auth",
  },
  {
    id: "portal-register",
    path: "/portal/register",
    title: "Create account",
    description: "Create a FormPilot AI customer account.",
    access: "public",
    layout: "auth",
  },
  {
    id: "portal-accept-invite",
    path: "/portal/accept-invite",
    title: "Accept staff invitation",
    description: "Create a staff account and join a FormPilot AI organization workspace.",
    access: "public",
    layout: "auth",
  },
  {
    id: "portal-forgot-password",
    path: "/portal/forgot-password",
    title: "Reset password",
    description: "Request a FormPilot AI password reset link.",
    access: "public",
    layout: "auth",
  },
  {
    id: "portal-reset-password",
    path: "/portal/reset-password",
    title: "Choose a new password",
    description: "Complete a FormPilot AI password reset.",
    access: "public",
    layout: "auth",
  },
  {
    id: "portal-overview",
    path: "/portal",
    title: "Overview",
    description: "Customer account overview.",
    access: "authenticated",
    layout: "portal",
  },
  {
    id: "portal-overview-alias",
    path: "/portal/overview",
    title: "Overview",
    description: "Customer account overview.",
    access: "authenticated",
    layout: "portal",
  },
  {
    id: "portal-profile",
    path: "/portal/profile",
    title: "My Profile",
    description: "Customer personal and contact profile.",
    access: "authenticated",
    layout: "portal",
  },
  {
    id: "portal-documents",
    path: "/portal/documents",
    title: "My Documents",
    description: "Customer document vault metadata.",
    access: "authenticated",
    layout: "portal",
  },
  {
    id: "portal-applications",
    path: "/portal/applications",
    title: "Applications",
    description: "Customer applications prepared on their behalf.",
    access: "authenticated",
    layout: "portal",
  },
  {
    id: "portal-activity",
    path: "/portal/activity",
    title: "Activity",
    description: "Customer account and application activity.",
    access: "authenticated",
    layout: "portal",
  },
  {
    id: "portal-settings",
    path: "/portal/settings",
    title: "Settings",
    description: "Customer account access and preferences.",
    access: "authenticated",
    layout: "portal",
  },
  {
    id: "portal-access",
    path: "/portal/access",
    title: "Access & consent",
    description: "Businesses and purposes authorized by the customer.",
    access: "authenticated",
    layout: "portal",
  },
  {
    id: "portal-support",
    path: "/portal/support",
    title: "Support",
    description: "Help with the customer account, documents, or applications.",
    access: "authenticated",
    layout: "portal",
  },
] as const;

export type RouteMatch = {
  route: AppRoute | null;
  normalizedPath: string;
  notFound: boolean;
  layout: RouteLayout;
};

export function normalizePathname(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, "");
  return normalized.length === 0 ? "/" : normalized;
}

export function matchRoute(pathname: string): RouteMatch {
  const normalizedPath = normalizePathname(pathname);
  const route = APP_ROUTES.find((candidate) => candidate.path === normalizedPath) ?? null;

  if (route !== null) {
    return { route, normalizedPath, notFound: false, layout: route.layout };
  }

  if (
    normalizedPath.startsWith("/portal/document-requests/") ||
    normalizedPath.startsWith("/portal/handoffs/")
  ) {
    return { route: null, normalizedPath, notFound: false, layout: "document-request" };
  }

  if (normalizedPath.startsWith("/portal/")) {
    return { route: null, normalizedPath, notFound: true, layout: "portal" };
  }

  if (normalizedPath === "/app" || normalizedPath.startsWith("/app/")) {
    return {
      route: APP_ROUTES.find((candidate) => candidate.id === "staff-placeholder") ?? null,
      normalizedPath,
      notFound: false,
      layout: "staff",
    };
  }

  return { route: null, normalizedPath, notFound: true, layout: "foundation" };
}

export function publicPortalPaths(): ReadonlySet<string> {
  return new Set(
    APP_ROUTES.filter((route) => route.layout === "auth" && route.access === "public").map(
      (route) => route.path,
    ),
  );
}
