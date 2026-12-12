import { describe, expect, it } from "vitest";
import {
  CUSTOMER_PERMISSIONS,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  hasCustomerPermission,
  hasPermission,
  type Permission,
  type StaffRole,
} from "./permissions";

const expectedRoleMap: Record<Permission, readonly StaffRole[]> = {
  [PERMISSIONS.organizationRead]: ["owner", "admin", "operator", "reviewer"],
  [PERMISSIONS.organizationSettingsWrite]: ["owner", "admin"],
  [PERMISSIONS.billingManage]: ["owner"],
  [PERMISSIONS.organizationTransfer]: ["owner"],
  [PERMISSIONS.organizationDelete]: ["owner"],
  [PERMISSIONS.integrationsManage]: ["owner", "admin"],
  [PERMISSIONS.killSwitchManage]: ["owner", "admin"],
  [PERMISSIONS.membersInvite]: ["owner", "admin"],
  [PERMISSIONS.membersRemove]: ["owner", "admin"],
  [PERMISSIONS.membersRolesAssign]: ["owner", "admin"],
  [PERMISSIONS.customersCreate]: ["owner", "admin", "operator"],
  [PERMISSIONS.customersReadAll]: ["owner", "admin"],
  [PERMISSIONS.customersReadAssigned]: ["owner", "admin", "operator", "reviewer"],
  [PERMISSIONS.customersUpdate]: ["owner", "admin", "operator"],
  [PERMISSIONS.customersDelete]: ["owner", "admin"],
  [PERMISSIONS.customersAssign]: ["owner", "admin"],
  [PERMISSIONS.serviceAgreementRead]: ["owner", "admin", "operator", "reviewer"],
  [PERMISSIONS.serviceAgreementAcceptAssisted]: ["owner", "admin", "operator"],
  [PERMISSIONS.documentsUpload]: ["owner", "admin", "operator"],
  [PERMISSIONS.documentsRead]: ["owner", "admin", "operator", "reviewer"],
  [PERMISSIONS.documentsDelete]: ["owner", "admin"],
  [PERMISSIONS.retentionManage]: ["owner", "admin"],
  [PERMISSIONS.formsManage]: ["owner", "admin"],
  [PERMISSIONS.formsUse]: ["owner", "admin", "operator"],
  [PERMISSIONS.applicationsCreate]: ["owner", "admin", "operator"],
  [PERMISSIONS.applicationsEdit]: ["owner", "admin", "operator"],
  [PERMISSIONS.applicationsRead]: ["owner", "admin", "operator", "reviewer"],
  [PERMISSIONS.applicationsAnnotate]: ["owner", "admin", "reviewer"],
  [PERMISSIONS.applicationsReview]: ["reviewer"],
  [PERMISSIONS.applicationsApproveInternal]: ["reviewer"],
  [PERMISSIONS.applicationsApproveCustomer]: [],
  [PERMISSIONS.aiExtract]: ["owner", "admin", "operator"],
  [PERMISSIONS.aiMap]: ["owner", "admin", "operator"],
  [PERMISSIONS.submissionsExecute]: ["owner", "admin", "operator"],
  [PERMISSIONS.jobsCancel]: ["owner", "admin", "operator"],
  [PERMISSIONS.auditReadTenant]: ["owner", "admin"],
  [PERMISSIONS.auditReadOwn]: ["owner", "admin", "operator", "reviewer"],
  [PERMISSIONS.auditReadAssigned]: ["operator", "reviewer"],
  [PERMISSIONS.auditReadCustomer]: [],
  [PERMISSIONS.exportCustomer]: ["owner", "admin"],
  [PERMISSIONS.notesRead]: ["owner", "admin", "operator", "reviewer"],
};

describe("permission matrix", () => {
  it("matches every staff permission exactly", () => {
    for (const permission of Object.values(PERMISSIONS) as Permission[]) {
      for (const role of STAFF_ROLES) {
        expect(hasPermission(role, permission), `${role} ${permission}`).toBe(
          expectedRoleMap[permission].includes(role),
        );
      }
    }
  });

  it("keeps the approved role counts explicit", () => {
    for (const role of STAFF_ROLES) {
      expect(new Set(ROLE_PERMISSIONS[role])).toEqual(
        new Set(
          (Object.values(PERMISSIONS) as Permission[]).filter((permission) =>
            expectedRoleMap[permission].includes(role),
          ),
        ),
      );
    }
  });

  it("denies unauthorized roles", () => {
    expect(hasPermission("operator", PERMISSIONS.applicationsApproveInternal)).toBe(false);
    expect(hasPermission("reviewer", PERMISSIONS.submissionsExecute)).toBe(false);
    expect(hasPermission("admin", PERMISSIONS.billingManage)).toBe(false);
    expect(hasPermission("owner", PERMISSIONS.applicationsApproveCustomer)).toBe(false);
    expect(hasPermission("operator", PERMISSIONS.auditReadTenant)).toBe(false);
  });

  it("keeps customer permissions separate from staff permissions", () => {
    expect(CUSTOMER_PERMISSIONS).toContain("consent:manage");
    expect(CUSTOMER_PERMISSIONS).toContain("applications:approve:customer");
    expect(CUSTOMER_PERMISSIONS).not.toContain(PERMISSIONS.organizationSettingsWrite);
    expect(CUSTOMER_PERMISSIONS).not.toContain(PERMISSIONS.applicationsApproveInternal);
    expect(CUSTOMER_PERMISSIONS).not.toContain(PERMISSIONS.submissionsExecute);
    expect(CUSTOMER_PERMISSIONS).not.toContain(PERMISSIONS.notesRead);
    expect(hasCustomerPermission("consent:manage")).toBe(true);
    expect(hasCustomerPermission("applications:approve:customer")).toBe(true);
  });
});
