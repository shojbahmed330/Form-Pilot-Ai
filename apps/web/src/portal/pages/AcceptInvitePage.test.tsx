import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AcceptInvitePage } from "./AcceptInvitePage";

const inspectStaffInvitation = vi.fn();
const acceptStaffInvitationWithNewAccount = vi.fn();

vi.mock("../accept-invite-api", () => ({
  inspectStaffInvitation: (...args: unknown[]) => inspectStaffInvitation(...args),
  acceptStaffInvitationWithNewAccount: (...args: unknown[]) =>
    acceptStaffInvitationWithNewAccount(...args),
  InviteOnboardingError: class InviteOnboardingError extends Error {
    readonly status: number;
    constructor(message: string, status: number) {
      super(message);
      this.name = "InviteOnboardingError";
      this.status = status;
    }
  },
}));

import { InviteOnboardingError } from "../accept-invite-api";

const token = "c".repeat(64);
const invitation = {
  email: "new.owner@example.test",
  role: "owner",
  organizationName: "Sold Shop",
  expiresAt: "2027-01-05T10:00:00.000Z",
};

beforeEach(() => {
  inspectStaffInvitation.mockReset();
  acceptStaffInvitationWithNewAccount.mockReset();
});

describe("AcceptInvitePage", () => {
  it("inspects the invitation and creates a new staff account with a password", async () => {
    inspectStaffInvitation.mockResolvedValue(invitation);
    acceptStaffInvitationWithNewAccount.mockResolvedValue({
      email: invitation.email,
      organizationId: "22222222-2222-4222-8222-222222222222",
      organizationName: invitation.organizationName,
      role: invitation.role,
    });

    render(<AcceptInvitePage token={token} />);

    expect(await screen.findByText("Sold Shop invited you to join as owner.")).toBeInTheDocument();
    expect(screen.getByText("new.owner@example.test")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Shop Owner" } });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Synthetic-Password-123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "Synthetic-Password-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account & join" }));

    await waitFor(() =>
      expect(acceptStaffInvitationWithNewAccount).toHaveBeenCalledWith({
        token,
        fullName: "New Shop Owner",
        password: "Synthetic-Password-123",
      }),
    );
    expect(await screen.findByText("Your staff account is ready")).toBeInTheDocument();
    expect(screen.getByText("Invitation accepted")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in to staff workspace" })).toHaveAttribute(
      "href",
      "/portal/login?returnTo=/app",
    );
  });

  it("shows invalid-link state when the invitation cannot be verified", async () => {
    inspectStaffInvitation.mockRejectedValue(
      new InviteOnboardingError("This invitation was already accepted.", 409),
    );

    render(<AcceptInvitePage token={token} />);

    expect(await screen.findByText("Invitation link could not be used")).toBeInTheDocument();
    expect(screen.getByText("This invitation was already accepted.")).toBeInTheDocument();
  });

  it("fails before calling inspect when the link has no token", () => {
    render(<AcceptInvitePage token="" />);

    expect(screen.getByText("Invitation link could not be used")).toBeInTheDocument();
    expect(screen.getByText(/This invitation link is missing its token/)).toBeInTheDocument();
    expect(inspectStaffInvitation).not.toHaveBeenCalled();
  });

  it("guides an existing account to sign in instead of creating a duplicate account", async () => {
    inspectStaffInvitation.mockResolvedValue(invitation);
    acceptStaffInvitationWithNewAccount.mockRejectedValue(
      new InviteOnboardingError(
        "An account with this email already exists. Sign in with that account and accept the invitation from the staff workspace.",
        409,
      ),
    );

    render(<AcceptInvitePage token={token} />);

    await screen.findByText("Sold Shop invited you to join as owner.");
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Existing Owner" } });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Synthetic-Password-123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "Synthetic-Password-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account & join" }));

    expect(await screen.findByText("This email already has an account")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute(
      "href",
      "/portal/login?returnTo=/app",
    );
  });

  it("validates the form before submitting", async () => {
    inspectStaffInvitation.mockResolvedValue(invitation);
    render(<AcceptInvitePage token={token} />);

    await screen.findByText("Sold Shop invited you to join as owner.");
    fireEvent.click(screen.getByRole("button", { name: "Create account & join" }));

    expect(screen.getByText("Full name is required.")).toBeInTheDocument();
    expect(screen.getByText("Confirm your password.")).toBeInTheDocument();
    expect(acceptStaffInvitationWithNewAccount).not.toHaveBeenCalled();
  });
});
