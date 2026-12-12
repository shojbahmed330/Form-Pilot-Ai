import { describe, expect, it } from "vitest";
import { ApiError } from "../http/errors";
import { requireCustomer, requireStaff, requireTenant } from "./guards";
import type { CustomerPrincipal, StaffPrincipal } from "./principal";

const operator: StaffPrincipal = {
  type: "staff",
  userId: "user_operator",
  tenantId: "tenant_a",
  role: "operator",
};

const reviewer: StaffPrincipal = {
  type: "staff",
  userId: "user_reviewer",
  tenantId: "tenant_a",
  role: "reviewer",
};

const customer: CustomerPrincipal = {
  type: "customer",
  userId: "user_customer",
  tenantId: "tenant_a",
  customerId: "customer_a",
};

function expectApiError(action: () => unknown, code: ApiError["code"]): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe(code);
    return;
  }

  throw new Error(`Expected ApiError with code ${code}`);
}

describe("authorization guards", () => {
  it("returns a staff principal", () => {
    expect(requireStaff(operator)).toBe(operator);
  });

  it("rejects a missing principal as unauthenticated", () => {
    expectApiError(() => requireStaff(null), "unauthenticated");
    expectApiError(() => requireCustomer(null), "unauthenticated");
    expectApiError(() => requireTenant(null), "unauthenticated");
  });

  it("rejects a customer principal from staff guards", () => {
    expectApiError(() => requireStaff(customer), "forbidden");
  });

  it("rejects a staff principal from customer guards", () => {
    expectApiError(() => requireCustomer(operator), "forbidden");
  });

  it("enforces an optional staff role", () => {
    expect(requireStaff(reviewer, "reviewer")).toBe(reviewer);
    expectApiError(() => requireStaff(operator, "reviewer"), "forbidden");
  });

  it("returns a customer principal from customer guards", () => {
    expect(requireCustomer(customer)).toBe(customer);
  });

  it("rejects a staff principal without tenant context", () => {
    expectApiError(() => requireStaff({ ...operator, tenantId: " " }), "forbidden");
  });

  it("rejects a customer principal without tenant context", () => {
    expectApiError(() => requireCustomer({ ...customer, tenantId: " " }), "forbidden");
  });

  it("derives tenant identity from the session", () => {
    expect(requireTenant(operator)).toBe("tenant_a");
    expect(requireTenant(customer)).toBe("tenant_a");
  });

  it("rejects a principal without a tenant context", () => {
    expectApiError(() => requireTenant({ ...operator, tenantId: " " }), "forbidden");
  });
});
