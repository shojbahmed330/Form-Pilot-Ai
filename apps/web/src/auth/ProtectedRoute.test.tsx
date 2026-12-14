import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "./context";
import { ProtectedRoute } from "./ProtectedRoute";

const baseAuth: AuthContextValue = {
  configured: true,
  loading: false,
  status: "authenticated",
  error: null,
  session: null,
  user: null,
  signIn: async () => ({}),
  signUp: async () => ({}),
  signOut: async () => ({}),
  resetPassword: async () => ({}),
  updateEmail: async () => ({}),
  updatePassword: async () => ({}),
  refreshSession: async () => ({}),
  retryInitialization: async () => {},
};

function renderGuard(overrides: Partial<AuthContextValue>, returnTo = "/portal/profile") {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <ProtectedRoute returnTo={returnTo}>
        <div>Protected portal content</div>
      </ProtectedRoute>
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  window.history.replaceState({}, "", "/portal/profile");
});

describe("ProtectedRoute", () => {
  it("shows a loading state while the session initializes", () => {
    renderGuard({ status: "initializing", loading: true });

    expect(screen.getByRole("status")).toHaveTextContent("Checking your session");
    expect(screen.queryByText("Protected portal content")).not.toBeInTheDocument();
  });

  it("renders protected content for an authenticated session", () => {
    renderGuard({ status: "authenticated" });

    expect(screen.getByText("Protected portal content")).toBeInTheDocument();
  });

  it("redirects unauthenticated customers and preserves the destination", async () => {
    renderGuard({ status: "unauthenticated" });

    expect(screen.queryByText("Protected portal content")).not.toBeInTheDocument();
    expect(screen.getByText(/Redirecting to sign in/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(`${window.location.pathname}${window.location.search}`).toBe(
        "/portal/login?returnTo=%2Fportal%2Fprofile",
      );
    });
  });

  it("shows a recoverable error state and invokes retry", () => {
    const retryInitialization = vi.fn(async () => {});
    renderGuard({
      status: "error",
      error: "We could not verify your session.",
      retryInitialization,
    });

    expect(
      screen.getByRole("heading", { name: /couldn't verify your session/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Protected portal content")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(retryInitialization).toHaveBeenCalledTimes(1);
  });

  it("allows the development preview only when authentication is unconfigured", () => {
    renderGuard({ configured: false, status: "unauthenticated" });

    expect(screen.getByText(/Preview mode/i)).toBeInTheDocument();
    expect(screen.getByText("Protected portal content")).toBeInTheDocument();
  });

  it("removes protected content when a session expires", async () => {
    const { rerender } = renderGuard({ status: "authenticated" });
    expect(screen.getByText("Protected portal content")).toBeInTheDocument();

    rerender(
      <AuthContext.Provider value={{ ...baseAuth, status: "unauthenticated" }}>
        <ProtectedRoute returnTo="/portal/profile">
          <div>Protected portal content</div>
        </ProtectedRoute>
      </AuthContext.Provider>,
    );

    expect(screen.queryByText("Protected portal content")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.pathname).toBe("/portal/login");
    });
  });

  it("denies staff routes when role information is missing or customer", () => {
    const { rerender } = render(
      <AuthContext.Provider value={{ ...baseAuth, status: "authenticated", role: null }}>
        <ProtectedRoute returnTo="/app" access="staff" allowedRoles={["owner", "admin"]}>
          <div>Staff content</div>
        </ProtectedRoute>
      </AuthContext.Provider>,
    );

    expect(screen.getByRole("heading", { name: "Staff access required" })).toBeInTheDocument();
    expect(screen.queryByText("Staff content")).not.toBeInTheDocument();

    rerender(
      <AuthContext.Provider value={{ ...baseAuth, status: "authenticated", role: "customer" }}>
        <ProtectedRoute returnTo="/app" access="staff" allowedRoles={["owner", "admin"]}>
          <div>Staff content</div>
        </ProtectedRoute>
      </AuthContext.Provider>,
    );

    expect(screen.getByRole("heading", { name: "Staff access required" })).toBeInTheDocument();
  });

  it("renders staff content only for an allowed staff role", () => {
    render(
      <AuthContext.Provider value={{ ...baseAuth, status: "authenticated", role: "owner" }}>
        <ProtectedRoute
          returnTo="/app"
          access="staff"
          allowedRoles={["owner", "admin", "operator", "reviewer"]}
        >
          <div>Staff content</div>
        </ProtectedRoute>
      </AuthContext.Provider>,
    );

    expect(screen.getByText("Staff content")).toBeInTheDocument();
  });

  it("prevents staff accounts from silently entering the customer portal", () => {
    renderGuard({ status: "authenticated", role: "operator" });

    expect(
      screen.getByRole("heading", { name: "Customer portal access denied" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Protected portal content")).not.toBeInTheDocument();
  });

  it("does not redirect again when the login destination is already the current URL", () => {
    window.history.replaceState({}, "", "/portal/login?returnTo=%2Fportal%2Fprofile");

    renderGuard({ status: "unauthenticated" });

    expect(`${window.location.pathname}${window.location.search}`).toBe(
      "/portal/login?returnTo=%2Fportal%2Fprofile",
    );
  });

  it("does not bypass the staff guard in development preview mode", () => {
    render(
      <AuthContext.Provider value={{ ...baseAuth, configured: false, status: "unauthenticated" }}>
        <ProtectedRoute returnTo="/app" access="staff" allowedRoles={["owner"]}>
          <div>Staff content</div>
        </ProtectedRoute>
      </AuthContext.Provider>,
    );

    expect(
      screen.getByRole("heading", { name: "Staff authentication is not configured" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Staff content")).not.toBeInTheDocument();
  });
});
