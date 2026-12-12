import type { StaffRole } from "@formpilot/shared/permissions";
import { ApiError } from "../http/errors.js";
import type { CustomerPrincipal, Principal, StaffPrincipal } from "./principal.js";

export function requireStaff(principal: Principal | null, role?: StaffRole): StaffPrincipal {
  if (principal === null) {
    throw new ApiError("unauthenticated", "Authentication is required.");
  }

  if (principal.type !== "staff") {
    throw new ApiError("forbidden", "Staff access is required.");
  }

  assertTenantContext(principal);

  if (role !== undefined && principal.role !== role) {
    throw new ApiError("forbidden", "The required staff role is missing.");
  }

  return principal;
}

export function requireCustomer(principal: Principal | null): CustomerPrincipal {
  if (principal === null) {
    throw new ApiError("unauthenticated", "Authentication is required.");
  }

  if (principal.type !== "customer") {
    throw new ApiError("forbidden", "Customer access is required.");
  }

  assertTenantContext(principal);

  return principal;
}

export function requireTenant(principal: Principal | null): string {
  if (principal === null) {
    throw new ApiError("unauthenticated", "Authentication is required.");
  }

  assertTenantContext(principal);

  return principal.tenantId;
}

function assertTenantContext(principal: Principal): void {
  if (typeof principal.tenantId !== "string" || principal.tenantId.trim().length === 0) {
    throw new ApiError("forbidden", "Tenant context is missing.");
  }
}
