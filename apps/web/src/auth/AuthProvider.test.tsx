import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { AuthProvider } from "./AuthProvider";
import { useAuth } from "./context";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
  signOut: vi.fn(),
  refreshSession: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: mocks.onAuthStateChange,
      signOut: mocks.signOut,
      refreshSession: mocks.refreshSession,
      signInWithPassword: mocks.signInWithPassword,
      signUp: mocks.signUp,
      resetPasswordForEmail: mocks.resetPasswordForEmail,
      updateUser: mocks.updateUser,
    },
  },
}));

let authCallback: ((event: string, session: Session | null) => void) | null = null;

function sessionFor(email: string): Session {
  return {
    access_token: "test-access-token",
    refresh_token: "test-refresh-token",
    expires_in: 3600,
    token_type: "bearer",
    user: { id: "customer-1", email },
  } as unknown as Session;
}

function AuthProbe() {
  const auth = useAuth();

  return (
    <div>
      <span data-testid="status">{auth.status}</span>
      <span data-testid="email">{auth.user?.email ?? "none"}</span>
      <span data-testid="error">{auth.error ?? "none"}</span>
      <button type="button" onClick={() => void auth.retryInitialization()}>
        Retry
      </button>
      <button type="button" onClick={() => void auth.signOut()}>
        Sign out
      </button>
      <button type="button" onClick={() => void auth.refreshSession()}>
        Refresh session
      </button>
      <button
        type="button"
        onClick={() =>
          void auth.signUp({
            email: "new@example.test",
            password: "SecurePass123",
            fullName: "New Customer",
          })
        }
      >
        Sign up
      </button>
      <button type="button" onClick={() => void auth.signIn("ada@example.test", "SecretPass123")}>
        Sign in
      </button>
      <button type="button" onClick={() => void auth.resetPassword("ada@example.test")}>
        Reset password
      </button>
    </div>
  );
}

function renderAuth() {
  return render(
    <AuthProvider>
      <AuthProbe />
    </AuthProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authCallback = null;

  mocks.onAuthStateChange.mockImplementation(
    (callback: (event: string, session: Session | null) => void) => {
      authCallback = callback;
      return { data: { subscription: { unsubscribe: mocks.unsubscribe } } };
    },
  );
  mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
});

describe("AuthProvider", () => {
  it("initializes without a session", async () => {
    renderAuth();

    expect(screen.getByTestId("status")).toHaveTextContent("initializing");

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });
    expect(screen.getByTestId("email")).toHaveTextContent("none");
    expect(mocks.getSession).toHaveBeenCalledTimes(1);
  });

  it("restores an existing session", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: sessionFor("ada@example.test") },
      error: null,
    });

    renderAuth();

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });
    expect(screen.getByTestId("email")).toHaveTextContent("ada@example.test");
  });

  it("tracks sign-in, token refresh, user update, and sign-out events", async () => {
    renderAuth();
    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });

    act(() => {
      authCallback?.("SIGNED_IN", sessionFor("ada@example.test"));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("authenticated");

    act(() => {
      authCallback?.("TOKEN_REFRESHED", sessionFor("refreshed@example.test"));
    });
    expect(screen.getByTestId("email")).toHaveTextContent("refreshed@example.test");

    act(() => {
      authCallback?.("USER_UPDATED", sessionFor("updated@example.test"));
    });
    expect(screen.getByTestId("email")).toHaveTextContent("updated@example.test");

    act(() => {
      authCallback?.("PASSWORD_RECOVERY", sessionFor("recovery@example.test"));
    });
    expect(screen.getByTestId("email")).toHaveTextContent("recovery@example.test");

    act(() => {
      authCallback?.("SIGNED_OUT", null);
    });
    expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    expect(screen.getByTestId("email")).toHaveTextContent("none");
  });

  it("unsubscribes from auth events on unmount", async () => {
    const { unmount } = renderAuth();
    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });

    unmount();

    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("shows a recoverable error and retries initialization", async () => {
    mocks.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: { message: "network failure" },
    });

    renderAuth();

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("error");
    });
    expect(screen.getByTestId("error")).toHaveTextContent(/could not reach/i);

    mocks.getSession.mockResolvedValueOnce({
      data: { session: sessionFor("ada@example.test") },
      error: null,
    });

    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });
    expect(screen.getByTestId("email")).toHaveTextContent("ada@example.test");
  });

  it("signs out through Supabase and clears the session", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: sessionFor("ada@example.test") },
      error: null,
    });
    mocks.signOut.mockResolvedValue({ error: null });

    renderAuth();
    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });

    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
  });

  it("refreshes the session and applies the returned session", async () => {
    renderAuth();
    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });

    mocks.refreshSession.mockResolvedValue({
      data: { session: sessionFor("refreshed@example.test") },
      error: null,
    });

    fireEvent.click(screen.getByRole("button", { name: /refresh session/i }));

    await waitFor(() => {
      expect(screen.getByTestId("email")).toHaveTextContent("refreshed@example.test");
    });
  });

  it("applies an immediate session returned by sign-up", async () => {
    renderAuth();
    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });

    mocks.signUp.mockResolvedValue({
      data: { session: sessionFor("new@example.test") },
      error: null,
    });

    fireEvent.click(screen.getByRole("button", { name: /sign up/i }));

    await waitFor(() => {
      expect(screen.getByTestId("email")).toHaveTextContent("new@example.test");
    });
  });

  it("applies an immediate session returned by sign-in", async () => {
    renderAuth();
    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });

    mocks.signInWithPassword.mockResolvedValue({
      data: { session: sessionFor("ada@example.test") },
      error: null,
    });

    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));

    await waitFor(() => {
      expect(screen.getByTestId("email")).toHaveTextContent("ada@example.test");
    });
  });

  it("requests a password reset with the dedicated recovery route", async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ error: null });
    renderAuth();

    fireEvent.click(screen.getByRole("button", { name: /reset password/i }));

    await waitFor(() => {
      expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith("ada@example.test", {
        redirectTo: `${window.location.origin}/portal/reset-password`,
      });
    });
  });

  it("ignores a stale initial session result after an auth event", async () => {
    let resolveInitialSession: ((value: unknown) => void) | undefined;

    mocks.getSession.mockReturnValue(
      new Promise((resolve) => {
        resolveInitialSession = resolve;
      }),
    );

    renderAuth();
    await waitFor(() => {
      expect(authCallback).not.toBeNull();
    });

    act(() => {
      authCallback?.("INITIAL_SESSION", sessionFor("ada@example.test"));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("authenticated");

    act(() => {
      resolveInitialSession?.({ data: { session: null }, error: null });
    });

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });
    expect(screen.getByTestId("email")).toHaveTextContent("ada@example.test");
  });

  it("throws a clear error when useAuth is used outside the provider", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<AuthProbe />)).toThrow("useAuth must be used inside AuthProvider.");

    errorSpy.mockRestore();
  });
});
