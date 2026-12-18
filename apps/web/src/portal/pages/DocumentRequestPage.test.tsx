import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PortalDataError } from "../api";
import { DocumentRequestPage } from "./DocumentRequestPage";

const apiMocks = vi.hoisted(() => ({
  uploadVaultDocument: vi.fn(),
  redeemDocumentRequestToken: vi.fn(),
  refreshDocumentRequestStatus: vi.fn(),
  submitDocumentRequestUpload: vi.fn(),
}));

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    uploadVaultDocument: apiMocks.uploadVaultDocument,
  };
});

vi.mock("../document-request-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../document-request-api")>();
  return {
    ...actual,
    redeemDocumentRequestToken: apiMocks.redeemDocumentRequestToken,
    refreshDocumentRequestStatus: apiMocks.refreshDocumentRequestStatus,
    submitDocumentRequestUpload: apiMocks.submitDocumentRequestUpload,
  };
});

const TOKEN = "A".repeat(43);

const requestWithMissing = {
  requestId: "req-1",
  status: "uploading" as const,
  expiresAt: "2026-12-20T10:00:00.000Z",
  applicationTitle: "CSE admission",
  applicationDestination: "XYZ University",
  items: [
    {
      id: "item-1",
      requirementItemId: "req-item-1",
      kind: "document",
      key: "passport",
      label: "Passport",
      status: "missing" as const,
      documentCategory: "passport" as const,
      acceptedMimeTypes: ["application/pdf"],
      maxSizeBytes: 52428800,
    },
    {
      id: "item-2",
      requirementItemId: "req-item-2",
      kind: "document",
      key: "transcript",
      label: "Academic transcript",
      status: "ready" as const,
      documentCategory: "other" as const,
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.redeemDocumentRequestToken.mockResolvedValue({ ok: true, request: requestWithMissing });
  apiMocks.refreshDocumentRequestStatus.mockResolvedValue({
    ok: true,
    request: {
      ...requestWithMissing,
      status: "scan_pending",
      items: requestWithMissing.items.map((item) =>
        item.id === "item-1" ? { ...item, status: "scan_pending" } : item,
      ),
    },
  });
  apiMocks.uploadVaultDocument.mockResolvedValue({
    documentId: "doc-1",
    documentVersionId: "version-1",
    version: 1,
    scanStatus: "pending",
  });
  apiMocks.submitDocumentRequestUpload.mockResolvedValue({
    requestId: "req-1",
    status: "scan_pending",
  });
});

describe("DocumentRequestPage", () => {
  it("rejects a malformed token without calling the redeem RPC", async () => {
    render(<DocumentRequestPage token="short-token" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/link is not valid/i);
    expect(apiMocks.redeemDocumentRequestToken).not.toHaveBeenCalled();
  });

  it("shows the requested documents and honest item statuses", async () => {
    render(<DocumentRequestPage token={TOKEN} />);

    const list = await screen.findByRole("list", { name: "Requested documents" });
    expect(within(list).getByText("Passport")).toBeInTheDocument();
    expect(within(list).getByText("Needs upload")).toBeInTheDocument();
    expect(within(list).getByText("Accepted")).toBeInTheDocument();
    expect(screen.getByText(/CSE admission/)).toBeInTheDocument();
    expect(screen.queryByText(/customer-document-quarantine|storage\//i)).not.toBeInTheDocument();
  });

  it("shows a safe message when the token is not authorized", async () => {
    apiMocks.redeemDocumentRequestToken.mockResolvedValue({
      ok: false,
      reason: "not_authorized",
    });

    render(<DocumentRequestPage token={TOKEN} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/another customer account/i);
    expect(screen.queryByRole("list", { name: "Requested documents" })).not.toBeInTheDocument();
  });

  it("shows an expiry message without leaking request data", async () => {
    apiMocks.redeemDocumentRequestToken.mockResolvedValue({ ok: false, reason: "expired" });

    render(<DocumentRequestPage token={TOKEN} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/link has expired/i);
    expect(screen.queryByText("Passport")).not.toBeInTheDocument();
  });

  it("rejects a file that does not match the accepted type before uploading", async () => {
    render(<DocumentRequestPage token={TOKEN} />);
    await screen.findByRole("list", { name: "Requested documents" });

    const file = new File(["a"], "photo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Upload Passport"), { target: { files: [file] } });

    expect(await screen.findByRole("alert")).toHaveTextContent(/accepts: application\/pdf/i);
    expect(apiMocks.uploadVaultDocument).not.toHaveBeenCalled();
  });

  it("uploads the document and registers it against the request item", async () => {
    render(<DocumentRequestPage token={TOKEN} />);
    await screen.findByRole("list", { name: "Requested documents" });

    const file = new File([new Uint8Array([1, 2, 3])], "passport.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText("Upload Passport"), { target: { files: [file] } });

    await waitFor(() =>
      expect(apiMocks.uploadVaultDocument).toHaveBeenCalledWith(file, "passport"),
    );
    expect(apiMocks.submitDocumentRequestUpload).toHaveBeenCalledWith({
      token: TOKEN,
      requestId: "req-1",
      requirementItemId: "req-item-1",
      documentVersionId: "version-1",
    });
    expect(await screen.findByText(/queued for a security scan/i)).toBeInTheDocument();
    expect(apiMocks.redeemDocumentRequestToken).toHaveBeenCalledTimes(1);
    expect(apiMocks.refreshDocumentRequestStatus).toHaveBeenCalledWith("req-1");
    expect(await screen.findByText("Security scan pending")).toBeInTheDocument();
  });

  it("refreshes status by request id without re-redeeming the single-use token", async () => {
    render(<DocumentRequestPage token={TOKEN} />);
    await screen.findByRole("list", { name: "Requested documents" });

    fireEvent.click(screen.getByRole("button", { name: /refresh status/i }));

    await waitFor(() =>
      expect(apiMocks.refreshDocumentRequestStatus).toHaveBeenCalledWith("req-1"),
    );
    expect(apiMocks.redeemDocumentRequestToken).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Security scan pending")).toBeInTheDocument();
  });

  it("shows a safe item error when registration fails", async () => {
    apiMocks.submitDocumentRequestUpload.mockRejectedValueOnce(
      new PortalDataError("That file does not match the document requested."),
    );

    render(<DocumentRequestPage token={TOKEN} />);
    await screen.findByRole("list", { name: "Requested documents" });

    const file = new File([new Uint8Array([1, 2, 3])], "passport.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText("Upload Passport"), { target: { files: [file] } });

    expect(await screen.findByRole("alert")).toHaveTextContent(/does not match the document/i);
  });

  it("confirms completion when every item is already in place", async () => {
    apiMocks.redeemDocumentRequestToken.mockResolvedValue({
      ok: true,
      request: {
        ...requestWithMissing,
        status: "ready",
        items: [requestWithMissing.items[1]],
      },
    });

    render(<DocumentRequestPage token={TOKEN} />);

    expect(await screen.findByText("All requested documents are in place")).toBeInTheDocument();
    expect(screen.queryByLabelText("Upload Academic transcript")).not.toBeInTheDocument();
  });

  it("shows a retry action when the redeem call fails unexpectedly", async () => {
    apiMocks.redeemDocumentRequestToken
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ ok: true, request: requestWithMissing });

    render(<DocumentRequestPage token={TOKEN} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not open this document/i);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByRole("list", { name: "Requested documents" })).toBeInTheDocument();
  });
});
