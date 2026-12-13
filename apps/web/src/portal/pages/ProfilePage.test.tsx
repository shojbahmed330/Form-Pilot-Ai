import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProfilePage } from "./ProfilePage";

function openEditor() {
  fireEvent.click(screen.getByRole("button", { name: /edit profile/i }));
}

function getForm() {
  return screen.getByRole("form", { name: "Profile details" });
}

describe("ProfilePage", () => {
  it("renders placeholder profile sections without inventing customer data", () => {
    render(<ProfilePage />);

    expect(screen.getByRole("heading", { name: "My Profile", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Your Name")).toBeInTheDocument();
    expect(screen.getAllByText("Not provided")).toHaveLength(15);

    for (const heading of [
      "Personal information",
      "Contact information",
      "Additional information",
    ]) {
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    }

    expect(screen.getByRole("progressbar", { name: "Profile completion" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    expect(screen.getByRole("button", { name: /edit profile/i })).toBeInTheDocument();
    expect(
      screen.getByText(/does not request national ID, passport, or financial details/i),
    ).toBeInTheDocument();
  });

  it("opens the editor and reports accessible validation errors", () => {
    render(<ProfilePage />);
    openEditor();

    expect(screen.getByRole("heading", { name: "Edit profile", level: 1 })).toBeInTheDocument();
    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    const summary = screen.getByRole("alert");
    expect(summary).toHaveTextContent(/please review the highlighted fields/i);
    expect(within(summary).getByText("Full name is required.")).toBeInTheDocument();
    expect(within(summary).getByText("Email is required.")).toBeInTheDocument();
  });

  it("validates email and phone formats", () => {
    render(<ProfilePage />);
    openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Ada Lovelace" },
    });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "not-an-email" },
    });
    fireEvent.change(screen.getByLabelText(/mobile number/i), {
      target: { value: "abc" },
    });

    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    const summary = screen.getByRole("alert");
    expect(within(summary).getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(within(summary).getByText(/use 6.40 digits/i)).toBeInTheDocument();
  });

  it("discards edits when Cancel is used", () => {
    render(<ProfilePage />);
    openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Ada Lovelace" },
    });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    expect(screen.getByText("Your Name")).toBeInTheDocument();
    expect(screen.queryByText("Ada Lovelace")).not.toBeInTheDocument();
  });

  it("discards edits when Escape is pressed", () => {
    render(<ProfilePage />);
    openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Ada Lovelace" },
    });
    fireEvent.keyDown(getForm(), { key: "Escape" });

    expect(screen.getByText("Your Name")).toBeInTheDocument();
    expect(screen.queryByText("Ada Lovelace")).not.toBeInTheDocument();
  });

  it("updates the local preview and completion without claiming persistence", () => {
    render(<ProfilePage />);
    openEditor();

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Ada Lovelace" },
    });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "ada@example.test" },
    });

    expect(screen.getByRole("progressbar", { name: "Profile completion" })).toHaveAttribute(
      "aria-valuenow",
      "15",
    );

    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(screen.getByRole("heading", { name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.getByText("ada@example.test")).toBeInTheDocument();
    expect(screen.getByText(/not saved to an account/i)).toBeInTheDocument();
    expect(screen.getByText("11 fields still need attention.")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Profile completion" })).toHaveAttribute(
      "aria-valuenow",
      "15",
    );
  });

  it("does not expose sensitive identifiers or business data", () => {
    render(<ProfilePage />);

    expect(screen.queryByLabelText(/passport|national id/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/revenue|staff management/i)).not.toBeInTheDocument();
    expect(screen.getByText(/does not display other customers/i)).toBeInTheDocument();
  });
});
