import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue, type AuthResult } from "../../auth/context";
import { ForgotPasswordPage } from "./ForgotPasswordPage";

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

function renderForgot(overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <ForgotPasswordPage />
    </AuthContext.Provider>,
  );
}

function submitRequest() {
  fireEvent.click(screen.getByRole("button", { name: /send reset link/i }));
}

beforeEach(() => {
  window.history.replaceState({}, "", "/portal/forgot-password");
});

describe("ForgotPasswordPage", () => {
  it("renders the reset request form and login link", () => {
    renderForgot();

    expect(screen.getByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Password reset request" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("type", "email");
    expect(screen.getByRole("link", { name: /back to sign in/i })).toHaveAttribute(
      "href",
      "/portal/login",
    );
  });

  it("rejects empty and invalid email addresses", () => {
    const resetPassword = vi.fn().mockResolvedValue({});
    renderForgot({ resetPassword });

    submitRequest();

    expect(screen.getByText("Email is required.")).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "not-an-email" },
    });
    submitRequest();

    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("normalizes the email before requesting a reset link", async () => {
    const resetPassword = vi.fn().mockResolvedValue({});
    renderForgot({ resetPassword });

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "  ADA@Example.TEST " },
    });
    submitRequest();

    await waitFor(() => {
      expect(resetPassword).toHaveBeenCalledWith("ada@example.test");
    });
  });

  it("shows a generic confirmation without revealing account existence", async () => {
    const resetPassword = vi.fn().mockResolvedValue({});
    renderForgot({ resetPassword });

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.test" },
    });
    submitRequest();

    expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    expect(screen.getByText(/if an account exists for this email/i)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /back to sign in/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("allows the customer to try a different email", async () => {
    const resetPassword = vi.fn().mockResolvedValue({});
    renderForgot({ resetPassword });

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.test" },
    });
    submitRequest();
    await screen.findByRole("heading", { name: "Check your inbox" });

    fireEvent.click(screen.getByRole("button", { name: /use a different email/i }));

    expect(screen.getByRole("form", { name: "Password reset request" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue("");
  });

  it("shows provider errors safely", async () => {
    const resetPassword = vi
      .fn()
      .mockResolvedValue({ error: "Too many attempts. Please wait and try again." });
    renderForgot({ resetPassword });

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.test" },
    });
    submitRequest();

    expect(await screen.findByRole("alert")).toHaveTextContent(/too many attempts/i);
    expect(screen.queryByRole("heading", { name: "Check your inbox" })).not.toBeInTheDocument();
  });

  it("recovers from unexpected request errors", async () => {
    const resetPassword = vi.fn().mockRejectedValue(new Error("network down"));
    renderForgot({ resetPassword });

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.test" },
    });
    submitRequest();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't send the reset email/i);
    expect(screen.getByRole("button", { name: /send reset link/i })).toBeEnabled();
  });

  it("shows the loading state and prevents duplicate requests", async () => {
    let resolveReset: ((value: AuthResult) => void) | undefined;
    const resetPassword = vi.fn(
      () =>
        new Promise<AuthResult>((resolve) => {
          resolveReset = resolve;
        }),
    );
    renderForgot({ resetPassword });

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.test" },
    });
    const form = screen.getByRole("form", { name: "Password reset request" });
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(resetPassword).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /sending reset link/i })).toBeDisabled();
    expect(form).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      resolveReset?.({});
    });
  });

  it("shows a disabled preview when Supabase is not configured", () => {
    renderForgot({ configured: false });

    expect(screen.getByText("Preview only")).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Password reset request" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /send reset link/i })).toBeDisabled();
  });
});
