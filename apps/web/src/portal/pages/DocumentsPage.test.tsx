import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { PortalDataError } from "../api";
import { DocumentsPage } from "./DocumentsPage";

const apiMocks = vi.hoisted(() => ({
  loadCustomerVaultDocuments: vi.fn(),
  uploadVaultDocument: vi.fn(),
}));

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    loadCustomerVaultDocuments: apiMocks.loadCustomerVaultDocuments,
    uploadVaultDocument: apiMocks.uploadVaultDocument,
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

const sampleDocuments = [
  {
    id: "doc-1",
    category: "passport" as const,
    scope: "vault",
    reusable: true,
    status: "active",
    expiresAt: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    currentVersion: {
      id: "v-1",
      version: 1,
      mimeType: "application/pdf",
      sizeBytes: 2048,
      scanStatus: "pending" as const,
      source: "customer_upload",
      createdAt: "2026-12-01T10:00:00.000Z",
    },
  },
  {
    id: "doc-2",
    category: "id_card" as const,
    scope: "vault",
    reusable: true,
    status: "active",
    expiresAt: null,
    createdAt: "2026-12-03T10:00:00.000Z",
    updatedAt: "2026-12-03T10:00:00.000Z",
    currentVersion: {
      id: "v-2",
      version: 2,
      mimeType: "image/png",
      sizeBytes: 4096,
      scanStatus: "clean" as const,
      source: "customer_upload",
      createdAt: "2026-12-03T10:00:00.000Z",
    },
  },
  {
    id: "doc-3",
    category: "other" as const,
    scope: "vault",
    reusable: true,
    status: "active",
    expiresAt: null,
    createdAt: "2026-12-04T10:00:00.000Z",
    updatedAt: "2026-12-04T10:00:00.000Z",
    currentVersion: {
      id: "v-3",
      version: 1,
      mimeType: "application/pdf",
      sizeBytes: 512,
      scanStatus: "malicious" as const,
      source: "staff_upload",
      createdAt: "2026-12-04T10:00:00.000Z",
    },
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.loadCustomerVaultDocuments.mockResolvedValue([]);
  apiMocks.uploadVaultDocument.mockResolvedValue({
    documentId: "doc-new",
    documentVersionId: "version-new",
    version: 1,
    scanStatus: "pending",
  });
});

describe("DocumentsPage", () => {
  it("shows a loading state while documents are retrieved", () => {
    apiMocks.loadCustomerVaultDocuments.mockReturnValue(new Promise(() => {}));

    renderDocuments();

    expect(screen.getByText("Loading your documents")).toBeInTheDocument();
  });

  it("shows an empty state, real metrics, and an upload panel", async () => {
    renderDocuments();

    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(screen.getByText(/your uploaded documents will appear here/i)).toBeInTheDocument();

    const overview = screen.getByRole("region", { name: "Document overview" });

    for (const label of ["Total documents", "Scan pending", "Available", "Unavailable"]) {
      expect(within(overview).getByText(label)).toBeInTheDocument();
    }

    expect(within(overview).getAllByText("0")).toHaveLength(4);
    expect(within(overview).getAllByText("Live")).toHaveLength(4);
    expect(apiMocks.loadCustomerVaultDocuments).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /upload document/i })).toBeDisabled();
  });

  it("renders real vault metadata and honest scan statuses without storage paths", async () => {
    apiMocks.loadCustomerVaultDocuments.mockResolvedValue(sampleDocuments);

    renderDocuments();

    const list = await screen.findByRole("list", { name: "Your document records" });
    expect(within(list).getByText("Passport / identity")).toBeInTheDocument();
    expect(within(list).getByText("ID card")).toBeInTheDocument();
    expect(within(list).getByText("Other document")).toBeInTheDocument();
    expect(within(list).getByText("Scan pending")).toBeInTheDocument();
    expect(within(list).getByText("Available")).toBeInTheDocument();
    expect(within(list).getByText("Unavailable")).toBeInTheDocument();
    expect(within(list).getByText(/Version 2 · image\/png · 4 KB/)).toBeInTheDocument();
    expect(
      screen.queryByText(/customer-document-quarantine|customer-document-vault|storage\//i),
    ).not.toBeInTheDocument();
  });

  it("shows a safe load error and retries", async () => {
    apiMocks.loadCustomerVaultDocuments
      .mockRejectedValueOnce(new PortalDataError("We could not load your documents."))
      .mockResolvedValueOnce([]);

    renderDocuments();

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load your documents/i);
    expect(screen.queryByRole("list", { name: "Your document records" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(apiMocks.loadCustomerVaultDocuments).toHaveBeenCalledTimes(2);
  });

  it("does not render document data when the session is rejected", async () => {
    apiMocks.loadCustomerVaultDocuments.mockRejectedValue(
      new PortalDataError("Your session has expired. Please sign in again."),
    );

    renderDocuments();

    expect(await screen.findByRole("alert")).toHaveTextContent(/session has expired/i);
    expect(screen.queryByRole("list", { name: "Your document records" })).not.toBeInTheDocument();
  });

  it("handles unexpected exceptions safely", async () => {
    apiMocks.loadCustomerVaultDocuments.mockRejectedValue(new Error("network down"));

    renderDocuments();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load your documents/i);
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("validates file type client-side before calling upload", async () => {
    renderDocuments();
    await screen.findByText("No documents yet");

    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(screen.getByLabelText("Document file"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: /upload document/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /choose a pdf, word \(\.docx\), jpeg, or png/i,
    );
    expect(apiMocks.uploadVaultDocument).not.toHaveBeenCalled();
  });

  it("uploads a valid document and reloads the vault list", async () => {
    apiMocks.loadCustomerVaultDocuments
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(sampleDocuments);

    renderDocuments();
    await screen.findByText("No documents yet");

    const file = new File([new Uint8Array([1, 2, 3])], "passport.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText("Document file"), { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText("Document category"), {
      target: { value: "passport" },
    });
    fireEvent.click(screen.getByRole("button", { name: /upload document/i }));

    await waitFor(() =>
      expect(apiMocks.uploadVaultDocument).toHaveBeenCalledWith(file, "passport"),
    );
    expect(
      await screen.findByText("Document uploaded and queued for security scan."),
    ).toBeInTheDocument();
    expect(apiMocks.loadCustomerVaultDocuments).toHaveBeenCalledTimes(2);
  });

  it("shows a safe upload error", async () => {
    apiMocks.uploadVaultDocument.mockRejectedValueOnce(
      new PortalDataError("We could not upload your document. Please try again."),
    );

    renderDocuments();
    await screen.findByText("No documents yet");

    const file = new File([new Uint8Array([1, 2, 3])], "passport.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText("Document file"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: /upload document/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not upload your document/i);
  });

  it("shows guidance-only category cards with updated copy", async () => {
    renderDocuments();
    await screen.findByText("No documents yet");

    for (const title of [
      "Identity & Personal Documents",
      "Education Documents",
      "Employment & CV Documents",
      "Address & Residence Documents",
      "Other Supporting Documents",
    ]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }

    expect(screen.getAllByText("Guidance")).toHaveLength(5);
    expect(screen.getAllByText(/use these categories when uploading/i)).toHaveLength(5);
  });

  it("keeps the workspace customer-scoped and free of business data", async () => {
    renderDocuments();
    await screen.findByText("No documents yet");

    expect(screen.getByText(/does not display other customers/i)).toBeInTheDocument();
    expect(screen.getByText(/storage paths, signed urls/i)).toBeInTheDocument();
    expect(screen.queryByText("Revenue")).not.toBeInTheDocument();
    expect(screen.queryByText("Staff management")).not.toBeInTheDocument();
  });

  it("replaces an existing vault document before submission and reloads the list", async () => {
    apiMocks.loadCustomerVaultDocuments
      .mockResolvedValueOnce(sampleDocuments)
      .mockResolvedValueOnce(sampleDocuments);
    apiMocks.uploadVaultDocument.mockResolvedValueOnce({
      documentId: "doc-1",
      documentVersionId: "v-1b",
      version: 2,
      scanStatus: "pending",
    });

    renderDocuments();
    await screen.findByRole("list", { name: "Your document records" });

    const file = new File([new Uint8Array([1, 2, 3])], "passport-new.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText("Replace Passport / identity file"), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(apiMocks.uploadVaultDocument).toHaveBeenCalledWith(file, "passport", "doc-1"),
    );
    expect(
      await screen.findByText("Document replaced and queued for security scan."),
    ).toBeInTheDocument();
    expect(apiMocks.loadCustomerVaultDocuments).toHaveBeenCalledTimes(2);
  });

  it("shows a non-simulated preview when Supabase is not configured", () => {
    renderDocuments({ configured: false, status: "unauthenticated", session: null, user: null });

    expect(
      screen.getByRole("heading", { name: "Document vault is not connected" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Document upload not connected")).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Your document records" })).not.toBeInTheDocument();
    expect(apiMocks.loadCustomerVaultDocuments).not.toHaveBeenCalled();
  });
});
