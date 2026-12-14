import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ResponsiveNavigationDrawer } from "./ResponsiveNavigationDrawer";

function DrawerHarness() {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open navigation
      </button>
      <ResponsiveNavigationDrawer open={open} onClose={() => setOpen(false)}>
        <button type="button">Close drawer</button>
        <a href="/portal/profile">Profile</a>
      </ResponsiveNavigationDrawer>
    </div>
  );
}

describe("ResponsiveNavigationDrawer", () => {
  it("moves focus inside when opened and restores it when closed", async () => {
    render(<DrawerHarness />);

    const trigger = screen.getByRole("button", { name: "Open navigation" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Portal navigation" });
    const closeButton = screen.getByRole("button", { name: "Close drawer" });
    const lastLink = screen.getByRole("link", { name: "Profile" });

    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(closeButton).toHaveFocus();

    lastLink.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(closeButton).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(lastLink).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(trigger).toHaveFocus();
  });

  it("closes from the overlay control and unlocks background scrolling", async () => {
    render(<DrawerHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.click(screen.getByRole("button", { name: "Close navigation overlay" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(document.body.style.overflow).toBe("");
  });

  it("does not trap or render anything while closed", () => {
    render(<DrawerHarness />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(document, { key: "Tab" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
