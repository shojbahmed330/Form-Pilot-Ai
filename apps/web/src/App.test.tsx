import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";
import { AuthProvider } from "./auth/AuthProvider";

function renderApp(props: { pathname?: string } = {}) {
  return render(
    <AuthProvider>
      <App {...props} />
    </AuthProvider>,
  );
}

describe("App", () => {
  it("renders the Gate 1 foundation shell", () => {
    renderApp();

    expect(screen.getByRole("heading", { name: /FormPilot AI/i })).toBeInTheDocument();
    expect(screen.getByText(/Repository & toolchain foundation/i)).toBeInTheDocument();
    expect(screen.getByText("Web shell")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText(/Gate 1 only/i)).toBeInTheDocument();
  });

  it("does not expose product or authorization UI", () => {
    renderApp();

    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /submit/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/customer dashboard/i)).not.toBeInTheDocument();
  });

  it("renders the staff placeholder and the customer portal shell", async () => {
    const { rerender } = renderApp({ pathname: "/app" });
    expect(
      screen.getByRole("heading", { name: /staff application placeholder/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/not implemented in Gate 1/i)).toBeInTheDocument();

    rerender(
      <AuthProvider>
        <App pathname="/portal" />
      </AuthProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Overview", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /customer portal/i })).toBeInTheDocument();
    expect(screen.getAllByText(/Preview mode/i).length).toBeGreaterThan(0);
  });

  it("renders the public registration page", () => {
    renderApp({ pathname: "/portal/register" });

    expect(
      screen.getByRole("heading", { name: "Create your customer account" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Full name")).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
  });

  it("renders the public sign-in page", () => {
    renderApp({ pathname: "/portal/login" });

    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
  });

  it("renders the public password recovery request page", () => {
    renderApp({ pathname: "/portal/forgot-password" });

    expect(screen.getByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
  });

  it("renders the reset page with an unavailable link when no session exists", () => {
    renderApp({ pathname: "/portal/reset-password" });

    expect(screen.getByRole("heading", { name: "Password reset unavailable" })).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /request a reset link/i })).toHaveAttribute(
      "href",
      "/portal/forgot-password",
    );
  });

  it("renders the health status", () => {
    renderApp({ pathname: "/health" });
    expect(screen.getByRole("heading", { name: "ok" })).toBeInTheDocument();
  });
});
