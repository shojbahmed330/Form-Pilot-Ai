import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue, type AuthResult } from "../../auth/context";
import { LoginPage } from "./LoginPage";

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

function renderLogin(overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <LoginPage />
    </AuthContext.Provider>,
  );
}

function fillValidForm() {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "  ADA@Example.TEST " },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "SecretPass123" },
  });
}

function submitForm() {
  fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
}

beforeEach(() => {
  window.history.replaceState({}, "", "/portal/login");
});

describe("LoginPage", () => {
  it("renders the login form and public links", () => {
    renderLogin();

    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Customer login" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("type", "email");
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByRole("link", { name: /create an account/i })).toHaveAttribute(
      "href",
      "/portal/register",
    );
    expect(screen.getByRole("link", { name: /forgot your password/i })).toHaveAttribute(
      "href",
      "/portal/forgot-password",
    );
  });

  it("rejects empty and invalid credentials before submitting", () => {
    const signIn = vi.fn().mockResolvedValue({});
    renderLogin({ signIn });

    submitForm();

    const summary = screen.getByRole("alert");
    expect(summary).toHaveTextContent(/please review the highlighted fields/i);
    expect(within(summary).getByText("Email is required.")).toBeInTheDocument();
    expect(within(summary).getByText("Password is required.")).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "not-an-email" },
    });
    submitForm();

    expect(
      within(screen.getByRole("alert")).getByText("Enter a valid email address."),
    ).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("normalizes email and preserves the password exactly", async () => {
    const signIn = vi.fn().mockResolvedValue({});
    renderLogin({ signIn });

    fillValidForm();
    submitForm();

    await waitFor(() => {
      expect(signIn).toHaveBeenCalledWith("ada@example.test", "SecretPass123");
    });
    expect(screen.getByRole("heading", { name: "Opening your portal" })).toBeInTheDocument();
  });

  it("prevents duplicate submissions while a request is pending", async () => {
    let resolveSignIn: ((value: AuthResult) => void) | undefined;
    const signIn = vi.fn(
      () =>
        new Promise<AuthResult>((resolve) => {
          resolveSignIn = resolve;
        }),
    );
    renderLogin({ signIn });

    fillValidForm();
    const form = screen.getByRole("form", { name: "Customer login" });
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(signIn).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /signing in/i })).toBeDisabled();
    });

    await act(async () => {
      resolveSignIn?.({});
    });
  });

  it("shows the loading state while signing in", async () => {
    const signIn = vi.fn(() => new Promise<AuthResult>(() => {}));
    renderLogin({ signIn });

    fillValidForm();
    submitForm();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /signing in/i })).toBeDisabled();
    });
    expect(screen.getByRole("form", { name: "Customer login" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("shows authentication errors safely and restores the form", async () => {
    const signIn = vi.fn().mockResolvedValue({ error: "Email or password is incorrect." });
    renderLogin({ signIn });

    fillValidForm();
    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent(/email or password is incorrect/i);
    expect(screen.getByRole("button", { name: /^sign in$/i })).toBeEnabled();
  });

  it("recovers from unexpected request errors", async () => {
    const signIn = vi.fn().mockRejectedValue(new Error("network down"));
    renderLogin({ signIn });

    fillValidForm();
    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't sign you in/i);
    expect(screen.getByRole("button", { name: /^sign in$/i })).toBeEnabled();
  });

  it("shows a session initialization error with retry", () => {
    const retryInitialization = vi.fn(async () => {});
    renderLogin({
      status: "error",
      error: "We could not verify your session.",
      retryInitialization,
    });

    expect(
      screen.getByRole("heading", { name: /couldn't verify your session/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(retryInitialization).toHaveBeenCalledTimes(1);
  });

  it("waits for session initialization before showing the form", () => {
    renderLogin({ loading: true, status: "initializing" });

    expect(screen.getByRole("heading", { name: "Checking your session" })).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("redirects an already authenticated customer", async () => {
    renderLogin({ session: sessionFor("ada@example.test"), status: "authenticated" });

    expect(screen.getByRole("heading", { name: "Opening your portal" })).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(window.location.pathname).toBe("/portal");
    });
  });

  it("shows a disabled preview when Supabase is not configured", () => {
    renderLogin({ configured: false });

    expect(screen.getByText("Preview only")).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Customer login" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^sign in$/i })).toBeDisabled();
  });

  it("navigates to a valid returnTo only after authentication", async () => {
    window.history.replaceState({}, "", "/portal/login?returnTo=%2Fportal%2Fprofile");
    const signIn = vi.fn().mockResolvedValue({});
    const { rerender } = renderLogin({ signIn });

    fillValidForm();
    submitForm();
    await waitFor(() => {
      expect(signIn).toHaveBeenCalledTimes(1);
    });
    expect(window.location.pathname).toBe("/portal/login");

    rerender(
      <AuthContext.Provider
        value={{ ...baseAuth, session: sessionFor("ada@example.test"), status: "authenticated" }}
      >
        <LoginPage />
      </AuthContext.Provider>,
    );

    await waitFor(() => {
      expect(window.location.pathname).toBe("/portal/profile");
    });
  });

  it("defaults to the portal when returnTo is missing", async () => {
    renderLogin({ session: sessionFor("ada@example.test"), status: "authenticated" });

    await waitFor(() => {
      expect(window.location.pathname).toBe("/portal");
    });
  });

  it("rejects an external returnTo and falls back to the portal", async () => {
    window.history.replaceState(
      {},
      "",
      "/portal/login?returnTo=https%3A%2F%2Fevil.example%2Fportal",
    );
    renderLogin({ session: sessionFor("ada@example.test"), status: "authenticated" });

    await waitFor(() => {
      expect(window.location.pathname).toBe("/portal");
    });
  });
});
