import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Badge } from "./Badge";

describe("Badge", () => {
  it("renders status text inside a non-interactive span", () => {
    render(<Badge tone="warning">Unread</Badge>);

    const badge = screen.getByText("Unread");
    expect(badge.tagName).toBe("SPAN");
    expect(badge.className).toContain("inline-flex");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("includes tone styling and custom class names", () => {
    render(
      <Badge tone="success" className="custom-class">
        Read
      </Badge>,
    );

    const badge = screen.getByText("Read");
    expect(badge.className).toContain("emerald");
    expect(badge.className).toContain("custom-class");
  });
});
