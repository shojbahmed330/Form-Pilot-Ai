import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { StaffApp } from "./StaffApp";

const loadStaffWorkspace = vi.fn();
const updateStaffMemberRole = vi.fn();
const removeStaffMember = vi.fn();
const updateOrganization = vi.fn();
const createStaffInvitation = vi.fn();
const sendStaffInvitationEmail = vi.fn();
const revokeStaffInvitation = vi.fn();
const createStaffAssignment = vi.fn();
const removeStaffAssignment = vi.fn();
const createStaffApplication = vi.fn();
const submitStaffApplicationForReview = vi.fn();
const recordStaffApplicationReview = vi.fn();
const recordStaffAssistedApproval = vi.fn();
const updateOrganizationSettings = vi.fn();
const acceptStaffInvitation = vi.fn();
const loadStaffIntegrationRegistry = vi.fn();
const setStaffIntegrationEnablement = vi.fn();
const setStaffIntegrationKillSwitch = vi.fn();
const loadStaffAutomationJobs = vi.fn();
const createStaffAutomationJob = vi.fn();
const pauseStaffAutomationJob = vi.fn();
const resumeStaffAutomationJob = vi.fn();
const retryStaffAutomationJob = vi.fn();
const cancelStaffAutomationJob = vi.fn();
const approveStaffAutomationJob = vi.fn();
const advanceStaffAutomationJob = vi.fn();
const createStaffDocumentUploadToken = vi.fn();
const setStaffActiveOrganization = vi.fn();
const createStaffShop = vi.fn();
const createOrganizationWithShop = vi.fn();
const linkStaffCustomerByEmail = vi.fn();
const revokeStaffCustomerGrant = vi.fn();
const sendCustomerInvitationEmail = vi.fn();
const sendStaffApprovalCode = vi.fn();
const verifyStaffApprovalCode = vi.fn();
const getQrPrintOverview = vi.fn();

vi.mock("./qrprint-api", () => ({
  QRPRINT_PHOTO_QUANTITIES: ["4", "8", "12", "16", "20", "24"],
  QrPrintDataError: class QrPrintDataError extends Error {},
  getQrPrintOverview: (...args: unknown[]) => getQrPrintOverview(...args),
  connectQrPrintShop: vi.fn(),
  rotateQrPrintApiKey: vi.fn(),
  saveQrPrintSettings: vi.fn(),
  createQrPrintLink: vi.fn(),
}));

vi.mock("./api", () => ({
  loadStaffWorkspace: (...args: unknown[]) => loadStaffWorkspace(...args),
  loadStaffIntegrationRegistry: (...args: unknown[]) => loadStaffIntegrationRegistry(...args),
  setStaffIntegrationEnablement: (...args: unknown[]) => setStaffIntegrationEnablement(...args),
  setStaffIntegrationKillSwitch: (...args: unknown[]) => setStaffIntegrationKillSwitch(...args),
  loadStaffAutomationJobs: (...args: unknown[]) => loadStaffAutomationJobs(...args),
  createStaffAutomationJob: (...args: unknown[]) => createStaffAutomationJob(...args),
  pauseStaffAutomationJob: (...args: unknown[]) => pauseStaffAutomationJob(...args),
  resumeStaffAutomationJob: (...args: unknown[]) => resumeStaffAutomationJob(...args),
  retryStaffAutomationJob: (...args: unknown[]) => retryStaffAutomationJob(...args),
  cancelStaffAutomationJob: (...args: unknown[]) => cancelStaffAutomationJob(...args),
  approveStaffAutomationJob: (...args: unknown[]) => approveStaffAutomationJob(...args),
  advanceStaffAutomationJob: (...args: unknown[]) => advanceStaffAutomationJob(...args),
  createStaffDocumentUploadToken: (...args: unknown[]) => createStaffDocumentUploadToken(...args),
  setStaffActiveOrganization: (...args: unknown[]) => setStaffActiveOrganization(...args),
  createStaffShop: (...args: unknown[]) => createStaffShop(...args),
  createOrganizationWithShop: (...args: unknown[]) => createOrganizationWithShop(...args),
  linkStaffCustomerByEmail: (...args: unknown[]) => linkStaffCustomerByEmail(...args),
  revokeStaffCustomerGrant: (...args: unknown[]) => revokeStaffCustomerGrant(...args),
  sendCustomerInvitationEmail: (...args: unknown[]) => sendCustomerInvitationEmail(...args),
  sendStaffApprovalCode: (...args: unknown[]) => sendStaffApprovalCode(...args),
  verifyStaffApprovalCode: (...args: unknown[]) => verifyStaffApprovalCode(...args),
  CUSTOMER_GRANT_PURPOSES: [
    "profile.read",
    "profile.write",
    "documents.read",
    "documents.write",
    "applications.manage",
  ],
  updateStaffMemberRole: (...args: unknown[]) => updateStaffMemberRole(...args),
  removeStaffMember: (...args: unknown[]) => removeStaffMember(...args),
  updateOrganization: (...args: unknown[]) => updateOrganization(...args),
  createStaffInvitation: (...args: unknown[]) => createStaffInvitation(...args),
  sendStaffInvitationEmail: (...args: unknown[]) => sendStaffInvitationEmail(...args),
  revokeStaffInvitation: (...args: unknown[]) => revokeStaffInvitation(...args),
  createStaffAssignment: (...args: unknown[]) => createStaffAssignment(...args),
  removeStaffAssignment: (...args: unknown[]) => removeStaffAssignment(...args),
  createStaffApplication: (...args: unknown[]) => createStaffApplication(...args),
  submitStaffApplicationForReview: (...args: unknown[]) => submitStaffApplicationForReview(...args),
  recordStaffApplicationReview: (...args: unknown[]) => recordStaffApplicationReview(...args),
  recordStaffAssistedApproval: (...args: unknown[]) => recordStaffAssistedApproval(...args),
  updateOrganizationSettings: (...args: unknown[]) => updateOrganizationSettings(...args),
  acceptStaffInvitation: (...args: unknown[]) => acceptStaffInvitation(...args),
  setStaffApplicationField: vi.fn(),
  deleteStaffApplicationField: vi.fn(),
  verifyStaffApplicationField: vi.fn(),
  StaffDataError: class StaffDataError extends Error {},
}));

const baseAuth: AuthContextValue = {
  configured: true,
  loading: false,
  status: "authenticated",
  error: null,
  session: null,
  user: null,
  role: "owner",
  signIn: async () => ({}),
  signUp: async () => ({}),
  signOut: async () => ({}),
  resetPassword: async () => ({}),
  updateEmail: async () => ({}),
  updatePassword: async () => ({}),
  refreshSession: async () => ({}),
  retryInitialization: async () => {},
};

const workspace = {
  membershipId: "m-1",
  role: "owner" as const,
  platformSuperAdmin: false,
  workspaces: [
    {
      memberId: "m-1",
      organizationId: "org-1",
      organizationName: "Alpha Agency",
      organizationSlug: "alpha",
      role: "owner" as const,
      isActive: true,
    },
  ],
  organization: { id: "org-1", name: "Alpha Agency", slug: "alpha", status: "active" },
  members: [
    {
      id: "m-1",
      displayName: "Ada Owner",
      role: "owner",
      status: "active",
      createdAt: "2026-12-15T10:00:00.000Z",
    },
    {
      id: "m-2",
      displayName: "Oscar Operator",
      role: "operator",
      status: "active",
      createdAt: "2026-12-15T10:05:00.000Z",
    },
  ],
  shops: [{ id: "shop-1", name: "Main Shop", status: "active" }],
  customers: [],
  assignments: [
    {
      id: "a-1",
      customerId: "11111111-1111-4111-8111-111111111111",
      memberId: "m-2",
      assignmentRole: "operator",
      createdAt: "2026-12-15T10:10:00.000Z",
    },
  ],
  invitations: [
    {
      id: "i-1",
      email: "new@example.test",
      role: "reviewer",
      status: "pending",
      expiresAt: "2026-12-22T10:00:00.000Z",
      createdAt: "2026-12-15T10:15:00.000Z",
    },
  ],
  applications: [],
  applicationFields: [],
  applicationReviews: [],
  organizationSettings: {
    invitationsEnabled: true,
    invitationMaxExpiryDays: 30,
    auditRetentionDays: 365,
    updatedAt: "2026-12-15T10:20:00.000Z",
  },
  auditEvents: [
    {
      id: "audit-1",
      action: "security_settings.updated",
      actorMemberId: "m-1",
      actorType: "staff",
      targetType: "organization",
      targetId: "org-1",
      metadata: {},
      createdAt: "2026-12-15T10:20:00.000Z",
    },
  ],
};

const integrationSpec = {
  canonicalDomain: "example.edu",
  canonicalUrl: "https://example.edu/admissions/apply",
  displayName: "Example University Admissions",
  institutionName: "Example University",
  programName: "Computer Science",
  urlPatterns: ["/admissions/apply"],
  fieldMap: [
    {
      externalKey: "full_name",
      label: "Full name",
      semanticKey: "full_name",
      source: "profile" as const,
      required: true,
      selector: "#full_name",
      inputType: "text",
    },
  ],
  requirementRefs: ["full_name"],
  authMethod: "public" as const,
  blockers: [{ type: "captcha" as const, selector: "#captcha" }],
  successSignal: { selector: "#confirmation", receiptFormat: "unknown" as const },
  selectors: [
    { name: "full_name", selector: "#full_name", required: true, kind: "field" as const },
    { name: "submit", selector: "#submit", required: true, kind: "submit" as const },
  ],
  testTargetUrl: "https://example.edu/admissions/apply",
  riskTier: "standard" as const,
  tosNotes: "Synthetic test site",
};

function registryFixture(
  overrides: {
    enabled?: boolean;
    killSwitchActive?: boolean;
  } = {},
) {
  const enabled = overrides.enabled ?? false;
  const killSwitchActive = overrides.killSwitchActive ?? false;

  return {
    organizationId: "org-1",
    entries: [
      {
        id: "int-1",
        canonicalDomain: "example.edu",
        canonicalUrl: "https://example.edu/admissions/apply",
        displayName: "Example University Admissions",
        institutionName: "Example University",
        programName: "Computer Science",
        status: "approved",
        tosStatus: "approved",
        riskTier: "standard",
        healthStatus: "passing",
        currentRevisionId: "rev-2",
        ownerLabel: "platform-legal",
        updatedAt: "2026-12-16T10:00:00.000Z",
        revisions: [
          {
            id: "rev-2",
            version: 2,
            status: "approved",
            spec: { ...integrationSpec, displayName: "Example University Graduate Admissions" },
            specHash: "b".repeat(64),
            createdAt: "2026-12-16T10:00:00.000Z",
            reviewedAt: "2026-12-16T10:05:00.000Z",
          },
          {
            id: "rev-1",
            version: 1,
            status: "superseded",
            spec: integrationSpec,
            specHash: "a".repeat(64),
            createdAt: "2026-12-15T10:00:00.000Z",
            reviewedAt: "2026-12-15T10:05:00.000Z",
          },
        ],
        enablement: enabled
          ? {
              enabled: true,
              integrationRevisionId: "rev-2",
              enabledAt: "2026-12-16T10:10:00.000Z",
              disabledAt: null,
            }
          : null,
        killSwitches: killSwitchActive
          ? [
              {
                id: "switch-1",
                scope: "tenant",
                active: true,
                reason: "Emergency maintenance",
                activatedAt: "2026-12-16T10:15:00.000Z",
                deactivatedAt: null,
                organizationId: "org-1",
                integrationId: "int-1",
              },
            ]
          : [],
      },
    ],
  };
}

function automationJobFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "auto-1",
    customerId: "11111111-1111-4111-8111-111111111111",
    applicationId: "app-1",
    operatorMemberId: "m-1",
    status: "awaiting_documents",
    instructionText: "Apply for Karim Rahman to CSE department at XYZ University by 2027-01-15",
    plan: { readyForPlanning: true, customerName: "Karim Rahman" },
    integrationId: null,
    requirementSetId: null,
    gapReportId: null,
    documentRequestId: "request-1",
    snapshotId: null,
    snapshotHash: null,
    receiptReference: null,
    attempt: 2,
    maxAttempts: 5,
    costBudgetCents: 500,
    costSpentCents: 25,
    approvalRequired: false,
    approvalGrantedAt: null,
    approvalGrantedByMemberId: null,
    pauseReason: null,
    resumeStatus: null,
    errorCode: null,
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:05:00.000Z",
    finishedAt: null,
    stages: [
      {
        id: "stage-1",
        jobId: "auto-1",
        stage: "site_discovery",
        status: "succeeded",
        attempt: 1,
        outputRefs: { integrationId: "int-1" },
        errorCode: null,
        createdAt: "2026-12-16T10:01:00.000Z",
      },
    ],
    events: [
      {
        id: "event-1",
        jobId: "auto-1",
        stage: null,
        event: "status_changed",
        actorType: "system",
        actorMemberId: null,
        metadata: { status: "awaiting_documents" },
        createdAt: "2026-12-16T10:05:00.000Z",
      },
    ],
    ...overrides,
  };
}

function renderApp(pathname = "/app", overrides: Partial<AuthContextValue> = {}) {
  return render(
    <AuthContext.Provider value={{ ...baseAuth, ...overrides }}>
      <StaffApp pathname={pathname} />
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  loadStaffWorkspace.mockReset();
  updateStaffMemberRole.mockReset();
  removeStaffMember.mockReset();
  updateOrganization.mockReset();
  createStaffInvitation.mockReset();
  sendStaffInvitationEmail.mockReset();
  revokeStaffInvitation.mockReset();
  createStaffAssignment.mockReset();
  removeStaffAssignment.mockReset();
  createStaffApplication.mockReset();
  submitStaffApplicationForReview.mockReset();
  recordStaffApplicationReview.mockReset();
  recordStaffAssistedApproval.mockReset();
  updateOrganizationSettings.mockReset();
  acceptStaffInvitation.mockReset();
  loadStaffIntegrationRegistry.mockReset();
  setStaffIntegrationEnablement.mockReset();
  setStaffIntegrationKillSwitch.mockReset();
  loadStaffAutomationJobs.mockReset();
  createStaffAutomationJob.mockReset();
  pauseStaffAutomationJob.mockReset();
  resumeStaffAutomationJob.mockReset();
  retryStaffAutomationJob.mockReset();
  cancelStaffAutomationJob.mockReset();
  approveStaffAutomationJob.mockReset();
  advanceStaffAutomationJob.mockReset();
  createStaffDocumentUploadToken.mockReset();
  setStaffActiveOrganization.mockReset();
  createStaffShop.mockReset();
  createOrganizationWithShop.mockReset();
  linkStaffCustomerByEmail.mockReset();
  revokeStaffCustomerGrant.mockReset();
  sendCustomerInvitationEmail.mockReset();
  sendStaffApprovalCode.mockReset();
  verifyStaffApprovalCode.mockReset();
  getQrPrintOverview.mockReset();
  getQrPrintOverview.mockResolvedValue({
    shop: { id: "shop-1", name: "Main Shop" },
    connected: false,
    connection: null,
    summary: null,
    orders: [],
    ordersSource: "none",
    settings: null,
    webhookConfigured: false,
    warnings: [],
  });
});

describe("StaffApp", () => {
  it("loads organization overview for owner", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);

    renderApp("/app/overview");

    expect(await screen.findByRole("heading", { name: "Alpha Agency" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Overview", level: 2 })).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Members" })).getByText("2"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Customer assignments" })).getByText("1"),
    ).toBeInTheDocument();
    expect(screen.getByText(/server-validated rpcs/i)).toBeInTheDocument();
  });

  it("shows members and invitations on the staff page", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);

    renderApp("/app/staff");

    expect(await screen.findByText("Ada Owner")).toBeInTheDocument();
    expect(screen.getByText("Oscar Operator")).toBeInTheDocument();
    expect(screen.getByText("new@example.test")).toBeInTheDocument();
  });

  it("hides staff nav for operator and shows assignments", async () => {
    loadStaffWorkspace.mockResolvedValue({
      ...workspace,
      role: "operator",
      invitations: [],
    });

    renderApp("/app/customers");

    expect(await screen.findByRole("heading", { name: "Customers", level: 2 })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Staff" })).not.toBeInTheDocument();
    expect(screen.getByText(/Customer 11111111/)).toBeInTheDocument();
  });

  it("shows linked customers with a copyable customer ID", async () => {
    const linkedCustomer = {
      customerId: "e8429e1e-1b2f-4ff3-b493-2de229be02fd",
      displayName: "Shojib Ahmed",
      email: "rajshahi.jibon@gmail.com",
      phone: "+8801700000000",
      shopId: "shop-1",
      shopName: "Main Shop",
      localCustomerNumber: "FP-0001",
      linkedAt: "2026-12-28T11:01:39.000Z",
      grantId: "grant-1",
      grantPurposes: ["profile.read", "applications.manage"],
    };
    loadStaffWorkspace.mockResolvedValue({ ...workspace, customers: [linkedCustomer] });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderApp("/app/customers");

    expect(await screen.findByRole("heading", { name: "Linked customers" })).toBeInTheDocument();
    expect(screen.getByText(linkedCustomer.customerId)).toBeInTheDocument();
    expect(screen.getByText(/rajshahi\.jibon@gmail\.com/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy customer ID for Shojib Ahmed" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(linkedCustomer.customerId));
    expect(await screen.findByText("Customer ID copied.")).toBeInTheDocument();
  });

  it("lets staff choose a linked customer in the autopilot form", async () => {
    const linkedCustomer = {
      customerId: "e8429e1e-1b2f-4ff3-b493-2de229be02fd",
      displayName: "Shojib Ahmed",
      email: null,
      phone: null,
      shopId: "shop-1",
      shopName: "Main Shop",
      localCustomerNumber: "FP-0001",
      linkedAt: null,
      grantId: "grant-1",
      grantPurposes: ["applications.manage"],
    };
    loadStaffWorkspace.mockResolvedValue({ ...workspace, customers: [linkedCustomer] });
    loadStaffAutomationJobs.mockResolvedValue([]);

    renderApp("/app/autopilot");

    const select = await screen.findByLabelText("Choose a linked customer");
    fireEvent.change(select, { target: { value: linkedCustomer.customerId } });
    expect(screen.getByLabelText("Customer ID")).toHaveValue(linkedCustomer.customerId);
  });

  it("links a customer by email with scoped purposes and revokes access", async () => {
    const linkedCustomer = {
      customerId: "e8429e1e-1b2f-4ff3-b493-2de229be02fd",
      displayName: "New Customer",
      email: "new.customer@example.test",
      phone: null,
      shopId: "shop-1",
      shopName: "Main Shop",
      localCustomerNumber: "FP-0002",
      linkedAt: "2026-12-29T10:00:00.000Z",
      grantId: "grant-linked-1",
      grantPurposes: ["profile.read", "applications.manage"],
    };
    loadStaffWorkspace
      .mockResolvedValueOnce({ ...workspace, customers: [] })
      .mockResolvedValue({ ...workspace, customers: [linkedCustomer] });
    linkStaffCustomerByEmail.mockResolvedValue({
      customerId: linkedCustomer.customerId,
      linkId: "link-1",
      grantId: linkedCustomer.grantId,
      shopId: "shop-1",
      purposes: linkedCustomer.grantPurposes,
      localCustomerNumber: "FP-0002",
      email: linkedCustomer.email,
    });
    revokeStaffCustomerGrant.mockResolvedValue(undefined);
    sendCustomerInvitationEmail.mockResolvedValue({ status: "sent", sent: true });

    renderApp("/app/customers");

    await screen.findByRole("heading", { name: "Linked customers" });
    fireEvent.change(screen.getByLabelText("Customer login email"), {
      target: { value: "new.customer@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Local customer number (optional)"), {
      target: { value: "FP-0002" },
    });
    fireEvent.click(screen.getByRole("button", { name: /link customer & grant access/i }));

    await waitFor(() =>
      expect(linkStaffCustomerByEmail).toHaveBeenCalledWith({
        email: "new.customer@example.test",
        shopId: "shop-1",
        purposes: [
          "profile.read",
          "profile.write",
          "documents.read",
          "documents.write",
          "applications.manage",
        ],
        localCustomerNumber: "FP-0002",
      }),
    );
    expect(
      await screen.findByText(/Customer linked \(new\.customer@example\.test\)/),
    ).toBeInTheDocument();
    expect(await screen.findByText("New Customer")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Email access invite to New Customer" }));
    await waitFor(() =>
      expect(sendCustomerInvitationEmail).toHaveBeenCalledWith("new.customer@example.test"),
    );
    expect(
      await screen.findByText("Access invitation emailed to new.customer@example.test."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Revoke access for New Customer" }));
    await waitFor(() => expect(revokeStaffCustomerGrant).toHaveBeenCalledWith("grant-linked-1"));
    expect(await screen.findByText("Customer access grant revoked.")).toBeInTheDocument();
  });

  it("lets an operator link a customer by email and displays the linked customer", async () => {
    const linkedCustomer = {
      customerId: "e8429e1e-1b2f-4ff3-b493-2de229be02fd",
      displayName: "Operator Linked Customer",
      email: "operator.customer@example.test",
      phone: null,
      shopId: "shop-1",
      shopName: "Main Shop",
      localCustomerNumber: "OP-001",
      linkedAt: "2026-12-29T10:00:00.000Z",
      grantId: "grant-op-1",
      grantPurposes: ["profile.read", "applications.manage"],
    };
    loadStaffWorkspace
      .mockResolvedValueOnce({ ...workspace, role: "operator", customers: [] })
      .mockResolvedValue({ ...workspace, role: "operator", customers: [linkedCustomer] });
    linkStaffCustomerByEmail.mockResolvedValue({
      customerId: linkedCustomer.customerId,
      linkId: "link-op-1",
      grantId: linkedCustomer.grantId,
      shopId: "shop-1",
      purposes: linkedCustomer.grantPurposes,
      localCustomerNumber: "OP-001",
      email: linkedCustomer.email,
    });

    renderApp("/app/customers");

    await screen.findByRole("heading", { name: "Linked customers" });
    expect(screen.queryByRole("button", { name: /revoke access/i })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Customer login email"), {
      target: { value: "operator.customer@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Local customer number (optional)"), {
      target: { value: "OP-001" },
    });
    fireEvent.click(screen.getByRole("button", { name: /link customer & grant access/i }));

    await waitFor(() =>
      expect(linkStaffCustomerByEmail).toHaveBeenCalledWith({
        email: "operator.customer@example.test",
        shopId: "shop-1",
        purposes: [
          "profile.read",
          "profile.write",
          "documents.read",
          "documents.write",
          "applications.manage",
        ],
        localCustomerNumber: "OP-001",
      }),
    );
    expect(
      await screen.findByText(/Customer linked \(operator\.customer@example\.test\)/),
    ).toBeInTheDocument();
    expect(await screen.findByText("Operator Linked Customer")).toBeInTheDocument();
  });

  it("opens on the full-height chat shell by default with old tools tucked into More tools", async () => {
    loadStaffWorkspace.mockResolvedValue({ ...workspace, role: "operator" });
    loadStaffAutomationJobs.mockResolvedValue([]);

    renderApp("/app");

    expect(await screen.findByText("FormPilot Chat")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Alpha Agency" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Skip to workspace content" })).toHaveAttribute(
      "href",
      "#app-main",
    );
    expect(document.getElementById("app-main")).not.toBeNull();
    // Chat is the whole workspace now; old pages are no longer top-level nav links.
    expect(screen.queryByRole("link", { name: "Chat" })).not.toBeInTheDocument();
    const moreTools = screen.getByText("More tools").closest("details");
    expect(moreTools).not.toBeNull();
    const scoped = within(moreTools as HTMLElement);
    expect(scoped.getByRole("link", { name: "Overview", hidden: true })).toHaveAttribute(
      "href",
      "/app",
    );
    expect(scoped.getByRole("link", { name: "Customers", hidden: true })).toHaveAttribute(
      "href",
      "/app/customers",
    );
    expect(scoped.queryByRole("link", { name: "Staff", hidden: true })).toBeNull();
    // Welcome screen with quick-start suggestion cards.
    const chatLog = screen.getByRole("log", { name: "Chat messages" });
    expect(
      within(chatLog).getByRole("button", { name: /Connect a customer/i }),
    ).toBeInTheDocument();
    expect(within(chatLog).getByRole("button", { name: /Apply for a role/i })).toBeInTheDocument();

    // Handy chat pieces live inside the shell.
    expect(screen.getByRole("button", { name: "New chat" })).toBeInTheDocument();
    expect(screen.getByLabelText("Search conversations")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open sidebar" })).toBeInTheDocument();
  });

  it("opens the QR Print management section for owners and hides it from operators", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    const ownerRender = renderApp("/app/qrprint");

    expect(await screen.findByRole("heading", { name: "QR Print", level: 2 })).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "QR Print চালু করুন", level: 2 }),
    ).toBeInTheDocument();
    expect(getQrPrintOverview).toHaveBeenCalledWith("shop-1");
    ownerRender.unmount();

    getQrPrintOverview.mockClear();
    loadStaffWorkspace.mockResolvedValue({ ...workspace, role: "operator" });
    renderApp("/app");
    const log = await screen.findByRole("log", { name: "Chat messages" });
    expect(log).toBeInTheDocument();
    const moreTools = screen.getByText("More tools").closest("details");
    expect(moreTools).not.toBeNull();
    expect(
      within(moreTools as HTMLElement).queryByRole("link", { name: "QR Print", hidden: true }),
    ).toBeNull();
    expect(getQrPrintOverview).not.toHaveBeenCalled();
  });

  it("switches organization from the header workspace selector", async () => {
    const multiWorkspace = {
      ...workspace,
      workspaces: [
        workspace.workspaces[0]!,
        {
          memberId: "m-9",
          organizationId: "org-2",
          organizationName: "Beta Shop",
          organizationSlug: "beta-shop",
          role: "operator" as const,
          isActive: false,
        },
      ],
    };
    loadStaffWorkspace.mockResolvedValue(multiWorkspace);
    setStaffActiveOrganization.mockResolvedValue(undefined);

    renderApp("/app");

    const selector = await screen.findByLabelText("Switch organization");
    fireEvent.change(selector, { target: { value: "org-2" } });

    await waitFor(() => expect(setStaffActiveOrganization).toHaveBeenCalledWith("org-2"));
    await waitFor(() => expect(loadStaffWorkspace).toHaveBeenCalledTimes(2));
  });

  it("creates a shop from settings and creates a platform organization workspace", async () => {
    const superAdminWorkspace = {
      ...workspace,
      platformSuperAdmin: true,
    };
    loadStaffWorkspace.mockResolvedValue(superAdminWorkspace);
    createStaffShop.mockResolvedValue({ shopId: "shop-2", name: "Second Branch" });
    createOrganizationWithShop.mockResolvedValue({
      organizationId: "org-new",
      shopId: "shop-new",
      name: "New Shop Org",
      slug: "new-shop",
      shopName: "New Main",
    });

    renderApp("/app/settings");

    await screen.findByText("Shops");
    fireEvent.change(screen.getByLabelText("New shop name"), {
      target: { value: "Second Branch" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create shop" }));
    await waitFor(() => expect(createStaffShop).toHaveBeenCalledWith("Second Branch"));
    expect(await screen.findByText("Shop created: Second Branch.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("New organization name"), {
      target: { value: "New Shop Org" },
    });
    fireEvent.change(screen.getByLabelText("New organization slug"), {
      target: { value: "new-shop" },
    });
    fireEvent.change(screen.getByLabelText("First shop name"), {
      target: { value: "New Main" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create organization & shop/i }));
    await waitFor(() =>
      expect(createOrganizationWithShop).toHaveBeenCalledWith({
        name: "New Shop Org",
        slug: "new-shop",
        shopName: "New Main",
      }),
    );
    expect(
      await screen.findByText("Organization created: New Shop Org with shop New Main."),
    ).toBeInTheDocument();
  });

  it("shows a clear no-membership state", async () => {
    loadStaffWorkspace.mockResolvedValue(null);

    renderApp("/app");

    expect(await screen.findByText("No active staff membership")).toBeInTheDocument();
  });

  it("provides a skip link and exactly one h1 in loading, error, and no-membership states", async () => {
    loadStaffWorkspace.mockReturnValueOnce(new Promise(() => {}));
    const loadingRender = renderApp("/app");

    expect(screen.getByRole("heading", { name: "Business workspace", level: 1 })).toBeVisible();
    expect(screen.getByRole("link", { name: "Skip to workspace content" })).toHaveAttribute(
      "href",
      "#app-main",
    );
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(document.getElementById("app-main")).toHaveAttribute("tabindex", "-1");
    loadingRender.unmount();

    loadStaffWorkspace.mockRejectedValueOnce(new Error("network"));
    const errorRender = renderApp("/app");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn't load the staff workspace/i,
    );
    expect(screen.getByRole("heading", { name: "Business workspace", level: 1 })).toBeVisible();
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Skip to workspace content" })).toBeInTheDocument();
    errorRender.unmount();

    loadStaffWorkspace.mockResolvedValueOnce(null);
    renderApp("/app");
    expect(await screen.findByText("No active staff membership")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Business workspace", level: 1 })).toBeVisible();
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Skip to workspace content" })).toHaveAttribute(
      "href",
      "#app-main",
    );
  });

  it("updates a staff role and saves organization settings", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    updateStaffMemberRole.mockResolvedValue(undefined);
    updateOrganization.mockResolvedValue(undefined);

    const { unmount } = renderApp("/app/staff");

    expect(await screen.findByText("Oscar Operator")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Role for Oscar Operator"), {
      target: { value: "admin" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Update role" })[1]!);

    await waitFor(() => {
      expect(updateStaffMemberRole).toHaveBeenCalledWith("m-2", "admin");
    });
    expect(await screen.findByText("Staff role updated.")).toBeInTheDocument();
    unmount();

    loadStaffWorkspace.mockResolvedValue(workspace);
    renderApp("/app/settings");
    const nameField = await screen.findByLabelText("Organization name");
    fireEvent.change(nameField, { target: { value: "Alpha Updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save organization" }));

    await waitFor(() => {
      expect(updateOrganization).toHaveBeenCalledWith("Alpha Updated", "alpha");
    });
    expect(await screen.findByText("Organization settings saved.")).toBeInTheDocument();
  });

  it("creates an invitation, emails it, and hides the one-time token when delivered", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    createStaffInvitation.mockResolvedValue({
      invitationId: "i-2",
      email: "invitee@example.test",
      role: "operator",
      expiresAt: "2026-12-22T10:00:00.000Z",
      token: "one-time-token-value",
    });
    sendStaffInvitationEmail.mockResolvedValue({
      status: "sent",
      sent: true,
      providerMessageId: "email-123",
    });

    renderApp("/app/staff");
    fireEvent.change(await screen.findByLabelText("Invitation email"), {
      target: { value: "invitee@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));

    await waitFor(() => {
      expect(createStaffInvitation).toHaveBeenCalledWith("invitee@example.test", "operator");
    });
    await waitFor(() => {
      expect(sendStaffInvitationEmail).toHaveBeenCalledWith({
        email: "invitee@example.test",
        role: "operator",
        token: "one-time-token-value",
        expiresAt: "2026-12-22T10:00:00.000Z",
      });
    });
    expect(screen.queryByText("one-time-token-value")).not.toBeInTheDocument();
    expect(
      await screen.findByText("Invitation created and emailed to invitee@example.test."),
    ).toBeInTheDocument();
  });

  it("falls back to a copyable manual invitation message and keeps the token on email failure", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    createStaffInvitation.mockResolvedValue({
      invitationId: "i-2",
      email: "invitee@example.test",
      role: "operator",
      expiresAt: "2026-12-22T10:00:00.000Z",
      token: "one-time-token-value",
    });
    sendStaffInvitationEmail.mockResolvedValue({
      status: "manual_required",
      sent: false,
      manualText: "Manual invite message with action link",
    });

    const { unmount } = renderApp("/app/staff");
    fireEvent.change(await screen.findByLabelText("Invitation email"), {
      target: { value: "invitee@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));
    expect(await screen.findByText("Manual invite message with action link")).toBeInTheDocument();
    expect(screen.getByText("one-time-token-value")).toBeInTheDocument();
    unmount();

    sendStaffInvitationEmail.mockRejectedValue(new Error("network"));
    renderApp("/app/staff");
    fireEvent.change(await screen.findByLabelText("Invitation email"), {
      target: { value: "invitee@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));
    expect(
      await screen.findByText(
        "Invitation created, but the email could not be sent. Share the token securely.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("one-time-token-value")).toBeInTheDocument();
  });

  it("creates and removes a customer assignment", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    createStaffAssignment.mockResolvedValue(undefined);
    removeStaffAssignment.mockResolvedValue(undefined);

    renderApp("/app/customers");
    fireEvent.change(await screen.findByLabelText("Customer ID"), {
      target: { value: "22222222-2222-4222-8222-222222222222" },
    });
    fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: "m-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add assignment" }));

    await waitFor(() => {
      expect(createStaffAssignment).toHaveBeenCalledWith(
        "22222222-2222-4222-8222-222222222222",
        "m-2",
        "operator",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeStaffAssignment).toHaveBeenCalledWith("a-1"));
  });

  it("creates an application and reviewer records internal approval", async () => {
    const withApp = {
      ...workspace,
      applications: [
        {
          id: "app-1",
          customerId: "11111111-1111-4111-8111-111111111111",
          title: "University application",
          destinationName: "Example University",
          status: "draft",
          updatedAt: "2026-12-15T10:00:00.000Z",
        },
      ],
    };
    loadStaffWorkspace.mockResolvedValue(withApp);
    createStaffApplication.mockResolvedValue(undefined);
    submitStaffApplicationForReview.mockResolvedValue(undefined);

    const { unmount } = renderApp("/app/applications");
    expect(await screen.findByText("University application")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Application customer ID"), {
      target: { value: "11111111-1111-4111-8111-111111111111" },
    });
    fireEvent.change(screen.getByLabelText("Application title"), {
      target: { value: "Visa application" },
    });
    fireEvent.change(screen.getByLabelText("Destination"), {
      target: { value: "Example Consulate" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create application" }));
    await waitFor(() => {
      expect(createStaffApplication).toHaveBeenCalledWith(
        "11111111-1111-4111-8111-111111111111",
        "Visa application",
        "Example Consulate",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    await waitFor(() => expect(submitStaffApplicationForReview).toHaveBeenCalledWith("app-1"));
    unmount();

    loadStaffWorkspace.mockResolvedValue({
      ...withApp,
      role: "reviewer",
      applications: [
        {
          ...withApp.applications[0]!,
          status: "awaiting_internal_review",
        },
      ],
    });
    recordStaffApplicationReview.mockResolvedValue(undefined);
    renderApp("/app/applications");
    fireEvent.change(await screen.findByLabelText("Review note for University application"), {
      target: { value: "Looks correct" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve internally" }));

    await waitFor(() => {
      expect(recordStaffApplicationReview).toHaveBeenCalledWith(
        "app-1",
        "approved",
        "Looks correct",
      );
    });
  });

  it("operator records assisted customer approval without customer portal login", async () => {
    loadStaffWorkspace.mockResolvedValue({
      ...workspace,
      role: "operator",
      applications: [
        {
          id: "app-assisted",
          customerId: "11111111-1111-4111-8111-111111111111",
          title: "Assisted approval app",
          destinationName: "Example University",
          status: "awaiting_customer_approval",
          updatedAt: "2026-12-27T10:00:00.000Z",
        },
      ],
      invitations: [],
    });
    recordStaffAssistedApproval.mockResolvedValue(undefined);

    renderApp("/app/applications");

    fireEvent.change(
      await screen.findByLabelText("Assisted approval note for Assisted approval app"),
      { target: { value: "Customer reviewed and approved in shop" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Customer approved (assisted)" }));

    await waitFor(() => {
      expect(recordStaffAssistedApproval).toHaveBeenCalledWith(
        "app-assisted",
        "Customer reviewed and approved in shop",
      );
    });
    expect(
      await screen.findByText("Customer approval recorded (operator-attested)."),
    ).toBeInTheDocument();
  });

  it("sends a one-time approval code and records customer approval after verification", async () => {
    loadStaffWorkspace.mockResolvedValue({
      ...workspace,
      role: "operator",
      applications: [
        {
          id: "app-otp",
          customerId: "11111111-1111-4111-8111-111111111111",
          title: "OTP approval app",
          destinationName: "Example University",
          status: "awaiting_customer_approval",
          updatedAt: "2026-12-27T10:00:00.000Z",
        },
      ],
      invitations: [],
    });
    sendStaffApprovalCode.mockResolvedValue({
      challengeId: "challenge-1",
      applicationId: "app-otp",
      expiresAt: "2026-12-29T10:10:00.000Z",
      expiresInSeconds: 600,
      resendAfterSeconds: 45,
      channels: [{ channel: "email", maskedDestination: "r***@example.test", sent: true }],
    });
    verifyStaffApprovalCode.mockResolvedValue({
      approvalId: "approval-1",
      applicationId: "app-otp",
      status: "approved",
    });

    renderApp("/app/applications");

    fireEvent.change(await screen.findByLabelText("Code delivery"), {
      target: { value: "email" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send approval code" }));

    await waitFor(() => expect(sendStaffApprovalCode).toHaveBeenCalledWith("app-otp", "email"));
    expect(
      await screen.findByText(/Approval code sent to email \(r\*\*\*@example\.test\)/),
    ).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText("Approval code for OTP approval app"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Verify code & record approval/i }));

    await waitFor(() =>
      expect(verifyStaffApprovalCode).toHaveBeenCalledWith("app-otp", "challenge-1", "123456"),
    );
    expect(
      await screen.findByText("Customer approval recorded after one-time code verification."),
    ).toBeInTheDocument();
  });

  it("saves security settings and shows audit events", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    updateOrganizationSettings.mockResolvedValue(undefined);

    renderApp("/app/settings");

    expect(await screen.findByText("Recent audit events")).toBeInTheDocument();
    expect(screen.getByText(/security_settings\.updated/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Allow staff invitations"));
    fireEvent.change(screen.getByLabelText("Maximum invitation expiry (days)"), {
      target: { value: "14" },
    });
    fireEvent.change(screen.getByLabelText("Audit retention preference (days)"), {
      target: { value: "400" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save security settings" }));

    await waitFor(() => {
      expect(updateOrganizationSettings).toHaveBeenCalledWith(false, 14, 400);
    });
    expect(await screen.findByText("Security and retention settings saved.")).toBeInTheDocument();
  });

  it("shows operator task queue items for missing information and changes", async () => {
    loadStaffWorkspace.mockResolvedValue({
      ...workspace,
      role: "operator",
      invitations: [],
      applications: [
        {
          id: "app-draft",
          customerId: "11111111-1111-4111-8111-111111111111",
          title: "Passport renewal",
          destinationName: "Authority",
          status: "draft",
          updatedAt: "2026-12-15T10:00:00.000Z",
        },
        {
          id: "app-changes",
          customerId: "11111111-1111-4111-8111-111111111111",
          title: "University application",
          destinationName: "Example University",
          status: "changes_requested",
          updatedAt: "2026-12-15T10:05:00.000Z",
        },
      ],
      applicationFields: [
        {
          id: "field-1",
          applicationId: "app-changes",
          fieldKey: "full_name",
          fieldValue: "Ada Applicant",
          verificationStatus: "rejected",
        },
      ],
    });

    renderApp("/app/applications");

    expect(await screen.findByText("Add missing application fields")).toBeInTheDocument();
    expect(screen.getByText("Address requested changes")).toBeInTheDocument();
    expect(screen.getByText("Fix rejected fields")).toBeInTheDocument();
  });

  it("shows internal review history notes on applications", async () => {
    loadStaffWorkspace.mockResolvedValue({
      ...workspace,
      role: "operator",
      invitations: [],
      applications: [
        {
          id: "app-1",
          customerId: "11111111-1111-4111-8111-111111111111",
          title: "University application",
          destinationName: "Example University",
          status: "changes_requested",
          updatedAt: "2026-12-15T10:00:00.000Z",
        },
      ],
      applicationReviews: [
        {
          id: "review-1",
          applicationId: "app-1",
          reviewerMemberId: "m-2",
          decision: "changes_requested",
          note: "Fix the passport number formatting.",
          createdAt: "2026-12-15T10:05:00.000Z",
        },
      ],
    });

    renderApp("/app/applications");

    expect(await screen.findByText("Internal review history")).toBeInTheDocument();
    expect(screen.getByText(/Fix the passport number formatting/)).toBeInTheDocument();
  });

  it("shows reviewer verification and review tasks", async () => {
    loadStaffWorkspace.mockResolvedValue({
      ...workspace,
      role: "reviewer",
      invitations: [],
      applications: [
        {
          id: "app-review",
          customerId: "11111111-1111-4111-8111-111111111111",
          title: "Visa application",
          destinationName: "Consulate",
          status: "awaiting_internal_review",
          updatedAt: "2026-12-15T10:15:00.000Z",
        },
      ],
      applicationFields: [
        {
          id: "field-1",
          applicationId: "app-review",
          fieldKey: "full_name",
          fieldValue: "Ada Applicant",
          verificationStatus: "unverified",
        },
        {
          id: "field-2",
          applicationId: "app-review",
          fieldKey: "passport_number",
          fieldValue: "X1234567",
          verificationStatus: "verified",
        },
      ],
    });

    renderApp("/app/applications");

    expect(await screen.findByText("Verify 1 unverified field")).toBeInTheDocument();
    expect(screen.getByText("Record internal review decision")).toBeInTheDocument();
  });

  it("accepts a staff invitation token when there is no membership", async () => {
    loadStaffWorkspace.mockResolvedValueOnce(null).mockResolvedValueOnce(workspace);
    acceptStaffInvitation.mockResolvedValue(undefined);

    renderApp("/app");

    expect(await screen.findByText("No active staff membership")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Invitation token"), {
      target: { value: "invite-token-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));

    await waitFor(() => expect(acceptStaffInvitation).toHaveBeenCalledWith("invite-token-123"));
    expect(await screen.findByRole("heading", { name: "Alpha Agency" })).toBeInTheDocument();
  });

  it("shows error and retries", async () => {
    loadStaffWorkspace.mockRejectedValueOnce(new Error("network"));
    renderApp("/app");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn't load the staff workspace/i,
    );

    loadStaffWorkspace.mockResolvedValueOnce(workspace);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => expect(loadStaffWorkspace).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("heading", { name: "Alpha Agency" })).toBeInTheDocument();
  });

  it("shows integration status, revision diff, and tenant enablement for owners", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    loadStaffIntegrationRegistry.mockResolvedValue(registryFixture());
    setStaffIntegrationEnablement.mockResolvedValue(undefined);

    renderApp("/app/integrations");

    expect(await screen.findByRole("heading", { name: "Integrations" })).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Example University Admissions" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Status: approved")).toBeInTheDocument();
    expect(screen.getByText("ToS: approved")).toBeInTheDocument();
    expect(screen.getByText("Risk: standard")).toBeInTheDocument();
    expect(screen.getByText("Health: passing")).toBeInTheDocument();
    expect(screen.getByText("Not enabled")).toBeInTheDocument();
    expect(screen.getByText(/displayName/)).toBeInTheDocument();
    expect(screen.getByText(/Example University Graduate Admissions/)).toBeInTheDocument();
    expect(loadStaffIntegrationRegistry).toHaveBeenCalledWith("org-1");

    fireEvent.click(screen.getByRole("button", { name: "Enable for tenant" }));
    await waitFor(() => expect(setStaffIntegrationEnablement).toHaveBeenCalledWith("int-1", true));
  });

  it("activates and deactivates a tenant kill switch with a reason", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    loadStaffIntegrationRegistry.mockResolvedValue(registryFixture());
    setStaffIntegrationKillSwitch.mockResolvedValue(undefined);

    renderApp("/app/integrations");

    const reasonInput = await screen.findByLabelText(
      "Kill switch reason for Example University Admissions",
    );
    expect(screen.getByRole("button", { name: "Activate kill switch" })).toBeDisabled();
    fireEvent.change(reasonInput, { target: { value: "Emergency maintenance" } });
    fireEvent.click(screen.getByRole("button", { name: "Activate kill switch" }));
    await waitFor(() =>
      expect(setStaffIntegrationKillSwitch).toHaveBeenCalledWith(
        "int-1",
        true,
        "Emergency maintenance",
      ),
    );
  });

  it("shows an active tenant kill switch and allows deactivation", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    loadStaffIntegrationRegistry.mockResolvedValue(registryFixture({ killSwitchActive: true }));
    setStaffIntegrationKillSwitch.mockResolvedValue(undefined);

    renderApp("/app/integrations");

    expect(await screen.findByText("Tenant kill switch active")).toBeInTheDocument();
    const reasonInput = await screen.findByLabelText(
      "Kill switch reason for Example University Admissions",
    );
    fireEvent.change(reasonInput, { target: { value: "Maintenance complete" } });
    fireEvent.click(screen.getByRole("button", { name: "Deactivate kill switch" }));
    await waitFor(() =>
      expect(setStaffIntegrationKillSwitch).toHaveBeenCalledWith(
        "int-1",
        false,
        "Maintenance complete",
      ),
    );
  });

  it("denies the integration registry page to non-admin staff", async () => {
    loadStaffWorkspace.mockResolvedValue({ ...workspace, role: "operator" });

    renderApp("/app/integrations");

    expect(
      await screen.findByText(/Only Owners and Admins can view or manage/i),
    ).toBeInTheDocument();
    expect(loadStaffIntegrationRegistry).not.toHaveBeenCalled();
  });

  it("previews an operator instruction and creates an autopilot job", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    loadStaffAutomationJobs.mockResolvedValue([automationJobFixture()]);
    createStaffAutomationJob.mockResolvedValue({
      jobId: "auto-2",
      created: true,
      status: "instruction_received",
    });

    renderApp("/app/autopilot");

    expect(await screen.findByRole("heading", { name: "Autopilot" })).toBeInTheDocument();
    expect(
      await screen.findByText(/Apply for Karim Rahman to CSE department/i),
    ).toBeInTheDocument();
    expect(screen.getByText("awaiting documents")).toBeInTheDocument();
    expect(screen.getByText(/status_changed/)).toBeInTheDocument();
    expect(loadStaffAutomationJobs).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Operator instruction"), {
      target: { value: "Apply for Karim to CSE at XYZ University by 2027-01-15" },
    });
    fireEvent.change(screen.getByLabelText("Customer ID"), {
      target: { value: "11111111-1111-4111-8111-111111111111" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview plan" }));

    const preview = await screen.findByRole("region", { name: "Plan preview" });
    expect(within(preview).getByText("Karim")).toBeInTheDocument();
    expect(within(preview).getByText("XYZ University")).toBeInTheDocument();
    expect(within(preview).getByText(/Ready for planning/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create autopilot job" }));

    await waitFor(() =>
      expect(createStaffAutomationJob).toHaveBeenCalledWith(
        expect.objectContaining({
          customerId: "11111111-1111-4111-8111-111111111111",
          instruction: "Apply for Karim to CSE at XYZ University by 2027-01-15",
          idempotencyKey: expect.stringMatching(/^ui-/),
        }),
      ),
    );
    await waitFor(() => expect(loadStaffAutomationJobs).toHaveBeenCalledTimes(2));
  });

  it("approves and advances autopilot jobs from the operator console", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    loadStaffAutomationJobs.mockResolvedValue([
      automationJobFixture({
        id: "auto-approve",
        status: "awaiting_approval",
        approvalRequired: true,
        snapshotId: "snapshot-1",
        snapshotHash: "a".repeat(64),
      }),
      automationJobFixture({
        id: "auto-active",
        status: "planning",
      }),
    ]);
    approveStaffAutomationJob.mockResolvedValue(undefined);
    advanceStaffAutomationJob.mockResolvedValue(undefined);

    renderApp("/app/autopilot");

    fireEvent.click(await screen.findByRole("button", { name: "Approve & Submit" }));
    await waitFor(() => expect(approveStaffAutomationJob).toHaveBeenCalledWith("auto-approve"));
    expect(
      await screen.findByText("Autopilot job approved and queued for submission."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Advance job" }));
    await waitFor(() => expect(advanceStaffAutomationJob).toHaveBeenCalledWith("auto-active"));
    expect(await screen.findByText("Autopilot job advanced.")).toBeInTheDocument();
  });

  it("creates and displays a customer document upload link for a waiting job", async () => {
    const requestId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const uploadUrl = "http://127.0.0.1:5173/portal/document-requests/synthetic-upload-token";
    loadStaffWorkspace.mockResolvedValue(workspace);
    loadStaffAutomationJobs.mockResolvedValue([
      automationJobFixture({
        id: "auto-doc",
        status: "awaiting_documents",
        documentRequestId: requestId,
      }),
    ]);
    createStaffDocumentUploadToken.mockResolvedValue({
      requestId,
      token: "synthetic-upload-token",
      url: uploadUrl,
      expiresAt: "2026-12-28T12:30:00.000Z",
    });

    renderApp("/app/autopilot");

    fireEvent.click(await screen.findByRole("button", { name: "Create upload link" }));
    await waitFor(() => expect(createStaffDocumentUploadToken).toHaveBeenCalledWith(requestId));
    expect(
      await screen.findByRole("textbox", { name: "Document upload link for auto-doc" }),
    ).toHaveValue(uploadUrl);
    expect(await screen.findByText(/Expires .*2026/)).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "QR code for document upload link auto-doc" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Scan the QR code or share the link/i)).toBeInTheDocument();
    expect(
      screen.getByText("Document upload link created. Share it with the customer."),
    ).toBeInTheDocument();
  });

  it("supports pause and cancel autopilot job actions", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    loadStaffAutomationJobs.mockResolvedValue([automationJobFixture()]);
    pauseStaffAutomationJob.mockResolvedValue(undefined);
    cancelStaffAutomationJob.mockResolvedValue(undefined);

    renderApp("/app/autopilot");

    const reasonInput = await screen.findByLabelText("Action reason for auto-1");
    fireEvent.change(reasonInput, { target: { value: "Operator review" } });
    fireEvent.click(screen.getByRole("button", { name: "Pause job" }));
    await waitFor(() =>
      expect(pauseStaffAutomationJob).toHaveBeenCalledWith("auto-1", "Operator review"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel job" }));
    await waitFor(() => expect(cancelStaffAutomationJob).toHaveBeenCalledWith("auto-1", undefined));
  });

  it("supports resume and retry autopilot job actions", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    loadStaffAutomationJobs.mockResolvedValue([
      automationJobFixture({
        id: "auto-paused",
        status: "paused",
        resumeStatus: "awaiting_documents",
      }),
      automationJobFixture({
        id: "auto-failed",
        status: "failed",
        errorCode: "discovery_unavailable",
      }),
    ]);
    resumeStaffAutomationJob.mockResolvedValue(undefined);
    retryStaffAutomationJob.mockResolvedValue(undefined);

    renderApp("/app/autopilot");

    fireEvent.click(await screen.findByRole("button", { name: "Resume job" }));
    await waitFor(() => expect(resumeStaffAutomationJob).toHaveBeenCalledWith("auto-paused"));
    fireEvent.click(screen.getByRole("button", { name: "Retry job" }));
    await waitFor(() => expect(retryStaffAutomationJob).toHaveBeenCalledWith("auto-failed"));
  });

  it("denies the autopilot console to reviewers", async () => {
    loadStaffWorkspace.mockResolvedValue({ ...workspace, role: "reviewer" });

    renderApp("/app/autopilot");

    expect(
      await screen.findByText(/Only Owners, Admins, and Operators can use the Autopilot/i),
    ).toBeInTheDocument();
    expect(loadStaffAutomationJobs).not.toHaveBeenCalled();
  });
});
