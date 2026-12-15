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

  it("provides a skip link to the foundation main landmark", () => {
    renderApp();

    expect(screen.getByRole("link", { name: "Skip to foundation content" })).toHaveAttribute(
      "href",
      "#app-main",
    );
    expect(document.getElementById("app-main")).toHaveAttribute("tabindex", "-1");
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(document.querySelectorAll("h1")).toHaveLength(1);
  });

  it("guards the staff placeholder and renders the customer portal shell", async () => {
    const { rerender } = renderApp({ pathname: "/app" });
    expect(
      screen.getByRole("heading", { name: /staff authentication is not configured/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/staff application placeholder/i)).not.toBeInTheDocument();

    rerender(
      <AuthProvider>
        <App pathname="/portal" />
      </AuthProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Overview", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /customer portal/i })).toBeInTheDocument();
    expect(screen.getAllByText(/Preview mode/i).length).toBeGreaterThan(0);
  });

  it("renders the public registration page", async () => {
    renderApp({ pathname: "/portal/register" });

    expect(
      await screen.findByRole("heading", { name: "Create your customer account" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Full name")).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
  });

  it("renders the public sign-in page", async () => {
    renderApp({ pathname: "/portal/login" });

    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
  });

  it("renders the public password recovery request page", async () => {
    renderApp({ pathname: "/portal/forgot-password" });

    expect(await screen.findByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByText("Preview only")).toBeInTheDocument();
  });

  it("renders the reset page with an unavailable link when no session exists", async () => {
    renderApp({ pathname: "/portal/reset-password" });

    expect(
      await screen.findByRole("heading", { name: "Password reset unavailable" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /request a reset link/i })).toHaveAttribute(
      "href",
      "/portal/forgot-password",
    );
  });

  it("renders a global not-found page for unknown routes", async () => {
    renderApp({ pathname: "/does-not-exist" });

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(document.title).toBe("Page not found | FormPilot AI");
  });

  it("sets route metadata for direct URL navigation", async () => {
    renderApp({ pathname: "/portal/documents" });

    expect(
      await screen.findByRole("heading", { name: "My Documents", level: 1 }),
    ).toBeInTheDocument();
    expect(document.title).toBe("My Documents | FormPilot AI");
    expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
      "Customer document vault metadata.",
    );
  });

  it("renders the health status", () => {
    renderApp({ pathname: "/health" });
    expect(screen.getByRole("heading", { name: "ok" })).toBeInTheDocument();
  });
});
