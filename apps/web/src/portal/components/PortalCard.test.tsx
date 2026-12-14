import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PortalCard } from "./PortalCard";

describe("PortalCard", () => {
  it("labels a titled card section with its heading", () => {
    render(
      <PortalCard title="Recent activity" description="Preview">
        <p>Card content</p>
      </PortalCard>,
    );

    const heading = screen.getByRole("heading", { name: "Recent activity" });
    const region = screen.getByRole("region", { name: "Recent activity" });

    expect(region).toHaveAttribute("aria-labelledby", heading.id);
  });

  it("renders an untitled card without an empty labelled section", () => {
    const { container } = render(
      <PortalCard>
        <p>Untitled content</p>
      </PortalCard>,
    );

    expect(container.querySelector("section")?.hasAttribute("aria-labelledby")).toBe(false);
  });
});
