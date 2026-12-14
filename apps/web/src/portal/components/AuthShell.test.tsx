import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuthShell } from "./AuthShell";

describe("AuthShell", () => {
  it("provides a skip link to the account form and one desktop/mobile h1 path", () => {
    render(
      <AuthShell title="Welcome back" subtitle="Sign in" footer={<p>Footer</p>}>
        <form aria-label="Login form">
          <button type="submit">Sign in</button>
        </form>
      </AuthShell>,
    );

    expect(screen.getByRole("link", { name: "Skip to account form" })).toHaveAttribute(
      "href",
      "#app-main",
    );
    expect(screen.getByRole("main")).toHaveAttribute("id", "app-main");
    expect(
      screen.getByRole("heading", { level: 1, name: "FormPilot AI customer portal" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Welcome back" })).toBeInTheDocument();
  });
});
