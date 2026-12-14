import { useEffect, type ReactNode } from "react";
import type { StaffRole } from "@formpilot/shared";
import { navigate } from "../lib/navigate";
import { useAuth } from "./context";
import { ForbiddenPage } from "./ForbiddenPage";
import { PreviewModeBanner } from "./PreviewModeBanner";
import { isStaffRole, isStaffRoleAllowed } from "./role";
import { SessionError } from "./SessionError";
import { SessionLoading } from "./SessionLoading";

type ProtectedRouteProps = {
  children: ReactNode;
  returnTo: string;
  access?: "authenticated" | "staff";
  allowedRoles?: readonly StaffRole[] | undefined;
};

export function ProtectedRoute({
  children,
  returnTo,
  access = "authenticated",
  allowedRoles,
}: ProtectedRouteProps) {
  const { configured, status, error, role, retryInitialization } = useAuth();

  useEffect(() => {
    if (!configured || status !== "unauthenticated") return;

    const target = `/portal/login?returnTo=${encodeURIComponent(returnTo)}`;

    if (`${window.location.pathname}${window.location.search}` === target) return;

    navigate(target);
  }, [configured, returnTo, status]);

  if (!configured) {
    if (import.meta.env.DEV && access !== "staff") {
      return (
        <>
          <PreviewModeBanner />
          {children}
        </>
      );
    }

    return (
      <SessionError
        title={
          access === "staff"
            ? "Staff authentication is not configured"
            : "Authentication is not configured"
        }
        description={
          access === "staff"
            ? "Staff workspace access requires a configured and authorized staff session."
            : "The customer portal needs Supabase session settings before it can be used in this environment."
        }
      />
    );
  }

  if (status === "initializing") {
    return <SessionLoading />;
  }

  if (status === "error") {
    return (
      <SessionError
        title="We couldn't verify your session"
        description={
          error ??
          "Check your connection and try again. No portal data is shown until access is confirmed."
        }
        onRetry={() => {
          void retryInitialization();
        }}
      />
    );
  }

  if (status === "unauthenticated") {
    return (
      <SessionLoading
        title="Redirecting to sign in"
        description="Your session is not active. Taking you to the customer sign-in page."
      />
    );
  }

  if (access === "staff") {
    if (!isStaffRole(role)) {
      return (
        <ForbiddenPage
          title="Staff access required"
          description="This area is reserved for an authenticated staff account with an approved role. Customer accounts cannot open it."
          primaryHref="/portal"
          primaryLabel="Return to customer portal"
        />
      );
    }

    if (!isStaffRoleAllowed(role, allowedRoles)) {
      return (
        <ForbiddenPage
          title="Role not permitted"
          description="Your staff role is not permitted to open this workspace."
          primaryHref="/"
          primaryLabel="Return to home"
        />
      );
    }

    return <>{children}</>;
  }

  if (isStaffRole(role)) {
    return (
      <ForbiddenPage
        title="Customer portal access denied"
        description="This area is for customer accounts. Staff accounts use the staff workspace instead."
        primaryHref="/app"
        primaryLabel="Open staff workspace"
      />
    );
  }

  if (allowedRoles !== undefined && !isStaffRoleAllowed(role, allowedRoles)) {
    return (
      <ForbiddenPage
        title="Role not permitted"
        description="Your account role is not permitted to open this area."
        primaryHref="/"
        primaryLabel="Return to home"
      />
    );
  }

  return <>{children}</>;
}
