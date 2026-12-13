import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import { AuthContext, type AuthContextValue, type AuthResult } from "../../auth/context";
import { PortalHeader } from "./PortalHeader";

const baseAuth: AuthContextValue = {
  configured: true,
  loading: false,
  status: "authenticated",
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

function userFor(): User {
  return {
    id: "customer-1",
    email: "ada@example.test",
    user_metadata: { full_name: "Ada Lovelace" },
  } as unknown as User;
}

function renderHeader(overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <PortalHeader pathname="/portal" onOpenNavigation={() => {}} />
    </AuthContext.Provider>,
  );
}

function openAccountMenu() {
  const summary = document.querySelector("summary");

  if (summary === null) {
    throw new Error("Account menu summary was not found.");
  }

  fireEvent.click(summary);
}

beforeEach(() => {
  window.history.replaceState({}, "", "/portal");
});

describe("PortalHeader logout", () => {
  it("shows the authenticated customer identity and logout action", () => {
    renderHeader({ user: userFor() });
    openAccountMenu();

    expect(screen.getAllByText("Ada Lovelace").length).toBeGreaterThan(0);
    expect(screen.getByText("ada@example.test")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign out/i })).toBeInTheDocument();
  });

  it("signs out, shows a pending state, and navigates to login", async () => {
    let resolveSignOut: ((value: AuthResult) => void) | undefined;
    const signOut = vi.fn(
      () =>
        new Promise<AuthResult>((resolve) => {
          resolveSignOut = resolve;
        }),
    );
    renderHeader({ user: userFor(), signOut });
    openAccountMenu();

    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));

    expect(screen.getByRole("button", { name: /signing out/i })).toBeDisabled();
    expect(signOut).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSignOut?.({});
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe("/portal/login");
    });
  });

  it("prevents duplicate logout requests", () => {
    const signOut = vi.fn(() => new Promise<AuthResult>(() => {}));
    renderHeader({ user: userFor(), signOut });
    openAccountMenu();

    const button = screen.getByRole("button", { name: /sign out/i });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("shows a safe error when logout fails and does not navigate", async () => {
    const signOut = vi.fn().mockResolvedValue({ error: "We could not sign you out." });
    renderHeader({ user: userFor(), signOut });
    openAccountMenu();

    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not sign you out/i);
    expect(window.location.pathname).toBe("/portal");
    expect(screen.getByRole("button", { name: /sign out/i })).toBeEnabled();
  });

  it("handles unexpected logout exceptions safely", async () => {
    const signOut = vi.fn().mockRejectedValue(new Error("network down"));
    renderHeader({ user: userFor(), signOut });
    openAccountMenu();

    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't sign you out/i);
    expect(window.location.pathname).toBe("/portal");
  });

  it("preserves the unconfigured development preview menu", () => {
    renderHeader({ configured: false, status: "unauthenticated", user: null });
    openAccountMenu();

    expect(screen.getByText("Preview mode")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^sign in$/i })).toHaveAttribute(
      "href",
      "/portal/login",
    );
    expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();
  });
});
