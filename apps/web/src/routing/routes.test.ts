import { describe, expect, it } from "vitest";
import { matchRoute, normalizePathname, publicPortalPaths } from "./routes";

describe("route registry", () => {
  it("normalizes trailing slashes", () => {
    expect(normalizePathname("/portal/")).toBe("/portal");
    expect(normalizePathname("///")).toBe("/");
  });

  it("matches public, auth, portal, staff, and health routes", () => {
    expect(matchRoute("/").route?.id).toBe("foundation");
    expect(matchRoute("/health").route?.id).toBe("health");
    expect(matchRoute("/portal/login").route?.access).toBe("public");
    expect(matchRoute("/portal/profile").route?.access).toBe("authenticated");
    expect(matchRoute("/portal/profile/").route?.id).toBe("portal-profile");
    expect(matchRoute("/app").route?.access).toBe("staff");
    expect(matchRoute("/app/customers").layout).toBe("staff");
  });

  it("returns global and portal not-found matches without inventing routes", () => {
    const global = matchRoute("/missing");
    expect(global.notFound).toBe(true);
    expect(global.route).toBeNull();
    expect(global.layout).toBe("foundation");

    const portal = matchRoute("/portal/missing");
    expect(portal.notFound).toBe(true);
    expect(portal.layout).toBe("portal");
  });

  it("exposes only public auth paths as public portal routes", () => {
    const paths = publicPortalPaths();
    expect(paths.has("/portal/login")).toBe(true);
    expect(paths.has("/portal/register")).toBe(true);
    expect(paths.has("/portal/profile")).toBe(false);
  });

  it("provides route metadata for every registered route", () => {
    const route = matchRoute("/portal/documents").route;
    expect(route?.title).toBe("My Documents");
    expect(route?.description).toContain("document");
  });
});
