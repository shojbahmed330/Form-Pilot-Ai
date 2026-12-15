import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuthProvider } from "../auth/AuthProvider";
import { PortalApp } from "./PortalApp";

const routes = [
  "/portal/access",
  "/portal/applications",
  "/portal/activity",
  "/portal/notifications",
  "/portal/settings",
  "/portal/support",
] as const;

describe("PortalApp accessibility landmarks", () => {
  it.each(routes)(
    "%s renders one h1, one main landmark, and a working skip link",
    async (pathname) => {
      render(
        <AuthProvider>
          <PortalApp pathname={pathname} />
        </AuthProvider>,
      );

      const heading = await screen.findByRole("heading", { level: 1 });
      expect(heading).toBeVisible();
      expect(document.querySelectorAll("h1")).toHaveLength(1);
      expect(document.querySelectorAll("main")).toHaveLength(1);
      expect(screen.getByRole("link", { name: "Skip to portal content" })).toHaveAttribute(
        "href",
        "#portal-main",
      );
      expect(document.getElementById("portal-main")).toHaveAttribute("tabindex", "-1");
    },
  );
});
