import type { StaffRole } from "@formpilot/shared/permissions";

export type StaffPrincipal = {
  type: "staff";
  userId: string;
  /** organization_members.id for this staff member when resolved from a session. */
  memberId?: string;
  tenantId: string;
  role: StaffRole;
};

export type CustomerPrincipal = {
  type: "customer";
  userId: string;
  tenantId: string;
  customerId: string;
};

export type Principal = StaffPrincipal | CustomerPrincipal;
