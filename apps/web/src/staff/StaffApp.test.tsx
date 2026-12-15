import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { StaffApp } from "./StaffApp";

const loadStaffWorkspace = vi.fn();
const updateStaffMemberRole = vi.fn();
const removeStaffMember = vi.fn();
const updateOrganization = vi.fn();
const createStaffInvitation = vi.fn();
const revokeStaffInvitation = vi.fn();
const createStaffAssignment = vi.fn();
const removeStaffAssignment = vi.fn();
const createStaffApplication = vi.fn();
const submitStaffApplicationForReview = vi.fn();
const recordStaffApplicationReview = vi.fn();
const updateOrganizationSettings = vi.fn();
const acceptStaffInvitation = vi.fn();

vi.mock("./api", () => ({
  loadStaffWorkspace: (...args: unknown[]) => loadStaffWorkspace(...args),
  updateStaffMemberRole: (...args: unknown[]) => updateStaffMemberRole(...args),
  removeStaffMember: (...args: unknown[]) => removeStaffMember(...args),
  updateOrganization: (...args: unknown[]) => updateOrganization(...args),
  createStaffInvitation: (...args: unknown[]) => createStaffInvitation(...args),
  revokeStaffInvitation: (...args: unknown[]) => revokeStaffInvitation(...args),
  createStaffAssignment: (...args: unknown[]) => createStaffAssignment(...args),
  removeStaffAssignment: (...args: unknown[]) => removeStaffAssignment(...args),
  createStaffApplication: (...args: unknown[]) => createStaffApplication(...args),
  submitStaffApplicationForReview: (...args: unknown[]) => submitStaffApplicationForReview(...args),
  recordStaffApplicationReview: (...args: unknown[]) => recordStaffApplicationReview(...args),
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
  revokeStaffInvitation.mockReset();
  createStaffAssignment.mockReset();
  removeStaffAssignment.mockReset();
  createStaffApplication.mockReset();
  submitStaffApplicationForReview.mockReset();
  recordStaffApplicationReview.mockReset();
  updateOrganizationSettings.mockReset();
  acceptStaffInvitation.mockReset();
});

describe("StaffApp", () => {
  it("loads organization overview for owner", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);

    renderApp("/app");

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
      target: { value: "reviewer" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Update role" })[1]!);

    await waitFor(() => {
      expect(updateStaffMemberRole).toHaveBeenCalledWith("m-2", "reviewer");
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

  it("creates an invitation and shows the one-time token", async () => {
    loadStaffWorkspace.mockResolvedValue(workspace);
    createStaffInvitation.mockResolvedValue({
      invitationId: "i-2",
      email: "invitee@example.test",
      role: "reviewer",
      expiresAt: "2026-12-22T10:00:00.000Z",
      token: "one-time-token-value",
    });

    renderApp("/app/staff");
    fireEvent.change(await screen.findByLabelText("Invitation email"), {
      target: { value: "invitee@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));

    await waitFor(() => {
      expect(createStaffInvitation).toHaveBeenCalledWith("invitee@example.test", "reviewer");
    });
    expect(await screen.findByText("one-time-token-value")).toBeInTheDocument();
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
});
