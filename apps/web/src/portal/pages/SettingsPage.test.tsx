import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { SettingsPage } from "./SettingsPage";

const requestAccountDeletion = vi.fn();

vi.mock("../api", () => ({
  requestAccountDeletion: (...args: unknown[]) => requestAccountDeletion(...args),
}));

const baseAuth: AuthContextValue = {
  configured: true,
  loading: false,
  status: "authenticated",
  error: null,
  session: null,
  user: null,
  role: "customer",
  signIn: async () => ({}),
  signUp: async () => ({}),
  signOut: async () => ({}),
  resetPassword: async () => ({}),
  updateEmail: async () => ({ message: "Check your inbox." }),
  updatePassword: async () => ({ message: "Your password has been updated." }),
  refreshSession: async () => ({}),
  retryInitialization: async () => {},
};

function renderPage(overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <SettingsPage />
    </AuthContext.Provider>,
  );
}

describe("SettingsPage", () => {
  it("validates and updates the account email", async () => {
    const updateEmail = vi.fn(async () => ({ message: "Check your inbox." }));
    renderPage({ updateEmail });

    fireEvent.change(screen.getByLabelText("New email"), { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Update email" }));
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(updateEmail).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("New email"), { target: { value: "NEW@Example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Update email" }));

    await waitFor(() => {
      expect(updateEmail).toHaveBeenCalledWith("new@example.com");
    });
    expect(await screen.findByText("Confirmation required")).toBeInTheDocument();
  });

  it("validates matching passwords and reports update success", async () => {
    const updatePassword = vi.fn(async () => ({ message: "Your password has been updated." }));
    renderPage({ updatePassword });

    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "password123" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "different123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(screen.getByText("Passwords do not match.")).toBeInTheDocument();
    expect(updatePassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(updatePassword).toHaveBeenCalledWith("password123");
    });
    expect(await screen.findByText("Password updated")).toBeInTheDocument();
  });

  it("disables security actions in preview mode and states deletion is not connected", () => {
    renderPage({ configured: false, status: "unauthenticated", role: null });

    expect(screen.getByText("Preview only")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update email" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Update password" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Request account deletion" })).toBeDisabled();
  });

  it("requires confirmation before requesting account deletion", async () => {
    requestAccountDeletion.mockResolvedValue({
      created: true,
      requestId: "req-1",
      deadlineAt: "2026-12-22T10:00:00.000Z",
    });
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Request account deletion" }));
    expect(requestAccountDeletion).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion request" }));

    await waitFor(() => expect(requestAccountDeletion).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Deletion request submitted")).toBeInTheDocument();
  });

  it("shows provider errors safely", async () => {
    const updateEmail = vi.fn(async () => ({ error: "That email address could not be used." }));
    renderPage({ updateEmail });

    fireEvent.change(screen.getByLabelText("New email"), { target: { value: "a@b.co" } });
    fireEvent.click(screen.getByRole("button", { name: "Update email" }));

    expect(await screen.findByText("Email not updated")).toBeInTheDocument();
    expect(screen.getByText("That email address could not be used.")).toBeInTheDocument();
  });
});
