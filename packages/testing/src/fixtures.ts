import { asUuid, type StaffRole, type Uuid } from "@formpilot/shared";

export const FIXED_NOW = "2026-01-01T00:00:00.000Z";

export function fixtureUuid(n: number): Uuid {
  return asUuid(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
}

export type OrganizationFixture = {
  id: Uuid;
  name: string;
  slug: string;
  createdAt: string;
};

export type CustomerFixture = {
  id: Uuid;
  tenantId: Uuid;
  displayName: string;
  email: string;
  status: "active" | "archived";
  createdAt: string;
};

export type StaffFixture = {
  id: Uuid;
  tenantId: Uuid;
  userId: Uuid;
  role: StaffRole;
  status: "active" | "invited";
  createdAt: string;
};

export type ApplicationFixture = {
  id: Uuid;
  tenantId: Uuid;
  customerId: Uuid;
  status: "draft" | "in_preparation";
  integrationId: Uuid | null;
  createdAt: string;
};

export function makeOrganization(
  overrides: Partial<OrganizationFixture> = {},
): OrganizationFixture {
  return {
    id: fixtureUuid(1),
    name: "Test Organization",
    slug: "test-organization",
    createdAt: FIXED_NOW,
    ...overrides,
  };
}

export function makeCustomer(overrides: Partial<CustomerFixture> = {}): CustomerFixture {
  return {
    id: fixtureUuid(2),
    tenantId: fixtureUuid(1),
    displayName: "Test Customer",
    email: "customer@example.test",
    status: "active",
    createdAt: FIXED_NOW,
    ...overrides,
  };
}

export function makeStaff(overrides: Partial<StaffFixture> = {}): StaffFixture {
  return {
    id: fixtureUuid(3),
    tenantId: fixtureUuid(1),
    userId: fixtureUuid(4),
    role: "operator",
    status: "active",
    createdAt: FIXED_NOW,
    ...overrides,
  };
}

export function makeApplication(overrides: Partial<ApplicationFixture> = {}): ApplicationFixture {
  return {
    id: fixtureUuid(5),
    tenantId: fixtureUuid(1),
    customerId: fixtureUuid(2),
    status: "draft",
    integrationId: null,
    createdAt: FIXED_NOW,
    ...overrides,
  };
}

export function makeTenantFixtureSet() {
  const organization = makeOrganization();
  const customer = makeCustomer();
  const staff = makeStaff();
  const application = makeApplication();

  return { organization, customer, staff, application };
}
