import { describe, expect, it } from "vitest";
import { FIXED_NOW, fixtureUuid, makeTenantFixtureSet } from "./fixtures";

describe("synthetic fixtures", () => {
  it("uses deterministic IDs and time", () => {
    expect(fixtureUuid(1)).toBe("00000000-0000-4000-8000-000000000001");
    expect(fixtureUuid(1)).toBe(fixtureUuid(1));
    expect(FIXED_NOW).toBe("2026-01-01T00:00:00.000Z");
  });

  it("keeps the tenant fixture set consistent", () => {
    const { organization, customer, staff, application } = makeTenantFixtureSet();

    expect(customer.tenantId).toBe(organization.id);
    expect(staff.tenantId).toBe(organization.id);
    expect(application.tenantId).toBe(organization.id);
    expect(application.customerId).toBe(customer.id);
  });

  it("contains synthetic-only contact data", () => {
    const { customer } = makeTenantFixtureSet();
    expect(customer.email).toBe("customer@example.test");
    expect(customer.displayName).toBe("Test Customer");
  });
});
