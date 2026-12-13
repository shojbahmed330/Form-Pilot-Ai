import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue, type AuthResult } from "../../auth/context";
import { RegisterPage } from "./RegisterPage";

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

function renderRegister(overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <RegisterPage />
    </AuthContext.Provider>,
  );
}

function fillValidForm() {
  fireEvent.change(screen.getByLabelText("Full name"), {
    target: { value: "  Ada Lovelace  " },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "  ADA@Example.TEST " },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "SecurePass123" },
  });
  fireEvent.change(screen.getByLabelText("Confirm password"), {
    target: { value: "SecurePass123" },
  });
}

function submitForm() {
  fireEvent.click(screen.getByRole("button", { name: /create account/i }));
}

beforeEach(() => {
  window.history.replaceState({}, "", "/portal/register");
});

describe("RegisterPage", () => {
  it("renders the registration form", () => {
    renderRegister();

    expect(
      screen.getByRole("heading", { name: "Create your customer account" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Customer registration" })).toBeInTheDocument();
    expect(screen.getByLabelText("Full name")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("type", "email");
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText("Confirm password")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/portal/login");
  });

  it("rejects empty and whitespace-only required fields", () => {
    renderRegister();

    submitForm();

    const summary = screen.getByRole("alert");
    expect(summary).toHaveTextContent(/please review the highlighted fields/i);
    expect(within(summary).getByText("Full name is required.")).toBeInTheDocument();
    expect(within(summary).getByText("Email is required.")).toBeInTheDocument();
    expect(within(summary).getByText("Use at least 8 characters.")).toBeInTheDocument();
    expect(within(summary).getByText("Confirm your password.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "   " },
    });
    submitForm();

    expect(
      within(screen.getByRole("alert")).getByText("Full name is required."),
    ).toBeInTheDocument();
  });

  it("rejects invalid email, weak password, and mismatched confirmation", () => {
    renderRegister();

    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "Ada Lovelace" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "not-an-email" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "short" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "different" },
    });

    submitForm();

    const summary = screen.getByRole("alert");
    expect(within(summary).getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(within(summary).getByText("Use at least 8 characters.")).toBeInTheDocument();
    expect(within(summary).getByText("Passwords do not match.")).toBeInTheDocument();
  });

  it("submits normalized values and preserves the password exactly", async () => {
    const signUp = vi.fn().mockResolvedValue({});
    renderRegister({ signUp });

    fillValidForm();
    submitForm();

    await waitFor(() => {
      expect(signUp).toHaveBeenCalledWith({
        email: "ada@example.test",
        password: "SecurePass123",
        fullName: "Ada Lovelace",
      });
    });
    expect(screen.getByRole("heading", { name: "Opening your portal" })).toBeInTheDocument();
  });

  it("prevents duplicate submissions while a request is pending", async () => {
    let resolveSignUp: ((value: AuthResult) => void) | undefined;
    const signUp = vi.fn(
      () =>
        new Promise<AuthResult>((resolve) => {
          resolveSignUp = resolve;
        }),
    );
    renderRegister({ signUp });

    fillValidForm();
    const form = screen.getByRole("form", { name: "Customer registration" });
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(signUp).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /creating account/i })).toBeDisabled();
    });

    await act(async () => {
      resolveSignUp?.({});
    });
  });

  it("shows the loading state while submitting", async () => {
    const signUp = vi.fn(() => new Promise<AuthResult>(() => {}));
    renderRegister({ signUp });

    fillValidForm();
    submitForm();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /creating account/i })).toBeDisabled();
    });
    expect(screen.getByRole("form", { name: "Customer registration" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("shows registration errors safely and restores the form", async () => {
    const signUp = vi.fn().mockResolvedValue({
      error: "That email address could not be used. Check it and try again.",
    });
    renderRegister({ signUp });

    fillValidForm();
    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be used/i);
    expect(screen.getByRole("button", { name: /create account/i })).toBeEnabled();
  });

  it("shows the email-confirmation success state without claiming a session", async () => {
    const signUp = vi.fn().mockResolvedValue({
      message: "Check your inbox to confirm your email address, then sign in.",
      needsConfirmation: true,
    });
    renderRegister({ signUp });

    fillValidForm();
    submitForm();

    expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    expect(screen.getByText(/if that email address can be used/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /back to sign in/i })).toHaveAttribute(
      "href",
      "/portal/login",
    );
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("recovers from unexpected request errors", async () => {
    const signUp = vi.fn().mockRejectedValue(new Error("network down"));
    renderRegister({ signUp });

    fillValidForm();
    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't create your account/i);
    expect(screen.getByRole("button", { name: /create account/i })).toBeEnabled();
  });

  it("navigates only after an authenticated session is established", async () => {
    const signUp = vi.fn().mockResolvedValue({});
    const { rerender } = renderRegister({ signUp });

    fillValidForm();
    submitForm();
    await waitFor(() => {
      expect(signUp).toHaveBeenCalledTimes(1);
    });
    expect(window.location.pathname).toBe("/portal/register");

    rerender(
      <AuthContext.Provider
        value={{ ...baseAuth, session: sessionFor("ada@example.test"), status: "authenticated" }}
      >
        <RegisterPage />
      </AuthContext.Provider>,
    );

    await waitFor(() => {
      expect(window.location.pathname).toBe("/portal");
    });
  });

  it("prevents already authenticated customers from seeing the form", async () => {
    renderRegister({ session: sessionFor("ada@example.test"), status: "authenticated" });

    expect(screen.getByRole("heading", { name: "Opening your portal" })).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(window.location.pathname).toBe("/portal");
    });
  });

  it("waits for session initialization before showing the form", () => {
    renderRegister({ loading: true, status: "initializing" });

    expect(screen.getByRole("heading", { name: "Checking your session" })).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("shows a disabled preview when Supabase is not configured", () => {
    renderRegister({ configured: false });

    expect(screen.getByText("Preview only")).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Customer registration" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create account/i })).toBeDisabled();
  });
});
