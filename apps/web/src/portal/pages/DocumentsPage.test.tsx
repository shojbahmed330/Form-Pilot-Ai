import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DocumentsPage } from "./DocumentsPage";

describe("DocumentsPage", () => {
  it("renders an honest document overview and empty state", () => {
    render(<DocumentsPage />);

    expect(screen.getByRole("heading", { name: "My Documents", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Customer-only workspace")).toBeInTheDocument();
    expect(screen.getByText("No documents yet")).toBeInTheDocument();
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

    expect(within(overview).getAllByText("—")).toHaveLength(4);
    expect(within(overview).getAllByText("Not connected")).toHaveLength(4);
    expect(
      screen.getByText(/no document counts, statuses, or records are simulated/i),
    ).toBeInTheDocument();

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(document.querySelectorAll("time")).toHaveLength(0);
  });

  it("renders every category with an unavailable state", () => {
    render(<DocumentsPage />);

    for (const title of [
      "Identity & Personal Documents",
      "Education Documents",
      "Employment Documents",
      "Address & Residence Documents",
      "Other Supporting Documents",
    ]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }

    expect(screen.getAllByText("Not connected")).toHaveLength(9);
    expect(screen.getAllByText(/document availability is not connected yet/i)).toHaveLength(5);
  });

  it("shows a clearly disabled upload preview without fake progress", () => {
    render(<DocumentsPage />);

    expect(screen.getByText("Upload area coming soon")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /upload documents/i })).toBeDisabled();
    expect(screen.getByText(/planned formats include pdf, jpeg, and png/i)).toBeInTheDocument();
    expect(screen.getByText(/file size limits are not finalized/i)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByText(/upload complete|upload successful/i)).not.toBeInTheDocument();
  });

  it("keeps the workspace customer-scoped and free of business data", () => {
    render(<DocumentsPage />);

    expect(screen.getByText(/does not display other customers/i)).toBeInTheDocument();
    expect(screen.getByText(/not connected or verified in this preview/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/revenue|staff management|organization administration/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/reviewer feedback|approved by|uploaded on/i),
    ).not.toBeInTheDocument();
  });

  it("shows concise document guidance", () => {
    render(<DocumentsPage />);

    expect(
      screen.getByText("Keep important supporting documents organized by category."),
    ).toBeInTheDocument();
    expect(screen.getByText("Provide clear and readable document files.")).toBeInTheDocument();
    expect(
      screen.getByText("Upload only documents relevant to the requested service."),
    ).toBeInTheDocument();
  });
});
