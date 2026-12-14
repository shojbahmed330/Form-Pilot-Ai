import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { PortalDataError } from "../api";
import { DocumentsPage } from "./DocumentsPage";

const apiMocks = vi.hoisted(() => ({
  loadCustomerDocuments: vi.fn(),
}));

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    loadCustomerDocuments: apiMocks.loadCustomerDocuments,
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

function renderDocuments(overrides: Partial<AuthContextValue> = {}) {
  const session = sessionFor("ada@example.test");

  return render(
    <AuthContext.Provider
      value={{
        ...baseAuth,
        session,
        user: session.user,
        ...overrides,
      }}
    >
      <DocumentsPage />
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.loadCustomerDocuments.mockResolvedValue({ documents: [], total: 0 });
});

describe("DocumentsPage", () => {
  it("shows a loading state while documents are retrieved", () => {
    apiMocks.loadCustomerDocuments.mockReturnValue(new Promise(() => {}));

    renderDocuments();

    expect(screen.getByText("Loading your documents")).toBeInTheDocument();
  });

  it("shows an empty state and an honest zero count", async () => {
    renderDocuments();

    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(screen.getByText(/your uploaded documents will appear here/i)).toBeInTheDocument();

    const overview = screen.getByRole("region", { name: "Document overview" });

    for (const label of [
      "Total documents",
      "Under review",
      "Action required",
      "Approved documents",
    ]) {
      expect(within(overview).getByText(label)).toBeInTheDocument();
    }

    expect(within(overview).getByText("0")).toBeInTheDocument();
    expect(within(overview).getByText("Live")).toBeInTheDocument();
    expect(within(overview).getAllByText("Not stored")).toHaveLength(3);
    expect(
      screen.getByText(/the current document index stores object references and creation dates/i),
    ).toBeInTheDocument();
    expect(apiMocks.loadCustomerDocuments).toHaveBeenCalledTimes(1);
  });

  it("renders multiple real document metadata records without Storage paths", async () => {
    apiMocks.loadCustomerDocuments.mockResolvedValue({
      documents: [
        { id: "d1", createdAt: "2026-12-01T10:00:00.000Z" },
        { id: "d2", createdAt: "2026-12-03T10:00:00.000Z" },
      ],
      total: 2,
    });

    renderDocuments();

    expect(await screen.findByRole("list", { name: "Your document records" })).toBeInTheDocument();
    expect(screen.getAllByText("Document")).toHaveLength(2);
    expect(screen.getAllByText("Metadata only")).toHaveLength(2);
    expect(screen.getByText(/added dec 1, 2026/i)).toBeInTheDocument();
    expect(screen.getByText(/added dec 3, 2026/i)).toBeInTheDocument();
    expect(screen.queryByText(/customer-documents|customers\//i)).not.toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("shows a safe load error and retries", async () => {
    apiMocks.loadCustomerDocuments
      .mockRejectedValueOnce(new PortalDataError("We could not load your documents."))
      .mockResolvedValueOnce({ documents: [], total: 0 });

    renderDocuments();

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load your documents/i);
    expect(screen.queryByRole("list", { name: "Your document records" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(apiMocks.loadCustomerDocuments).toHaveBeenCalledTimes(2);
  });

  it("does not render document data when the session is rejected", async () => {
    apiMocks.loadCustomerDocuments.mockRejectedValue(
      new PortalDataError("Your session has expired. Please sign in again."),
    );

    renderDocuments();

    expect(await screen.findByRole("alert")).toHaveTextContent(/session has expired/i);
    expect(screen.queryByRole("list", { name: "Your document records" })).not.toBeInTheDocument();
  });

  it("handles unexpected exceptions safely", async () => {
    apiMocks.loadCustomerDocuments.mockRejectedValue(new Error("network down"));

    renderDocuments();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load your documents/i);
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("shows guidance-only category cards", async () => {
    renderDocuments();
    await screen.findByText("No documents yet");

    for (const title of [
      "Identity & Personal Documents",
      "Education Documents",
      "Employment Documents",
      "Address & Residence Documents",
      "Other Supporting Documents",
    ]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }

    expect(screen.getAllByText("Guidance")).toHaveLength(5);
    expect(screen.getAllByText(/category metadata is not stored/i).length).toBeGreaterThan(0);
  });

  it("keeps the upload control disabled and read-only", async () => {
    renderDocuments();
    await screen.findByText("No documents yet");

    expect(screen.getByText("Upload area coming soon")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /upload documents/i })).toBeDisabled();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByText(/upload complete|upload successful/i)).not.toBeInTheDocument();
  });

  it("keeps the workspace customer-scoped and free of business data", async () => {
    renderDocuments();
    await screen.findByText("No documents yet");

    expect(screen.getByText(/does not display other customers/i)).toBeInTheDocument();
    expect(screen.getByText(/storage paths, signed urls/i)).toBeInTheDocument();
    expect(screen.queryByText("Revenue")).not.toBeInTheDocument();
    expect(screen.queryByText("Staff management")).not.toBeInTheDocument();
  });

  it("shows a non-simulated preview when Supabase is not configured", () => {
    renderDocuments({ configured: false, status: "unauthenticated", session: null, user: null });

    expect(screen.getByText(/document metadata is not configured/i)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /document metadata is not connected/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Your document records" })).not.toBeInTheDocument();
    expect(apiMocks.loadCustomerDocuments).not.toHaveBeenCalled();
  });
});
