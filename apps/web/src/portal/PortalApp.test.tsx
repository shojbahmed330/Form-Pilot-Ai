import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PortalApp } from "./PortalApp";

describe("PortalApp", () => {
  it("renders the overview shell with honest empty states", async () => {
    render(<PortalApp pathname="/portal" />);

    expect(await screen.findByRole("heading", { name: "Overview", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /customer portal/i })).toBeInTheDocument();

    for (const label of [
      "Overview",
      "My Profile",
      "My Documents",
      "Applications",
      "Activity",
      "Settings",
    ]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }

    expect(screen.getByText("No activity to show")).toBeInTheDocument();
    expect(screen.getByText("No document data connected")).toBeInTheDocument();
    expect(screen.getByText("No application data connected")).toBeInTheDocument();
    expect(screen.getByText(/no live account data is displayed/i)).toBeInTheDocument();
  });

  it("marks unfinished destinations as coming soon instead of faking data", async () => {
    render(<PortalApp pathname="/portal/documents" />);

    expect(
      await screen.findByRole("heading", { name: "My Documents", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/coming soon/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/intentionally a visual placeholder/i)).toBeInTheDocument();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
  });

  it("keeps account access as an explicit placeholder", async () => {
    render(<PortalApp pathname="/portal/login" />);

    expect(
      await screen.findByRole("heading", { name: "Account access", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
  });

  it("renders a not-found state for unknown portal routes", async () => {
    render(<PortalApp pathname="/portal/unknown-area" />);

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /return to overview/i })).toBeInTheDocument();
  });

  it("opens and closes the mobile navigation drawer", async () => {
    render(<PortalApp pathname="/portal" />);
    await screen.findByRole("heading", { name: "Overview", level: 1 });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /open navigation/i }));

    const dialog = screen.getByRole("dialog", { name: /portal navigation/i });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Close navigation" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close navigation" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("exposes sidebar collapse controls on desktop", async () => {
    render(<PortalApp pathname="/portal" />);
    await screen.findByRole("heading", { name: "Overview", level: 1 });

    const collapse = screen.getByRole("button", { name: /collapse navigation/i });
    fireEvent.click(collapse);

    expect(screen.getByRole("button", { name: /expand navigation/i })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});
