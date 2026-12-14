import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { ActivityPage } from "./ActivityPage";

const loadCustomerActivity = vi.fn();

vi.mock("../api", () => ({
  loadCustomerActivity: (...args: unknown[]) => loadCustomerActivity(...args),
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
      <ActivityPage />
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  loadCustomerActivity.mockReset();
});

describe("ActivityPage", () => {
  it("loads customer activity events", async () => {
    loadCustomerActivity.mockResolvedValue([
      {
        occurredAt: "2026-12-15T10:00:00.000Z",
        eventType: "application_status",
        sourceId: "app-1",
        title: "Application status: approved",
        description: "Customer approved",
      },
    ]);

    renderPage();

    expect(await screen.findByText("Application status: approved")).toBeInTheDocument();
    expect(screen.getByText("Customer approved")).toBeInTheDocument();
  });

  it("shows an honest empty state", async () => {
    loadCustomerActivity.mockResolvedValueOnce([]);
    renderPage();

    expect(await screen.findByText("No activity yet")).toBeInTheDocument();
  });

  it("shows error and retries", async () => {
    loadCustomerActivity.mockRejectedValueOnce(new Error("network"));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load your activity/i);

    loadCustomerActivity.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(loadCustomerActivity).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("No activity yet")).toBeInTheDocument();
  });

  it("does not simulate activity in preview mode", () => {
    renderPage({ configured: false, status: "unauthenticated", role: null });

    expect(screen.getByText("Activity is not connected")).toBeInTheDocument();
    expect(loadCustomerActivity).not.toHaveBeenCalled();
  });
});
