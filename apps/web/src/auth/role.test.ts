import { describe, expect, it } from "vitest";
import type { User } from "@supabase/supabase-js";
import { isStaffRoleAllowed, resolveUiRole } from "./role";

function userWith(metadata: {
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
}): User {
  return {
    id: "user-1",
    app_metadata: metadata.app_metadata ?? {},
    user_metadata: metadata.user_metadata ?? {},
  } as unknown as User;
}

describe("UI role hint resolution", () => {
  it("accepts staff roles only from server-controlled app_metadata", () => {
    expect(resolveUiRole(userWith({ app_metadata: { role: "owner" } }))).toBe("owner");
    expect(resolveUiRole(userWith({ app_metadata: { role: "reviewer" } }))).toBe("reviewer");
    expect(resolveUiRole(userWith({ app_metadata: { role: "platform_admin" } }))).toBeNull();
  });

  it("does not trust user_metadata for staff role elevation", () => {
    expect(resolveUiRole(userWith({ user_metadata: { role: "owner" } }))).toBeNull();
    expect(
      resolveUiRole(userWith({ user_metadata: { role: "owner", account_type: "customer" } })),
    ).toBe("customer");
  });

  it("recognizes customer account metadata without granting staff access", () => {
    expect(resolveUiRole(userWith({ user_metadata: { account_type: "customer" } }))).toBe(
      "customer",
    );
    expect(isStaffRoleAllowed("customer", undefined)).toBe(false);
    expect(isStaffRoleAllowed(null, ["owner"])).toBe(false);
  });

  it("checks staff role allowlists", () => {
    expect(isStaffRoleAllowed("operator", ["owner", "admin", "operator", "reviewer"])).toBe(true);
    expect(isStaffRoleAllowed("reviewer", ["owner", "admin"])).toBe(false);
    expect(isStaffRoleAllowed("owner")).toBe(true);
  });
});
