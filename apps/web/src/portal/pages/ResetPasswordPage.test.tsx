import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue, type AuthResult } from "../../auth/context";
import { ResetPasswordPage } from "./ResetPasswordPage";

const baseAuth: AuthContextValue = {
  configured: true,
  loading: false,
  status: "unauthenticated",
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

function recoveryAuth(overrides: Partial<AuthContextValue> = {}): Partial<AuthContextValue> {
  return {
    session: sessionFor("ada@example.test"),
    user: sessionFor("ada@example.test").user,
    status: "authenticated",
    ...overrides,
  };
}

function renderReset(overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <ResetPasswordPage />
    </AuthContext.Provider>,
  );
}

function fillPasswords(password: string, confirmation = password) {
  fireEvent.change(screen.getByLabelText("New password"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: confirmation },
  });
}

function submitReset() {
  fireEvent.click(screen.getByRole("button", { name: /update password/i }));
}

beforeEach(() => {
  window.history.replaceState({}, "", "/portal/reset-password");
});

describe("ResetPasswordPage", () => {
  it("shows a recovery-session checking state", () => {
    renderReset({ loading: true, status: "initializing" });

    expect(
      screen.getByRole("heading", { name: "Checking your recovery link" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("shows a recoverable recovery-session error", () => {
    const retryInitialization = vi.fn(async () => {});
    renderReset({
      status: "error",
      error: "We could not verify your session.",
      retryInitialization,
    });

    expect(
      screen.getByRole("heading", { name: "We couldn't verify your recovery link" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(retryInitialization).toHaveBeenCalledTimes(1);
  });

  it("shows an unavailable state when Supabase is not configured", () => {
    renderReset({ configured: false });

    expect(screen.getByRole("heading", { name: "Password reset unavailable" })).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /request a reset link/i })).toHaveAttribute(
      "href",
      "/portal/forgot-password",
    );
  });

  it("shows an invalid-link state when no recovery session exists", () => {
    renderReset();

    expect(screen.getByRole("heading", { name: "Reset link unavailable" })).toBeInTheDocument();
    expect(screen.getByText(/invalid, expired, or missing/i)).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /request a new reset link/i })).toHaveAttribute(
      "href",
      "/portal/forgot-password",
    );
  });

  it("renders the password form for a valid recovery session", () => {
    renderReset(recoveryAuth());

    expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Password reset" })).toBeInTheDocument();
    expect(screen.getByLabelText("New password")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText("Confirm new password")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /request another/i })).toHaveAttribute(
      "href",
      "/portal/forgot-password",
    );
  });

  it("validates empty, short, and mismatched passwords", () => {
    renderReset(recoveryAuth());

    submitReset();
    const emptySummary = screen.getByRole("alert");
    expect(within(emptySummary).getByText("Password is required.")).toBeInTheDocument();
    expect(within(emptySummary).getByText("Confirm your password.")).toBeInTheDocument();

    fillPasswords("short");
    submitReset();
    expect(
      within(screen.getByRole("alert")).getByText("Use at least 8 characters."),
    ).toBeInTheDocument();

    fillPasswords("SecretPass123", "DifferentPass123");
    submitReset();
    expect(
      within(screen.getByRole("alert")).getByText("Passwords do not match."),
    ).toBeInTheDocument();
  });

  it("updates the password without trimming or transforming it", async () => {
    const updatePassword = vi.fn().mockResolvedValue({});
    renderReset(recoveryAuth({ updatePassword }));

    fillPasswords(" SecretPass123 ");
    submitReset();

    await waitFor(() => {
      expect(updatePassword).toHaveBeenCalledWith(" SecretPass123 ");
    });
  });

  it("shows loading and prevents duplicate password updates", async () => {
    let resolveUpdate: ((value: AuthResult) => void) | undefined;
    const updatePassword = vi.fn(
      () =>
        new Promise<AuthResult>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    renderReset(recoveryAuth({ updatePassword }));

    fillPasswords("SecretPass123");
    const form = screen.getByRole("form", { name: "Password reset" });
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(updatePassword).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /updating password/i })).toBeDisabled();
    expect(form).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      resolveUpdate?.({});
    });
  });

  it("shows the success state after a confirmed update", async () => {
    const updatePassword = vi
      .fn()
      .mockResolvedValue({ message: "Your password has been updated." });
    renderReset(recoveryAuth({ updatePassword }));

    fillPasswords("SecretPass123");
    submitReset();

    expect(await screen.findByRole("heading", { name: "Password updated" })).toBeInTheDocument();
    expect(screen.getByText(/your password has been updated/i)).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /continue to portal/i })).toHaveAttribute(
      "href",
      "/portal",
    );
    expect(screen.getAllByRole("link", { name: /return to sign in/i }).length).toBeGreaterThan(0);
  });

  it("shows update errors safely and keeps the form", async () => {
    const updatePassword = vi
      .fn()
      .mockResolvedValue({ error: "Password must meet the account security requirements." });
    renderReset(recoveryAuth({ updatePassword }));

    fillPasswords("SecretPass123");
    submitReset();

    expect(await screen.findByRole("alert")).toHaveTextContent(/password must meet/i);
    expect(screen.getByRole("form", { name: "Password reset" })).toBeInTheDocument();
  });

  it("recovers from unexpected update errors", async () => {
    const updatePassword = vi.fn().mockRejectedValue(new Error("network down"));
    renderReset(recoveryAuth({ updatePassword }));

    fillPasswords("SecretPass123");
    submitReset();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't update your password/i);
    expect(screen.getByRole("button", { name: /update password/i })).toBeEnabled();
  });

  it("removes the form if the recovery session is lost", () => {
    const { rerender } = renderReset(recoveryAuth());
    expect(screen.getByRole("form", { name: "Password reset" })).toBeInTheDocument();

    rerender(
      <AuthContext.Provider value={{ ...baseAuth, status: "unauthenticated" }}>
        <ResetPasswordPage />
      </AuthContext.Provider>,
    );

    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reset link unavailable" })).toBeInTheDocument();
  });
});
