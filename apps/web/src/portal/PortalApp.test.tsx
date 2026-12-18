import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuthProvider } from "../auth/AuthProvider";
import { PortalApp } from "./PortalApp";
import { OverviewSkeleton } from "./pages/OverviewPage";

describe("PortalApp", () => {
  it("renders the dashboard shell with honest empty states", async () => {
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

    expect(screen.getByText("Applications preview")).toBeInTheDocument();
    expect(screen.getByText("Document vault preview")).toBeInTheDocument();
    expect(screen.getByText("Activity preview")).toBeInTheDocument();
    expect(screen.getByText(/no sample events are shown/i)).toBeInTheDocument();
    expect(
      screen.getByText(/account data appears only in authenticated areas/i),
    ).toBeInTheDocument();
  });

  it("keeps preview statistics honest without sample values", async () => {
    render(<PortalApp pathname="/portal" />);

    expect(
      await screen.findByRole("heading", { name: "Workspace at a glance" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Demo data")).not.toBeInTheDocument();
    expect(screen.queryByText("Sample")).not.toBeInTheDocument();

    const statsSection = screen.getByRole("region", { name: "Workspace at a glance" });

    for (const label of [
      "Total applications",
      "Active applications",
      "Completed applications",
      "Total documents",
    ]) {
      expect(within(statsSection).getByText(label)).toBeInTheDocument();
    }

    expect(within(statsSection).getAllByText("—")).toHaveLength(4);
    expect(within(statsSection).getAllByText("Preview").length).toBeGreaterThan(0);
    expect(
      screen.getByText(/connect authentication to see your real account summary/i),
    ).toBeInTheDocument();
  });

  it("links quick actions to existing portal destinations", async () => {
    render(<PortalApp pathname="/portal" />);

    await screen.findByRole("heading", { name: "Quick actions" });

    expect(
      screen.getByRole("link", { name: /See application workspaces and their progress/i }),
    ).toHaveAttribute("href", "/portal/applications");
    expect(screen.getByRole("link", { name: /Open your secure document vault/i })).toHaveAttribute(
      "href",
      "/portal/documents",
    );
    expect(
      screen.getByRole("link", { name: /Add the personal details applications need/i }),
    ).toHaveAttribute("href", "/portal/profile");
    expect(
      screen.getByRole("link", { name: /Review account and application events/i }),
    ).toHaveAttribute("href", "/portal/activity");
  });

  it("shows an honest activity preview and getting started steps", async () => {
    render(<PortalApp pathname="/portal" />);

    expect(await screen.findByRole("heading", { name: "Recent activity" })).toBeInTheDocument();
    expect(screen.getByText("Activity preview")).toBeInTheDocument();
    expect(screen.queryByText("Application workspace created")).not.toBeInTheDocument();
    expect(screen.queryByText("Profile details awaiting completion")).not.toBeInTheDocument();
    expect(screen.queryByText("Document activity preview")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Getting started" })).toBeInTheDocument();
    expect(screen.getByText("Review your profile")).toBeInTheDocument();
    expect(screen.getByText("Explore documents")).toBeInTheDocument();
    expect(screen.getByText("Check applications")).toBeInTheDocument();
    expect(document.querySelectorAll("time")).toHaveLength(0);
  });

  it("exposes a dashboard loading skeleton for future data fetching", () => {
    render(<OverviewSkeleton />);

    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    expect(screen.getByText("Loading dashboard welcome")).toBeInTheDocument();
    expect(screen.getByText("Loading applications overview")).toBeInTheDocument();
  });

  it("renders the profile page for the profile route", async () => {
    render(
      <AuthProvider>
        <PortalApp pathname="/portal/profile" />
      </AuthProvider>,
    );

    expect(
      await screen.findByRole("heading", { name: "My Profile", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/profile persistence is not configured/i)).toBeInTheDocument();
  });

  it("renders the documents page for the documents route", async () => {
    render(<PortalApp pathname="/portal/documents" />);

    expect(
      await screen.findByRole("heading", { name: "My Documents", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /document vault is not connected/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Document upload not connected")).toBeInTheDocument();
  });

  it("renders the real activity page with an honest preview state", async () => {
    render(<PortalApp pathname="/portal/activity" />);

    expect(await screen.findByRole("heading", { name: "Activity", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Activity is not connected")).toBeInTheDocument();
    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();
  });

  it("renders the applications page with an honest preview state", async () => {
    render(<PortalApp pathname="/portal/applications" />);

    expect(
      await screen.findByRole("heading", { name: "My Applications", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText("Applications are not connected")).toBeInTheDocument();
    expect(screen.queryByText(/intentionally a visual placeholder/i)).not.toBeInTheDocument();
  });

  it("renders real account settings with authentication context", async () => {
    render(
      <AuthProvider>
        <PortalApp pathname="/portal/settings" />
      </AuthProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Settings", level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/preview only/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update email" })).toBeDisabled();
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
