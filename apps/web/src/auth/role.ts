import { STAFF_ROLES, type StaffRole } from "@formpilot/shared";
import type { User } from "@supabase/supabase-js";

/**
 * UI routing role hint. This is not an authorization source; database RLS/API
 * authorization remains authoritative. Staff roles come only from
 * server-controlled app_metadata. Customer is inferred from account metadata
 * solely for navigation/UX.
 */
export type UiRole = "customer" | StaffRole;

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
}

export function resolveUiRole(user: User | null): UiRole | null {
  if (user === null) return null;

  const appMetadata = (user.app_metadata ?? {}) as Record<string, unknown>;
  const userMetadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const appRole = appMetadata.role;

  if (isStaffRole(appRole)) {
    return appRole;
  }

  if (appMetadata.account_type === "customer" || userMetadata.account_type === "customer") {
    return "customer";
  }

  return null;
}

export function isStaffRoleAllowed(
  role: UiRole | null | undefined,
  allowedRoles?: readonly StaffRole[],
): boolean {
  if (!isStaffRole(role)) return false;
  return allowedRoles === undefined || allowedRoles.includes(role);
}
