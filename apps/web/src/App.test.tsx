import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";

describe("App", () => {
  it("renders the Gate 1 foundation shell", () => {
    render(<App />);

    expect(screen.getByRole("heading", { name: /FormPilot AI/i })).toBeInTheDocument();
    expect(screen.getByText(/Repository & toolchain foundation/i)).toBeInTheDocument();
    expect(screen.getByText("Web shell")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText(/Gate 1 only/i)).toBeInTheDocument();
  });

  it("does not expose product or authorization UI", () => {
    render(<App />);

    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /submit/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/customer dashboard/i)).not.toBeInTheDocument();
  });

  it("renders the staff and customer portal placeholders", () => {
    const { rerender } = render(<App pathname="/app" />);
    expect(
      screen.getByRole("heading", { name: /staff application placeholder/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/not implemented in Gate 1/i)).toBeInTheDocument();

    rerender(<App pathname="/portal" />);
    expect(
      screen.getByRole("heading", { name: /customer portal placeholder/i }),
    ).toBeInTheDocument();
  });

  it("renders the health status", () => {
    render(<App pathname="/health" />);
    expect(screen.getByRole("heading", { name: "ok" })).toBeInTheDocument();
  });
});
