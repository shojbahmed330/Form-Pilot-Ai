import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { AccessPage } from "./AccessPage";

const loadCustomerAccessGrants = vi.fn();
const revokeCustomerAccessGrant = vi.fn();

vi.mock("../api", () => ({
  loadCustomerAccessGrants: (...args: unknown[]) => loadCustomerAccessGrants(...args),
  revokeCustomerAccessGrant: (...args: unknown[]) => revokeCustomerAccessGrant(...args),
  PortalDataError: class PortalDataError extends Error {},
}));

const baseAuth: AuthContextValue = {
  configured: true,
  loading: false,
  status: "authenticated",
  error: null,
  session: null,
  user: null,
  role: "customer",
  signIn: async () => ({}),
  signUp: async () => ({}),
  signOut: async () => ({}),
  resetPassword: async () => ({}),
  updateEmail: async () => ({}),
  updatePassword: async () => ({}),
  refreshSession: async () => ({}),
  retryInitialization: async () => {},
};

function renderPage(overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <AccessPage />
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  loadCustomerAccessGrants.mockReset();
  revokeCustomerAccessGrant.mockReset();
});

describe("AccessPage", () => {
  it("loads and displays scoped access grants", async () => {
    loadCustomerAccessGrants.mockResolvedValue([
      {
        id: "grant-1",
        purposes: ["profile.read", "documents.read"],
        status: "active",
        grantedAt: "2026-12-14T10:00:00.000Z",
        expiresAt: null,
        revokedAt: null,
      },
    ]);

    renderPage();

    expect(await screen.findByText("Shop access grant")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("View profile")).toBeInTheDocument();
    expect(screen.getByText("View documents")).toBeInTheDocument();
    expect(screen.getByText(/each application needs its own authorization/i)).toBeInTheDocument();
  });

  it("shows an honest empty state", async () => {
    loadCustomerAccessGrants.mockResolvedValueOnce([]);
    renderPage();

    expect(await screen.findByText("No access grants yet")).toBeInTheDocument();
    expect(loadCustomerAccessGrants).toHaveBeenCalledTimes(1);
  });

  it("shows a safe error and retries", async () => {
    loadCustomerAccessGrants.mockRejectedValueOnce(new Error("network"));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load your access grants/i);

    loadCustomerAccessGrants.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => {
      expect(loadCustomerAccessGrants).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText("No access grants yet")).toBeInTheDocument();
  });

  it("confirms and revokes an active grant", async () => {
    loadCustomerAccessGrants
      .mockResolvedValueOnce([
        {
          id: "grant-1",
          purposes: ["documents.read"],
          status: "active",
          grantedAt: "2026-12-14T10:00:00.000Z",
          expiresAt: null,
          revokedAt: null,
        },
      ])
      .mockResolvedValueOnce([]);
    revokeCustomerAccessGrant.mockResolvedValue(undefined);

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Revoke access" }));
    expect(revokeCustomerAccessGrant).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));

    await waitFor(() => {
      expect(revokeCustomerAccessGrant).toHaveBeenCalledWith("grant-1");
    });
    expect(await screen.findByText(/access grant revoked/i)).toBeInTheDocument();
    expect(loadCustomerAccessGrants).toHaveBeenCalledTimes(2);
  });

  it("does not simulate grants when Supabase is unconfigured", () => {
    renderPage({ configured: false, status: "unauthenticated", role: null });

    expect(screen.getByText("Access grants are not connected")).toBeInTheDocument();
    expect(screen.queryByText("Shop access grant")).not.toBeInTheDocument();
    expect(loadCustomerAccessGrants).not.toHaveBeenCalled();
  });
});
