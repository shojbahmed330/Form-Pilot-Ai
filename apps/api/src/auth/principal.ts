import type { StaffRole } from "@formpilot/shared/permissions";

export type StaffPrincipal = {
  type: "staff";
  userId: string;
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
