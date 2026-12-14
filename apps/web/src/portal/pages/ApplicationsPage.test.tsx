import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { ApplicationsPage } from "./ApplicationsPage";

const loadCustomerApplications = vi.fn();
const loadApplicationStatusHistory = vi.fn();
const respondToApplicationApproval = vi.fn();

vi.mock("../api", () => ({
  loadCustomerApplications: (...args: unknown[]) => loadCustomerApplications(...args),
  loadApplicationStatusHistory: (...args: unknown[]) => loadApplicationStatusHistory(...args),
  respondToApplicationApproval: (...args: unknown[]) => respondToApplicationApproval(...args),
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
      <ApplicationsPage />
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  loadCustomerApplications.mockReset();
  loadApplicationStatusHistory.mockReset();
  respondToApplicationApproval.mockReset();
});

describe("ApplicationsPage", () => {
  it("loads applications and shows status history on demand", async () => {
    loadCustomerApplications.mockResolvedValue([
      {
        id: "app-1",
        title: "University application",
        destinationName: "Example University",
        status: "in_preparation",
        createdAt: "2026-12-14T10:00:00.000Z",
        updatedAt: "2026-12-15T10:00:00.000Z",
        submittedAt: null,
      },
    ]);
    loadApplicationStatusHistory.mockResolvedValue([
      {
        id: "history-1",
        fromStatus: null,
        toStatus: "draft",
        note: "Created",
        actorType: "staff",
        createdAt: "2026-12-14T10:00:00.000Z",
      },
    ]);

    renderPage();

    expect(await screen.findByText("University application")).toBeInTheDocument();
    expect(screen.getByText(/Example University/)).toBeInTheDocument();
    expect(screen.getByText("In preparation")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "View details" }));

    expect(await screen.findByText(/Created/)).toBeInTheDocument();
    expect(loadApplicationStatusHistory).toHaveBeenCalledWith("app-1");
  });

  it("shows an honest empty state", async () => {
    loadCustomerApplications.mockResolvedValueOnce([]);
    renderPage();

    expect(await screen.findByText("No applications yet")).toBeInTheDocument();
  });

  it("shows a safe error and retries", async () => {
    loadCustomerApplications.mockRejectedValueOnce(new Error("network"));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load your applications/i);

    loadCustomerApplications.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(loadCustomerApplications).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("No applications yet")).toBeInTheDocument();
  });

  it("approves an application awaiting customer approval", async () => {
    loadCustomerApplications.mockResolvedValue([
      {
        id: "app-1",
        title: "University application",
        destinationName: "Example University",
        status: "awaiting_customer_approval",
        createdAt: "2026-12-14T10:00:00.000Z",
        updatedAt: "2026-12-15T10:00:00.000Z",
        submittedAt: null,
      },
    ]);
    respondToApplicationApproval.mockResolvedValue(undefined);

    renderPage();

    fireEvent.change(await screen.findByLabelText("Approval note for University application"), {
      target: { value: "Looks good" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve application" }));

    await waitFor(() => {
      expect(respondToApplicationApproval).toHaveBeenCalledWith("app-1", "approved", "Looks good");
    });
    expect(await screen.findByText("Application approved.")).toBeInTheDocument();
  });

  it("does not simulate applications in preview mode", () => {
    renderPage({ configured: false, status: "unauthenticated", role: null });

    expect(screen.getByText("Applications are not connected")).toBeInTheDocument();
    expect(screen.queryByText("University application")).not.toBeInTheDocument();
    expect(loadCustomerApplications).not.toHaveBeenCalled();
  });
});
