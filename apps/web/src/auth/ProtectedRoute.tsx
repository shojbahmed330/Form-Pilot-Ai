import { useEffect, type ReactNode } from "react";
import { navigate } from "../lib/navigate";
import { useAuth } from "./context";
import { PreviewModeBanner } from "./PreviewModeBanner";
import { SessionError } from "./SessionError";
import { SessionLoading } from "./SessionLoading";

type ProtectedRouteProps = {
  children: ReactNode;
  returnTo: string;
};

export function ProtectedRoute({ children, returnTo }: ProtectedRouteProps) {
  const { configured, status, error, retryInitialization } = useAuth();

  useEffect(() => {
    if (!configured || status !== "unauthenticated") return;

    navigate(`/portal/login?returnTo=${encodeURIComponent(returnTo)}`);
  }, [configured, returnTo, status]);

  if (!configured) {
    if (import.meta.env.DEV) {
      return (
        <>
          <PreviewModeBanner />
          {children}
        </>
      );
    }

    return (
      <SessionError
        title="Authentication is not configured"
        description="The customer portal needs Supabase session settings before it can be used in this environment."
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

  return <>{children}</>;
}
