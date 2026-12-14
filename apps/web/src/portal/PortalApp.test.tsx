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

    expect(screen.getByText("No applications connected yet")).toBeInTheDocument();
    expect(screen.getByText("Document vault preview")).toBeInTheDocument();
    expect(screen.getByText(/no real account events are recorded yet/i)).toBeInTheDocument();
    expect(
      screen.getByText(/account data appears only in authenticated areas/i),
    ).toBeInTheDocument();
  });

  it("labels dashboard statistics as demo data", async () => {
    render(<PortalApp pathname="/portal" />);

    expect(
      await screen.findByRole("heading", { name: "Workspace at a glance" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Demo data")).toBeInTheDocument();
    expect(screen.getAllByText("Sample")).toHaveLength(7);

    const statsSection = screen.getByRole("region", { name: "Workspace at a glance" });

    for (const label of [
      "Total applications",
      "Active applications",
      "Completed applications",
      "Total documents",
    ]) {
      expect(within(statsSection).getByText(label)).toBeInTheDocument();
    }

    expect(within(statsSection).getByText("6")).toBeInTheDocument();
    expect(within(statsSection).getByText("2")).toBeInTheDocument();
    expect(within(statsSection).getByText("4")).toBeInTheDocument();
    expect(within(statsSection).getByText("5")).toBeInTheDocument();
    expect(screen.getByText(/illustrative values only/i)).toBeInTheDocument();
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

  it("shows a labeled activity preview and getting started steps", async () => {
    render(<PortalApp pathname="/portal" />);

    expect(await screen.findByRole("heading", { name: "Recent activity" })).toBeInTheDocument();
    expect(screen.getByText("Application workspace created")).toBeInTheDocument();
    expect(screen.getByText("Profile details awaiting completion")).toBeInTheDocument();
    expect(screen.getByText("Document activity preview")).toBeInTheDocument();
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
      screen.getByRole("heading", { name: /document metadata is not connected/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /upload documents/i })).toBeDisabled();
  });

  it("marks unfinished destinations as coming soon instead of faking data", async () => {
    render(<PortalApp pathname="/portal/applications" />);

    expect(
      await screen.findByRole("heading", { name: "Applications", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/coming soon/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/intentionally a visual placeholder/i)).toBeInTheDocument();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
  });

  it("keeps unfinished destinations as explicit placeholders", async () => {
    render(<PortalApp pathname="/portal/settings" />);

    expect(await screen.findByRole("heading", { name: "Settings", level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/intentionally a visual placeholder/i)).toBeInTheDocument();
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
