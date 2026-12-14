import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { OverviewPage } from "./OverviewPage";

const apiMocks = vi.hoisted(() => ({
  loadCustomerDocumentCount: vi.fn(),
}));

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    loadCustomerDocumentCount: apiMocks.loadCustomerDocumentCount,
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
});

describe("OverviewPage document count", () => {
  it("uses the live document count when the customer is authenticated", async () => {
    const session = sessionFor("ada@example.test");
    apiMocks.loadCustomerDocumentCount.mockResolvedValue(3);

    render(
      <AuthContext.Provider value={{ ...baseAuth, session, user: session.user }}>
        <OverviewPage />
      </AuthContext.Provider>,
    );

    const section = screen.getByRole("region", { name: "Workspace at a glance" });

    await waitFor(() => {
      expect(within(section).getByText("3")).toBeInTheDocument();
    });
    expect(within(section).getByText("Live")).toBeInTheDocument();
    expect(screen.getByText("Documents live")).toBeInTheDocument();
    expect(screen.queryByText("Demo data")).not.toBeInTheDocument();
  });
});
