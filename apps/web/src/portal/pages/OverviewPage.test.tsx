import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { OverviewPage } from "./OverviewPage";

const apiMocks = vi.hoisted(() => ({
  loadCustomerDocumentCount: vi.fn(),
  loadCustomerApplications: vi.fn(),
  loadCustomerActivity: vi.fn(),
}));

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    loadCustomerDocumentCount: apiMocks.loadCustomerDocumentCount,
    loadCustomerApplications: apiMocks.loadCustomerApplications,
    loadCustomerActivity: apiMocks.loadCustomerActivity,
  };
});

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

function sessionFor(email: string): Session {
  return {
    access_token: "test-access-token",
    refresh_token: "test-refresh-token",
    expires_in: 3600,
    token_type: "bearer",
    user: { id: "customer-1", email },
  } as unknown as Session;
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.loadCustomerDocumentCount.mockResolvedValue(3);
  apiMocks.loadCustomerApplications.mockResolvedValue([
    {
      id: "app-1",
      title: "University application",
      destinationName: "Example University",
      status: "in_preparation",
      createdAt: "2026-12-14T10:00:00.000Z",
      updatedAt: "2026-12-15T10:00:00.000Z",
      submittedAt: null,
    },
    {
      id: "app-2",
      title: "Scholarship application",
      destinationName: "Example Foundation",
      status: "submitted",
      createdAt: "2026-12-10T10:00:00.000Z",
      updatedAt: "2026-12-12T10:00:00.000Z",
      submittedAt: "2026-12-12T10:00:00.000Z",
    },
  ]);
  apiMocks.loadCustomerActivity.mockResolvedValue([
    {
      occurredAt: "2026-12-16T10:00:00.000Z",
      eventType: "application_status",
      sourceId: "app-1",
      title: "Application in preparation",
      description: "Your application is being prepared.",
    },
  ]);
});

describe("OverviewPage", () => {
  it("uses live application, document, and activity data when authenticated", async () => {
    const session = sessionFor("ada@example.test");

    render(
      <AuthContext.Provider value={{ ...baseAuth, session, user: session.user }}>
        <OverviewPage />
      </AuthContext.Provider>,
    );

    const section = screen.getByRole("region", { name: "Workspace at a glance" });

    await waitFor(() => {
      expect(within(section).getAllByText("2").length).toBeGreaterThan(0);
    });
    expect(within(section).getAllByText("3").length).toBeGreaterThan(0);
    expect(within(section).getByText("Total applications")).toBeInTheDocument();
    expect(within(section).getByText("Active applications")).toBeInTheDocument();
    expect(within(section).getByText("Completed applications")).toBeInTheDocument();
    expect(screen.getByText("Live data")).toBeInTheDocument();
    expect(screen.getByText("2 applications connected")).toBeInTheDocument();
    expect(await screen.findByText("Application in preparation")).toBeInTheDocument();
    expect(screen.queryByText("Demo data")).not.toBeInTheDocument();
    expect(screen.queryByText(/sample event/i)).not.toBeInTheDocument();
  });

  it("shows honest empty state when there is no real activity or application", async () => {
    apiMocks.loadCustomerDocumentCount.mockResolvedValueOnce(0);
    apiMocks.loadCustomerApplications.mockResolvedValueOnce([]);
    apiMocks.loadCustomerActivity.mockResolvedValueOnce([]);
    const session = sessionFor("ada@example.test");

    render(
      <AuthContext.Provider value={{ ...baseAuth, session, user: session.user }}>
        <OverviewPage />
      </AuthContext.Provider>,
    );

    expect(await screen.findByText("No applications yet")).toBeInTheDocument();
    expect(await screen.findByText("No activity yet")).toBeInTheDocument();
    expect(screen.getByText("No documents in your vault yet")).toBeInTheDocument();
    expect(screen.getByText("Workspace at a glance")).toBeInTheDocument();
  });

  it("shows safe unavailable states and retries when APIs fail", async () => {
    apiMocks.loadCustomerDocumentCount
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(1);
    apiMocks.loadCustomerApplications
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce([]);
    apiMocks.loadCustomerActivity
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce([]);
    const session = sessionFor("ada@example.test");

    render(
      <AuthContext.Provider value={{ ...baseAuth, session, user: session.user }}>
        <OverviewPage />
      </AuthContext.Provider>,
    );

    expect(await screen.findByText("Some workspace data is unavailable")).toBeInTheDocument();
    expect(screen.getByText("Application data unavailable")).toBeInTheDocument();
    expect(screen.getByText("Document data unavailable")).toBeInTheDocument();
    expect(screen.getByText("Activity unavailable")).toBeInTheDocument();

    // The application card refresh button resets all overview reads.
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      expect(apiMocks.loadCustomerApplications).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText("No applications yet")).toBeInTheDocument();
  });

  it("does not show sample values in preview mode", async () => {
    render(
      <AuthContext.Provider
        value={{
          ...baseAuth,
          configured: false,
          status: "unauthenticated",
          session: null,
          user: null,
        }}
      >
        <OverviewPage />
      </AuthContext.Provider>,
    );

    expect(screen.getByText("Applications preview")).toBeInTheDocument();
    expect(screen.getByText("Activity preview")).toBeInTheDocument();
    expect(screen.queryByText("Demo data")).not.toBeInTheDocument();
    expect(apiMocks.loadCustomerApplications).not.toHaveBeenCalled();
    expect(apiMocks.loadCustomerActivity).not.toHaveBeenCalled();
  });
});
