import { useCallback, useEffect, useState, type ReactNode } from "react";
import { diffIntegrationSpecs } from "@formpilot/shared/integrations";
import { encode as encodeQr } from "uqr";
import {
  AUTOMATION_ACTIVE_STATUSES,
  parseOperatorInstruction,
} from "@formpilot/shared/orchestrator";
import { useAuth } from "../auth/context";
import { navigate } from "../lib/navigate";
import { Alert } from "../portal/components/Alert";
import { Badge } from "../portal/components/Badge";
import { Button } from "../portal/components/Button";
import { Checkbox } from "../portal/components/Checkbox";
import { EmptyState } from "../portal/components/EmptyState";
import { Link } from "../portal/components/Link";
import { LoadingSkeletonCard } from "../portal/components/LoadingSkeleton";
import { PortalCard } from "../portal/components/PortalCard";
import { formatPortalDate } from "../portal/validation";
import {
  CUSTOMER_GRANT_PURPOSES,
  acceptStaffInvitation,
  advanceStaffAutomationJob,
  approveStaffAutomationJob,
  cancelStaffAutomationJob,
  createOrganizationWithShop,
  createStaffApplication,
  createStaffAssignment,
  createStaffAutomationJob,
  createStaffDocumentUploadToken,
  createStaffInvitation,
  createStaffShop,
  linkStaffCustomerByEmail,
  loadStaffAutomationJobs,
  loadStaffWorkspace,
  loadStaffIntegrationRegistry,
  pauseStaffAutomationJob,
  resumeStaffAutomationJob,
  retryStaffAutomationJob,
  revokeStaffCustomerGrant,
  sendCustomerInvitationEmail,
  sendStaffApprovalCode,
  verifyStaffApprovalCode,
  deleteStaffApplicationField,
  recordStaffApplicationReview,
  recordStaffAssistedApproval,
  setStaffActiveOrganization,
  setStaffApplicationField,
  setStaffIntegrationEnablement,
  setStaffIntegrationKillSwitch,
  verifyStaffApplicationField,
  removeStaffAssignment,
  removeStaffMember,
  revokeStaffInvitation,
  sendStaffInvitationEmail,
  StaffDataError,
  submitStaffApplicationForReview,
  updateOrganization,
  updateOrganizationSettings,
  updateStaffMemberRole,
  type StaffApprovalOtpChannel,
  type StaffAutomationJob,
  type StaffDocumentUploadLink,
  type StaffIntegrationEntry,
  type StaffIntegrationRegistry,
  type StaffWorkspace,
} from "./api";
import { TextField } from "../portal/components/TextField";
import { QrPrintPanel } from "./QrPrintPanel";
import { StaffChatPanel } from "./StaffChatPanel";
import { WebsiteRegistryPanel } from "./WebsiteRegistryPanel";

type StaffPage =
  | "chat"
  | "overview"
  | "staff"
  | "customers"
  | "applications"
  | "autopilot"
  | "integrations"
  | "qrprint"
  | "website-registry"
  | "settings"
  | "not-found";

const CUSTOMER_GRANT_PURPOSE_LABELS: Record<string, string> = {
  "profile.read": "View profile (required)",
  "profile.write": "Update profile",
  "documents.read": "View documents",
  "documents.write": "Upload documents",
  "applications.manage": "Manage applications",
};

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  operator: "Operator",
  reviewer: "Reviewer",
};

const ROLE_OPTIONS = ["owner", "admin", "operator"] as const;

function StaffStateShell({
  maxWidth = "max-w-xl",
  children,
}: {
  maxWidth?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f4f7fb] p-4 text-slate-900 sm:p-6">
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to workspace content
      </a>
      <main id="app-main" tabIndex={-1} className={`mx-auto ${maxWidth} space-y-4 outline-none`}>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950">Business workspace</h1>
        {children}
      </main>
    </div>
  );
}

type ApplicationTask = {
  id: string;
  label: string;
  title: string;
  detail: string;
};

function buildApplicationTasks(
  role: StaffWorkspace["role"],
  applications: StaffWorkspace["applications"],
  fields: StaffWorkspace["applicationFields"],
): ApplicationTask[] {
  const tasks: ApplicationTask[] = [];

  for (const application of applications) {
    const applicationFields = fields.filter((field) => field.applicationId === application.id);

    if (role === "reviewer") {
      if (application.status !== "awaiting_internal_review") continue;
      const unverified = applicationFields.filter(
        (field) => field.verificationStatus === "unverified",
      ).length;
      if (unverified > 0) {
        tasks.push({
          id: `${application.id}-verify`,
          label: "Verification",
          title: `Verify ${unverified} unverified ${unverified === 1 ? "field" : "fields"}`,
          detail: `Check prepared fields for "${application.title}" before internal approval.`,
        });
      }
      tasks.push({
        id: `${application.id}-review`,
        label: "Internal review",
        title: "Record internal review decision",
        detail: `Review "${application.title}" and approve internally or request changes.`,
      });
      continue;
    }

    if (role !== "owner" && role !== "admin" && role !== "operator") continue;

    if (application.status === "awaiting_customer_approval") {
      tasks.push({
        id: `${application.id}-assisted-approval`,
        label: "Customer approval",
        title: "Record customer approval (assisted)",
        detail: `Show "${application.title}" to the customer, then record their approval to enable submit.`,
      });
      continue;
    }

    if (!["draft", "in_preparation", "changes_requested"].includes(application.status)) continue;

    if (applicationFields.length === 0) {
      tasks.push({
        id: `${application.id}-missing`,
        label: "Missing information",
        title: "Add missing application fields",
        detail: `"${application.title}" has no prepared fields yet.`,
      });
    }

    if (application.status === "changes_requested") {
      tasks.push({
        id: `${application.id}-changes`,
        label: "Changes requested",
        title: "Address requested changes",
        detail: `Update "${application.title}" and resubmit it for internal review.`,
      });
    }

    const rejected = applicationFields.filter(
      (field) => field.verificationStatus === "rejected",
    ).length;
    if (rejected > 0) {
      tasks.push({
        id: `${application.id}-rejected`,
        label: "Needs correction",
        title: "Fix rejected fields",
        detail: `${rejected} ${rejected === 1 ? "field was" : "fields were"} rejected during review for "${application.title}".`,
      });
    }

    if (
      applicationFields.length > 0 &&
      application.status !== "changes_requested" &&
      rejected === 0
    ) {
      tasks.push({
        id: `${application.id}-submit`,
        label: "Ready to submit",
        title: "Submit application for internal review",
        detail: `"${application.title}" has ${applicationFields.length} prepared ${applicationFields.length === 1 ? "field" : "fields"}.`,
      });
    }
  }

  return tasks;
}

function ApplicationFieldsPanel({
  applicationStatus,
  role,
  fields,
  busy,
  onSet,
  onDelete,
  onVerify,
}: {
  applicationStatus: string;
  role: StaffWorkspace["role"];
  fields: StaffWorkspace["applicationFields"];
  busy: boolean;
  onSet: (fieldKey: string, fieldValue: string) => void;
  onDelete: (fieldId: string) => void;
  onVerify: (fieldId: string, status: "verified" | "rejected") => void;
}) {
  const [fieldKey, setFieldKey] = useState("");
  const [fieldValue, setFieldValue] = useState("");
  const editable =
    ["owner", "admin", "operator"].includes(role) &&
    ["draft", "in_preparation", "changes_requested"].includes(applicationStatus);
  const canVerify = role === "reviewer" && applicationStatus === "awaiting_internal_review";

  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      <h3 className="text-sm font-semibold text-slate-900">Prepared fields</h3>
      {fields.length === 0 ? (
        <p className="mt-2 text-xs text-slate-600">No fields prepared yet.</p>
      ) : (
        <ul className="mt-2 space-y-2" aria-label="Prepared application fields">
          {fields.map((field) => (
            <li
              key={field.id}
              className="rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-700"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <span className="font-mono font-semibold text-slate-900">{field.fieldKey}</span>:{" "}
                  {field.fieldValue}
                </span>
                <span className="text-slate-600">{field.verificationStatus}</span>
              </div>
              {canVerify || editable ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {canVerify ? (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => onVerify(field.id, "verified")}
                      >
                        Verify
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => onVerify(field.id, "rejected")}
                      >
                        Reject
                      </Button>
                    </>
                  ) : null}
                  {editable ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => onDelete(field.id)}
                    >
                      Delete
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editable ? (
        <form
          className="mt-3 grid gap-3 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            onSet(fieldKey, fieldValue);
            setFieldKey("");
            setFieldValue("");
          }}
        >
          <TextField
            label="Field key"
            value={fieldKey}
            onChange={(event) => setFieldKey(event.target.value)}
            placeholder="full_name"
            disabled={busy}
            required
          />
          <TextField
            label="Field value"
            value={fieldValue}
            onChange={(event) => setFieldValue(event.target.value)}
            disabled={busy}
            required
          />
          <Button type="submit" variant="secondary" disabled={busy}>
            Save field
          </Button>
        </form>
      ) : null}
    </div>
  );
}

const NAV_ITEMS: Array<{
  id: Exclude<StaffPage, "not-found">;
  href: string;
  label: string;
  roles: readonly StaffWorkspace["role"][];
}> = [
  {
    id: "chat",
    href: "/app/chat",
    label: "Chat",
    roles: ["owner", "admin", "operator"],
  },
  {
    id: "overview",
    href: "/app",
    label: "Overview",
    roles: ["owner", "admin", "operator", "reviewer"],
  },
  { id: "staff", href: "/app/staff", label: "Staff", roles: ["owner", "admin"] },
  {
    id: "customers",
    href: "/app/customers",
    label: "Customers",
    roles: ["owner", "admin", "operator", "reviewer"],
  },
  {
    id: "applications",
    href: "/app/applications",
    label: "Applications",
    roles: ["owner", "admin", "operator", "reviewer"],
  },
  {
    id: "autopilot",
    href: "/app/autopilot",
    label: "Autopilot",
    roles: ["owner", "admin", "operator"],
  },
  {
    id: "integrations",
    href: "/app/integrations",
    label: "Integrations",
    roles: ["owner", "admin"],
  },
  {
    id: "qrprint",
    href: "/app/qrprint",
    label: "QR Print",
    roles: ["owner", "admin"],
  },
  {
    id: "website-registry",
    href: "/app/website-registry",
    label: "Website registry",
    roles: ["owner", "admin", "operator", "reviewer"],
  },
  { id: "settings", href: "/app/settings", label: "Settings", roles: ["owner", "admin"] },
];

function resolvePage(pathname: string): StaffPage {
  const normalized = pathname.replace(/\/+$/, "") || "/app";
  if (normalized === "/app") return "chat";
  if (normalized === "/app/overview") return "overview";
  if (normalized === "/app/chat") return "chat";
  if (normalized === "/app/staff") return "staff";
  if (normalized === "/app/customers") return "customers";
  if (normalized === "/app/applications") return "applications";
  if (normalized === "/app/autopilot") return "autopilot";
  if (normalized === "/app/integrations") return "integrations";
  if (normalized === "/app/qrprint") return "qrprint";
  if (normalized === "/app/website-registry") return "website-registry";
  if (normalized === "/app/settings") return "settings";
  return "not-found";
}

function truncateDiffValue(value: string, maxLength = 70): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

function newAutomationIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `ui-${crypto.randomUUID()}`;
  }

  return `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function automationStatusLabel(status: string): string {
  return status.replace(/_/g, " ");
}

function staffError(error: unknown): string {
  if (error instanceof StaffDataError) return error.message;
  return "We couldn't load the staff workspace. Please try again.";
}

function DocumentUploadQr({ value, label }: { value: string; label: string }) {
  let qr: ReturnType<typeof encodeQr>;
  try {
    qr = encodeQr(value, { ecc: "M", border: 2 });
  } catch {
    return (
      <p role="note" className="text-xs text-rose-700">
        QR code could not be generated. Copy the link below.
      </p>
    );
  }
  const segments: string[] = [];
  for (let y = 0; y < qr.data.length; y += 1) {
    const row = qr.data[y]!;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x]) segments.push(`M${x} ${y}h1v1h-1z`);
    }
  }
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      className="h-36 w-36 shrink-0 rounded-lg border border-slate-200 bg-white p-1"
      shapeRendering="crispEdges"
    >
      <rect width={qr.size} height={qr.size} fill="#ffffff" />
      <path d={segments.join("")} fill="#0f172a" />
    </svg>
  );
}

export function StaffApp({ pathname }: { pathname: string }) {
  const { configured, status, signOut } = useAuth();
  const [workspace, setWorkspace] = useState<StaffWorkspace | null>(null);
  const [loading, setLoading] = useState(configured && status === "authenticated");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ variant: "success" | "error"; message: string } | null>(
    null,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedCustomerId, setCopiedCustomerId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [roleDraft, setRoleDraft] = useState<Record<string, string>>({});
  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");
  const [orgBusy, setOrgBusy] = useState(false);
  const [switchingWorkspace, setSwitchingWorkspace] = useState(false);
  const [shopName, setShopName] = useState("");
  const [shopBusy, setShopBusy] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgSlug, setNewOrgSlug] = useState("");
  const [newOrgShopName, setNewOrgShopName] = useState("");
  const [newOrgBusy, setNewOrgBusy] = useState(false);
  const [linkCustomerEmail, setLinkCustomerEmail] = useState("");
  const [linkShopId, setLinkShopId] = useState("");
  const [linkLocalNumber, setLinkLocalNumber] = useState("");
  const [linkPurposes, setLinkPurposes] = useState<string[]>([...CUSTOMER_GRANT_PURPOSES]);
  const [linkCustomerBusy, setLinkCustomerBusy] = useState(false);
  const [revokingGrantId, setRevokingGrantId] = useState<string | null>(null);
  const [securityInvitationsEnabled, setSecurityInvitationsEnabled] = useState(true);
  const [securityMaxExpiryDays, setSecurityMaxExpiryDays] = useState("30");
  const [securityRetentionDays, setSecurityRetentionDays] = useState("365");
  const [securityBusy, setSecurityBusy] = useState(false);
  const [integrations, setIntegrations] = useState<StaffIntegrationRegistry | null>(null);
  const [integrationsLoading, setIntegrationsLoading] = useState(false);
  const [integrationsError, setIntegrationsError] = useState<string | null>(null);
  const [integrationBusyId, setIntegrationBusyId] = useState<string | null>(null);
  const [killSwitchReason, setKillSwitchReason] = useState<Record<string, string>>({});
  const [automationJobs, setAutomationJobs] = useState<StaffAutomationJob[] | null>(null);
  const [automationLoading, setAutomationLoading] = useState(false);
  const [automationError, setAutomationError] = useState<string | null>(null);
  const [automationBusyId, setAutomationBusyId] = useState<string | null>(null);
  const [instructionText, setInstructionText] = useState("");
  const [instructionCustomerId, setInstructionCustomerId] = useState("");
  const [instructionPreview, setInstructionPreview] = useState<ReturnType<
    typeof parseOperatorInstruction
  > | null>(null);
  const [automationInstructionError, setAutomationInstructionError] = useState<string | null>(null);
  const [automationActionReason, setAutomationActionReason] = useState<Record<string, string>>({});
  const [documentUploadLinks, setDocumentUploadLinks] = useState<
    Record<string, StaffDocumentUploadLink>
  >({});
  const [documentLinkBusyId, setDocumentLinkBusyId] = useState<string | null>(null);
  const [inviteAcceptToken, setInviteAcceptToken] = useState("");
  const [inviteAcceptBusy, setInviteAcceptBusy] = useState(false);
  const [inviteAcceptError, setInviteAcceptError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<StaffWorkspace["role"]>("operator");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [inviteManualText, setInviteManualText] = useState<string | null>(null);
  const [assignmentCustomerId, setAssignmentCustomerId] = useState("");
  const [assignmentMemberId, setAssignmentMemberId] = useState("");
  const [assignmentRole, setAssignmentRole] = useState<"operator">("operator");
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [appCustomerId, setAppCustomerId] = useState("");
  const [appTitle, setAppTitle] = useState("");
  const [appDestination, setAppDestination] = useState("");
  const [appBusy, setAppBusy] = useState(false);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [assistedApprovalNotes, setAssistedApprovalNotes] = useState<Record<string, string>>({});
  const [customerInviteBusyEmail, setCustomerInviteBusyEmail] = useState<string | null>(null);
  const [approvalOtps, setApprovalOtps] = useState<
    Record<
      string,
      {
        challengeId: string;
        expiresAt: string;
        channel: StaffApprovalOtpChannel;
        code: string;
        channels: Array<{ channel: string; maskedDestination: string; sent: boolean }>;
      }
    >
  >({});
  const [otpBusy, setOtpBusy] = useState<{
    applicationId: string;
    action: "send" | "verify";
  } | null>(null);
  const page = resolvePage(pathname);

  const loadWorkspace = useCallback(async () => {
    if (!configured || status !== "authenticated") {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setWorkspace(await loadStaffWorkspace());
    } catch (loadError) {
      setError(staffError(loadError));
    } finally {
      setLoading(false);
    }
  }, [configured, status]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const loadIntegrations = useCallback(async () => {
    if (
      !configured ||
      status !== "authenticated" ||
      page !== "integrations" ||
      workspace === null ||
      (workspace.role !== "owner" && workspace.role !== "admin")
    ) {
      return;
    }

    setIntegrationsLoading(true);
    setIntegrationsError(null);

    try {
      setIntegrations(await loadStaffIntegrationRegistry(workspace.organization.id));
    } catch (loadError) {
      setIntegrationsError(staffError(loadError));
    } finally {
      setIntegrationsLoading(false);
    }
  }, [configured, page, status, workspace]);

  useEffect(() => {
    void loadIntegrations();
  }, [loadIntegrations]);

  const loadAutomationJobs = useCallback(async () => {
    if (
      !configured ||
      status !== "authenticated" ||
      page !== "autopilot" ||
      workspace === null ||
      !["owner", "admin", "operator"].includes(workspace.role)
    ) {
      return;
    }

    setAutomationLoading(true);
    setAutomationError(null);

    try {
      setAutomationJobs(await loadStaffAutomationJobs());
    } catch (loadError) {
      setAutomationError(staffError(loadError));
    } finally {
      setAutomationLoading(false);
    }
  }, [configured, page, status, workspace]);

  useEffect(() => {
    void loadAutomationJobs();
  }, [loadAutomationJobs]);

  useEffect(() => {
    if (workspace !== null) {
      setOrgName(workspace.organization.name);
      setOrgSlug(workspace.organization.slug ?? "");
      setSecurityInvitationsEnabled(workspace.organizationSettings.invitationsEnabled);
      setSecurityMaxExpiryDays(String(workspace.organizationSettings.invitationMaxExpiryDays));
      setSecurityRetentionDays(String(workspace.organizationSettings.auditRetentionDays));
      setLinkShopId((current) =>
        workspace.shops.some((shop) => shop.id === current && shop.status === "active")
          ? current
          : (workspace.shops.find((shop) => shop.status === "active")?.id ?? ""),
      );
    }
  }, [workspace]);

  const runMemberAction = async (
    memberId: string,
    action: () => Promise<void>,
    success: string,
  ) => {
    setBusyId(memberId);
    setNotice(null);

    try {
      await action();
      setNotice({ variant: "success", message: success });
      setConfirmRemoveId(null);
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError ? actionError.message : "The staff action failed.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSwitchWorkspace = async (organizationId: string) => {
    if (workspace === null || organizationId === workspace.organization.id) return;
    setSwitchingWorkspace(true);
    setNotice(null);
    try {
      await setStaffActiveOrganization(organizationId);
      await loadWorkspace();
      navigate("/app");
    } catch (switchError) {
      setNotice({
        variant: "error",
        message:
          switchError instanceof StaffDataError
            ? switchError.message
            : "Could not switch organization. Please try again.",
      });
    } finally {
      setSwitchingWorkspace(false);
    }
  };

  const handleCreateShop = async () => {
    if (shopBusy) return;
    setShopBusy(true);
    setNotice(null);
    try {
      const created = await createStaffShop(shopName);
      setShopName("");
      setNotice({ variant: "success", message: `Shop created: ${created.name}.` });
      await loadWorkspace();
    } catch (shopError) {
      setNotice({
        variant: "error",
        message: shopError instanceof StaffDataError ? shopError.message : "Shop creation failed.",
      });
    } finally {
      setShopBusy(false);
    }
  };

  const handleCreateOrganization = async () => {
    if (newOrgBusy) return;
    setNewOrgBusy(true);
    setNotice(null);
    try {
      const created = await createOrganizationWithShop({
        name: newOrgName,
        slug: newOrgSlug,
        shopName: newOrgShopName,
      });
      setNewOrgName("");
      setNewOrgSlug("");
      setNewOrgShopName("");
      setNotice({
        variant: "success",
        message: `Organization created: ${created.name} with shop ${created.shopName}.`,
      });
      await loadWorkspace();
      navigate("/app");
    } catch (createError) {
      setNotice({
        variant: "error",
        message:
          createError instanceof StaffDataError
            ? createError.message
            : "Organization creation failed.",
      });
    } finally {
      setNewOrgBusy(false);
    }
  };

  const handleLinkCustomer = async () => {
    if (linkCustomerBusy) return;
    setLinkCustomerBusy(true);
    setNotice(null);
    try {
      const linked = await linkStaffCustomerByEmail({
        email: linkCustomerEmail,
        shopId: linkShopId,
        purposes: linkPurposes,
        ...(linkLocalNumber.trim().length === 0
          ? {}
          : { localCustomerNumber: linkLocalNumber.trim() }),
      });
      setLinkCustomerEmail("");
      setLinkLocalNumber("");
      setNotice({
        variant: "success",
        message: `Customer linked (${linked.email}). The customer must grant AI and external-submission consents in the portal Access & consent page.`,
      });
      await loadWorkspace();
    } catch (linkError) {
      setNotice({
        variant: "error",
        message:
          linkError instanceof StaffDataError
            ? linkError.message
            : "Customer linking failed. Please try again.",
      });
    } finally {
      setLinkCustomerBusy(false);
    }
  };

  const handleRevokeCustomerGrant = async (grantId: string) => {
    setRevokingGrantId(grantId);
    setNotice(null);
    try {
      await revokeStaffCustomerGrant(grantId);
      setNotice({ variant: "success", message: "Customer access grant revoked." });
      await loadWorkspace();
    } catch (revokeError) {
      setNotice({
        variant: "error",
        message:
          revokeError instanceof StaffDataError
            ? revokeError.message
            : "Could not revoke the customer access grant.",
      });
    } finally {
      setRevokingGrantId(null);
    }
  };

  const handleSendCustomerInvite = async (email: string) => {
    if (customerInviteBusyEmail !== null) return;
    setCustomerInviteBusyEmail(email);
    setNotice(null);
    try {
      const result = await sendCustomerInvitationEmail(email);
      setNotice({
        variant: "success",
        message: result.sent
          ? `Access invitation emailed to ${email}.`
          : `Customer invitation status: ${result.status}.`,
      });
    } catch (inviteError) {
      setNotice({
        variant: "error",
        message:
          inviteError instanceof StaffDataError
            ? inviteError.message
            : "Customer invitation email could not be sent.",
      });
    } finally {
      setCustomerInviteBusyEmail(null);
    }
  };

  const handleSendApprovalCode = async (applicationId: string) => {
    if (otpBusy !== null) return;
    const channel = approvalOtps[applicationId]?.channel ?? "any";
    setOtpBusy({ applicationId, action: "send" });
    setNotice(null);
    try {
      const sent = await sendStaffApprovalCode(applicationId, channel);
      setApprovalOtps((current) => ({
        ...current,
        [applicationId]: {
          challengeId: sent.challengeId,
          expiresAt: sent.expiresAt,
          channel,
          code: "",
          channels: sent.channels,
        },
      }));
      const destinations = sent.channels
        .filter((entry) => entry.sent)
        .map(
          (entry) => `${entry.channel === "email" ? "email" : "SMS"} (${entry.maskedDestination})`,
        )
        .join(", ");
      setNotice({
        variant: "success",
        message:
          destinations.length > 0
            ? `Approval code sent to ${destinations}. Ask the customer for the code.`
            : "Approval code sent to the customer.",
      });
    } catch (otpError) {
      setNotice({
        variant: "error",
        message:
          otpError instanceof StaffDataError
            ? otpError.message
            : "Approval code could not be sent.",
      });
    } finally {
      setOtpBusy(null);
    }
  };

  const handleVerifyApprovalCode = async (applicationId: string) => {
    if (otpBusy !== null) return;
    const otp = approvalOtps[applicationId];
    if (otp === undefined) {
      setNotice({
        variant: "error",
        message: "Send an approval code to the customer first.",
      });
      return;
    }
    const code = otp.code.trim();
    if (!/^\d{6}$/.test(code)) {
      setNotice({ variant: "error", message: "Enter the 6-digit approval code." });
      return;
    }
    setOtpBusy({ applicationId, action: "verify" });
    setNotice(null);
    try {
      await verifyStaffApprovalCode(applicationId, otp.challengeId, code);
      setApprovalOtps((current) => {
        const next = { ...current };
        delete next[applicationId];
        return next;
      });
      setNotice({
        variant: "success",
        message: "Customer approval recorded after one-time code verification.",
      });
      await loadWorkspace();
    } catch (otpError) {
      setNotice({
        variant: "error",
        message:
          otpError instanceof StaffDataError
            ? otpError.message
            : "Approval code could not be verified.",
      });
    } finally {
      setOtpBusy(null);
    }
  };

  const handleCreateInvitation = async () => {
    if (inviteBusy) return;
    setInviteBusy(true);
    setNotice(null);
    setInviteToken(null);
    setInviteManualText(null);

    try {
      const created = await createStaffInvitation(inviteEmail, inviteRole);
      setInviteEmail("");

      let notice: { variant: "success" | "error"; message: string } = {
        variant: "success",
        message: "Invitation created. Share the token securely; email delivery is not connected.",
      };
      try {
        const emailed = await sendStaffInvitationEmail({
          email: created.email,
          role: created.role,
          token: created.token,
          expiresAt: created.expiresAt,
        });
        if (emailed?.sent === true) {
          notice = {
            variant: "success",
            message: `Invitation created and emailed to ${created.email}.`,
          };
        } else {
          setInviteToken(created.token);
          if (emailed?.manualText !== undefined) {
            setInviteManualText(emailed.manualText);
            notice = {
              variant: "success",
              message:
                "Invitation created. Email delivery is not connected; copy and share the message securely.",
            };
          } else if (emailed !== null && emailed !== undefined) {
            setInviteManualText(emailed.manualText ?? null);
            notice = {
              variant: "success",
              message:
                "Invitation created. Share the token securely; email delivery is not connected.",
            };
          }
        }
      } catch {
        setInviteToken(created.token);
        notice = {
          variant: "error",
          message: "Invitation created, but the email could not be sent. Share the token securely.",
        };
      }

      setNotice(notice);
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Invitation creation failed.",
      });
    } finally {
      setInviteBusy(false);
    }
  };

  const handleRevokeInvitation = async (invitationId: string) => {
    setBusyId(invitationId);
    setNotice(null);
    try {
      await revokeStaffInvitation(invitationId);
      setNotice({ variant: "success", message: "Invitation revoked." });
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError ? actionError.message : "Invitation revoke failed.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyCustomerId = async (customerId: string) => {
    setNotice(null);
    try {
      if (typeof navigator === "undefined" || navigator.clipboard?.writeText === undefined) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(customerId);
      setCopiedCustomerId(customerId);
      setNotice({ variant: "success", message: "Customer ID copied." });
    } catch {
      setCopiedCustomerId(null);
      setNotice({
        variant: "error",
        message: "Could not copy Customer ID. Select the ID text and copy it manually.",
      });
    }
  };

  const handleCreateAssignment = async () => {
    if (assignmentBusy) return;
    setAssignmentBusy(true);
    setNotice(null);
    try {
      await createStaffAssignment(assignmentCustomerId.trim(), assignmentMemberId, assignmentRole);
      setAssignmentCustomerId("");
      setNotice({ variant: "success", message: "Customer assignment created." });
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Assignment creation failed.",
      });
    } finally {
      setAssignmentBusy(false);
    }
  };

  const handleRemoveAssignment = async (assignmentId: string) => {
    setBusyId(assignmentId);
    setNotice(null);
    try {
      await removeStaffAssignment(assignmentId);
      setNotice({ variant: "success", message: "Assignment removed." });
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Assignment removal failed.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateApplication = async () => {
    if (appBusy) return;
    setAppBusy(true);
    setNotice(null);
    try {
      await createStaffApplication(appCustomerId.trim(), appTitle, appDestination);
      setAppCustomerId("");
      setAppTitle("");
      setAppDestination("");
      setNotice({ variant: "success", message: "Application created." });
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Application creation failed.",
      });
    } finally {
      setAppBusy(false);
    }
  };

  const runApplicationAction = async (
    applicationId: string,
    action: () => Promise<void>,
    success: string,
  ) => {
    setBusyId(applicationId);
    setNotice(null);
    try {
      await action();
      setNotice({ variant: "success", message: success });
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Application action failed.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveOrganization = async () => {
    if (orgBusy) return;

    setOrgBusy(true);
    setNotice(null);

    try {
      await updateOrganization(orgName, orgSlug);
      setNotice({ variant: "success", message: "Organization settings saved." });
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Organization update failed.",
      });
    } finally {
      setOrgBusy(false);
    }
  };

  const handleSaveSecuritySettings = async () => {
    if (securityBusy) return;
    setSecurityBusy(true);
    setNotice(null);

    try {
      const maxExpiryDays = Number(securityMaxExpiryDays);
      const retentionDays = Number(securityRetentionDays);

      if (!Number.isInteger(maxExpiryDays) || !Number.isInteger(retentionDays)) {
        setNotice({
          variant: "error",
          message: "Enter whole numbers for the security and retention settings.",
        });
        return;
      }

      await updateOrganizationSettings(securityInvitationsEnabled, maxExpiryDays, retentionDays);
      setNotice({ variant: "success", message: "Security and retention settings saved." });
      await loadWorkspace();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Security settings update failed.",
      });
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleSetIntegrationEnablement = async (entry: StaffIntegrationEntry, enabled: boolean) => {
    if (integrationBusyId !== null) return;
    setIntegrationBusyId(entry.id);
    setNotice(null);

    try {
      await setStaffIntegrationEnablement(entry.id, enabled);
      setNotice({
        variant: "success",
        message: enabled
          ? `${entry.displayName} enabled for your organization.`
          : `${entry.displayName} disabled for your organization.`,
      });
      await loadIntegrations();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Integration enablement update failed.",
      });
    } finally {
      setIntegrationBusyId(null);
    }
  };

  const handleSetIntegrationKillSwitch = async (entry: StaffIntegrationEntry, active: boolean) => {
    if (integrationBusyId !== null) return;
    const reason = (killSwitchReason[entry.id] ?? "").trim();

    if (reason.length === 0) {
      setNotice({ variant: "error", message: "Enter a kill-switch reason first." });
      return;
    }

    setIntegrationBusyId(entry.id);
    setNotice(null);

    try {
      await setStaffIntegrationKillSwitch(entry.id, active, reason);
      setKillSwitchReason((current) => ({ ...current, [entry.id]: "" }));
      setNotice({
        variant: "success",
        message: active
          ? `Tenant kill switch activated for ${entry.displayName}.`
          : `Tenant kill switch deactivated for ${entry.displayName}.`,
      });
      await loadIntegrations();
    } catch (actionError) {
      setNotice({
        variant: "error",
        message:
          actionError instanceof StaffDataError
            ? actionError.message
            : "Kill-switch update failed.",
      });
    } finally {
      setIntegrationBusyId(null);
    }
  };

  const handlePreviewInstruction = () => {
    setAutomationInstructionError(null);

    try {
      setInstructionPreview(parseOperatorInstruction(instructionText));
    } catch {
      setInstructionPreview(null);
      setAutomationInstructionError("Enter an instruction between 1 and 2000 characters.");
    }
  };

  const handleCreateAutomationJob = async () => {
    if (automationBusyId !== null) return;
    const instruction = instructionText.trim();
    const customerId = instructionCustomerId.trim();

    if (instruction.length === 0) {
      setAutomationInstructionError("Enter an operator instruction first.");
      return;
    }

    if (customerId.length === 0) {
      setAutomationInstructionError("Enter the customer ID resolved for this instruction.");
      return;
    }

    setAutomationBusyId("create");
    setNotice(null);
    setAutomationInstructionError(null);

    try {
      const result = await createStaffAutomationJob({
        customerId,
        instruction,
        idempotencyKey: newAutomationIdempotencyKey(),
      });
      setNotice({
        variant: "success",
        message: result.created
          ? "Autopilot job created from the operator instruction."
          : "Existing autopilot job reused for this instruction.",
      });
      setInstructionText("");
      setInstructionCustomerId("");
      setInstructionPreview(null);
      await loadAutomationJobs();
    } catch (actionError) {
      setAutomationInstructionError(staffError(actionError));
    } finally {
      setAutomationBusyId(null);
    }
  };

  const handleAutomationAction = async (
    job: StaffAutomationJob,
    action: "pause" | "resume" | "retry" | "cancel" | "approve" | "advance",
  ) => {
    if (automationBusyId !== null) return;
    const reason = (automationActionReason[job.id] ?? "").trim();

    if (action === "pause" && reason.length === 0) {
      setNotice({ variant: "error", message: "Enter a reason before pausing the job." });
      return;
    }

    setAutomationBusyId(job.id);
    setNotice(null);

    try {
      if (action === "pause") {
        await pauseStaffAutomationJob(job.id, reason);
      } else if (action === "resume") {
        await resumeStaffAutomationJob(job.id);
      } else if (action === "retry") {
        await retryStaffAutomationJob(job.id);
      } else if (action === "approve") {
        await approveStaffAutomationJob(job.id);
      } else if (action === "advance") {
        await advanceStaffAutomationJob(job.id);
      } else {
        await cancelStaffAutomationJob(job.id, reason.length > 0 ? reason : undefined);
      }

      setAutomationActionReason((current) => ({ ...current, [job.id]: "" }));
      setNotice({
        variant: "success",
        message:
          action === "approve"
            ? "Autopilot job approved and queued for submission."
            : action === "advance"
              ? "Autopilot job advanced."
              : `Autopilot job ${action === "retry" ? "retry requested" : `${action}d`}.`,
      });
      await loadAutomationJobs();
    } catch (actionError) {
      setNotice({ variant: "error", message: staffError(actionError) });
    } finally {
      setAutomationBusyId(null);
    }
  };

  const handleCreateUploadLink = async (requestId: string) => {
    if (documentLinkBusyId !== null) return;
    setDocumentLinkBusyId(requestId);
    setNotice(null);
    try {
      const issued = await createStaffDocumentUploadToken(requestId);
      setDocumentUploadLinks((current) => ({ ...current, [requestId]: issued }));
      setNotice({
        variant: "success",
        message: "Document upload link created. Share it with the customer.",
      });
    } catch (linkError) {
      setNotice({ variant: "error", message: staffError(linkError) });
    } finally {
      setDocumentLinkBusyId(null);
    }
  };

  const handleAcceptInvitation = async () => {
    if (inviteAcceptBusy) return;
    const token = inviteAcceptToken.trim();
    if (token.length === 0) {
      setInviteAcceptError("Enter the invitation token you received.");
      return;
    }

    setInviteAcceptBusy(true);
    setInviteAcceptError(null);
    try {
      await acceptStaffInvitation(token);
      setInviteAcceptToken("");
      await loadWorkspace();
    } catch (actionError) {
      setInviteAcceptError(
        actionError instanceof StaffDataError
          ? actionError.message
          : "We couldn't accept that invitation. Please try again.",
      );
    } finally {
      setInviteAcceptBusy(false);
    }
  };

  const handleSignOut = async () => {
    const result = await signOut();
    if (result.error === undefined) {
      navigate("/");
    }
  };

  if (loading) {
    return (
      <StaffStateShell maxWidth="max-w-5xl">
        <div className="space-y-4">
          <LoadingSkeletonCard label="Loading staff workspace" />
          <LoadingSkeletonCard label="Loading organization details" />
        </div>
      </StaffStateShell>
    );
  }

  if (error !== null) {
    return (
      <StaffStateShell>
        <Alert variant="error" title="Workspace unavailable">
          {error}
        </Alert>
        <Button
          type="button"
          variant="portal"
          onClick={() => {
            void loadWorkspace();
          }}
        >
          Try again
        </Button>
      </StaffStateShell>
    );
  }

  if (workspace === null) {
    return (
      <StaffStateShell>
        <PortalCard>
          <EmptyState
            icon="shield"
            title="No active staff membership"
            description="This account is authenticated but is not linked to an active organization membership. Ask an organization Owner or Admin to invite you."
          />
          <form
            className="mt-5 space-y-3 border-t border-slate-200 pt-5"
            onSubmit={(event) => {
              event.preventDefault();
              void handleAcceptInvitation();
            }}
          >
            <TextField
              label="Invitation token"
              value={inviteAcceptToken}
              onChange={(event) => setInviteAcceptToken(event.target.value)}
              hint="Paste the one-time token shared by your organization Owner or Admin."
              disabled={inviteAcceptBusy}
              required
            />
            {inviteAcceptError === null ? null : (
              <Alert variant="error" title="Invitation">
                {inviteAcceptError}
              </Alert>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="portal" loading={inviteAcceptBusy}>
                Accept invitation
              </Button>
              <Button type="button" variant="secondary" onClick={() => void handleSignOut()}>
                Sign out
              </Button>
            </div>
          </form>
        </PortalCard>
      </StaffStateShell>
    );
  }

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(workspace.role));
  const effectivePage = page === "chat" && workspace.role === "reviewer" ? "overview" : page;
  const applicationTasks = buildApplicationTasks(
    workspace.role,
    workspace.applications,
    workspace.applicationFields,
  );
  const pageTitle =
    effectivePage === "not-found"
      ? "Page not found"
      : (NAV_ITEMS.find((item) => item.id === effectivePage)?.label ?? "Workspace");
  const integrationEntries = integrations?.entries ?? [];
  const activeRegistrySwitches =
    integrations === null
      ? []
      : Array.from(
          new Map(
            integrations.entries
              .flatMap((entry) => entry.killSwitches)
              .map((killSwitch) => [killSwitch.id, killSwitch]),
          ).values(),
        );
  const platformSwitches = activeRegistrySwitches.filter(
    (killSwitch) => killSwitch.scope === "global" || killSwitch.scope === "integration",
  );
  const tenantWideSwitches = activeRegistrySwitches.filter(
    (killSwitch) => killSwitch.scope === "tenant" && killSwitch.integrationId === null,
  );

  if (effectivePage === "chat" && workspace.role !== "reviewer") {
    const chatTools = visibleNav
      .filter((item) => item.id !== "chat")
      .map((item) => ({ label: item.label, href: item.href, active: false }));
    const chatUserName =
      workspace.members.find((member) => member.id === workspace.membershipId)?.displayName ??
      "Staff";
    return (
      <div className="h-dvh overflow-hidden bg-[#f6f7f9] text-slate-900">
        <a
          href="#app-main"
          className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
        >
          Skip to workspace content
        </a>
        <main id="app-main" tabIndex={-1} className="relative h-full outline-none">
          {notice === null ? null : (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-50 mx-auto w-full max-w-md px-4">
              <div className="pointer-events-auto shadow-lg">
                <Alert variant={notice.variant} title="Staff action">
                  {notice.message}
                </Alert>
              </div>
            </div>
          )}
          <StaffChatPanel
            organizationName={workspace.organization.name}
            roleLabel={ROLE_LABELS[workspace.role] ?? workspace.role}
            userName={chatUserName}
            workspaces={workspace.workspaces}
            activeWorkspaceId={workspace.organization.id}
            onSwitchWorkspace={(organizationId) => void handleSwitchWorkspace(organizationId)}
            switchingWorkspace={switchingWorkspace}
            tools={chatTools}
            onSignOut={() => void handleSignOut()}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-900">
      <a
        href="#app-main"
        className="sr-only z-50 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to workspace content
      </a>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-blue-700">
              Business workspace
            </p>
            <h1 className="truncate text-lg font-semibold tracking-tight text-slate-950">
              {workspace.organization.name}
            </h1>
            <p className="text-xs text-slate-600">
              {ROLE_LABELS[workspace.role] ?? workspace.role} · {workspace.organization.status}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {workspace.workspaces.length > 1 ? (
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <span className="sr-only">Switch organization</span>
                <select
                  aria-label="Switch organization"
                  value={workspace.organization.id}
                  onChange={(event) => void handleSwitchWorkspace(event.target.value)}
                  disabled={switchingWorkspace}
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  {workspace.workspaces.map((entry) => (
                    <option key={entry.organizationId} value={entry.organizationId}>
                      {entry.organizationName} ({ROLE_LABELS[entry.role] ?? entry.role})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <Link
              href="/portal"
              className="inline-flex min-h-11 items-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Customer portal
            </Link>
            <Button type="button" variant="secondary" onClick={() => void handleSignOut()}>
              Sign out
            </Button>
          </div>
        </div>
        <nav aria-label="Business workspace" className="mx-auto max-w-6xl px-4 sm:px-6">
          {workspace.role === "reviewer" ? (
            <ul className="flex flex-wrap gap-1 pb-2">
              {visibleNav.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium ${
                      effectivePage === item.id
                        ? "bg-blue-50 text-blue-800"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-wrap items-center gap-2 pb-2">
              {visibleNav
                .filter((item) => item.id === "chat")
                .map((item) => (
                  <Link
                    key={item.id}
                    href={item.href}
                    className={`inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold ${
                      effectivePage === item.id
                        ? "bg-gradient-to-r from-slate-900 to-blue-900 text-white shadow-sm"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {item.label}
                  </Link>
                ))}
              <details className="relative">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600 hover:bg-slate-50">
                  More tools
                </summary>
                <div className="absolute left-0 z-30 mt-2 flex min-w-48 flex-col rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                  {visibleNav
                    .filter((item) => item.id !== "chat")
                    .map((item) => (
                      <Link
                        key={item.id}
                        href={item.href}
                        className={`rounded-lg px-3 py-2 text-sm ${
                          effectivePage === item.id
                            ? "bg-blue-50 font-semibold text-blue-800"
                            : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        }`}
                      >
                        {item.label}
                      </Link>
                    ))}
                </div>
              </details>
            </div>
          )}
        </nav>
      </header>

      <main
        id="app-main"
        tabIndex={-1}
        className="mx-auto max-w-6xl space-y-6 px-4 py-8 outline-none sm:px-6"
      >
        {effectivePage === "chat" ? null : (
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">
              {pageTitle}
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
              {effectivePage === "qrprint"
                ? "দোকানের QR Print সংযোগ, কাস্টমার QR/লিংক, আজকের হিসাব, অর্ডার ও দাম এক জায়গায় দেখুন।"
                : "Organization-scoped staff workspace. Server-side RLS and future API authorization remain authoritative."}
            </p>
          </div>
        )}

        {notice === null ? null : (
          <Alert variant={notice.variant} title="Staff action">
            {notice.message}
          </Alert>
        )}

        {effectivePage === "overview" ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <PortalCard title="Members">
                <p className="text-2xl font-semibold text-slate-950">{workspace.members.length}</p>
                <p className="mt-1 text-xs text-slate-600">In this organization</p>
              </PortalCard>
              <PortalCard title="Customer assignments">
                <p className="text-2xl font-semibold text-slate-950">
                  {workspace.assignments.length}
                </p>
                <p className="mt-1 text-xs text-slate-600">Visible to your role</p>
              </PortalCard>
              <PortalCard title="Shops">
                <p className="text-2xl font-semibold text-slate-950">{workspace.shops.length}</p>
                <p className="mt-1 text-xs text-slate-600">Configured shops</p>
              </PortalCard>
              <PortalCard title="Invitations">
                <p className="text-2xl font-semibold text-slate-950">
                  {workspace.invitations.length}
                </p>
                <p className="mt-1 text-xs text-slate-600">Visible to owner/admin</p>
              </PortalCard>
            </div>
            <Alert variant="info" title="Server-validated actions">
              Role changes, invitations, customer assignments, and application workflows run through
              server-validated RPCs under RLS. Organization Owners and Admins can review security
              settings and the immutable audit trail under Settings.
            </Alert>
          </>
        ) : null}

        {effectivePage === "staff" ? (
          <>
            <PortalCard
              title="Organization members"
              description="People mapped to this organization."
            >
              {workspace.members.length === 0 ? (
                <EmptyState
                  icon="profile"
                  title="No members"
                  description="No staff members were returned."
                />
              ) : (
                <ul className="space-y-3" aria-label="Organization members">
                  {workspace.members.map((member) => (
                    <li
                      key={member.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900">
                          {member.displayName ?? "Unnamed member"}
                        </span>
                        <span className="text-xs text-slate-600">
                          {ROLE_LABELS[member.role] ?? member.role} · {member.status} · Added{" "}
                          {formatPortalDate(member.createdAt)}
                        </span>
                      </div>
                      {member.status !== "removed" ? (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <label className="sr-only" htmlFor={`role-${member.id}`}>
                            Role for {member.displayName ?? "member"}
                          </label>
                          <select
                            id={`role-${member.id}`}
                            value={roleDraft[member.id] ?? member.role}
                            onChange={(event) =>
                              setRoleDraft((current) => ({
                                ...current,
                                [member.id]: event.target.value,
                              }))
                            }
                            disabled={busyId !== null}
                            className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                          >
                            {ROLE_OPTIONS.map((role) => (
                              <option key={role} value={role}>
                                {ROLE_LABELS[role]}
                              </option>
                            ))}
                          </select>
                          <Button
                            type="button"
                            variant="secondary"
                            loading={busyId === member.id}
                            disabled={busyId !== null}
                            onClick={() =>
                              void runMemberAction(
                                member.id,
                                () =>
                                  updateStaffMemberRole(
                                    member.id,
                                    (roleDraft[member.id] ?? member.role) as StaffWorkspace["role"],
                                  ),
                                "Staff role updated.",
                              )
                            }
                          >
                            Update role
                          </Button>
                          {member.id === workspace.membershipId ? null : confirmRemoveId ===
                            member.id ? (
                            <>
                              <Button
                                type="button"
                                variant="danger"
                                loading={busyId === member.id}
                                disabled={busyId !== null}
                                onClick={() =>
                                  void runMemberAction(
                                    member.id,
                                    () => removeStaffMember(member.id),
                                    "Staff member removed.",
                                  )
                                }
                              >
                                Confirm remove
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyId !== null}
                                onClick={() => setConfirmRemoveId(null)}
                              >
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={busyId !== null}
                              onClick={() => setConfirmRemoveId(member.id)}
                            >
                              Remove
                            </Button>
                          )}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </PortalCard>
            <PortalCard
              title="Staff invitations"
              description="Only Owner/Admin can view or create invitations. Email delivery is not connected; share tokens securely."
            >
              {workspace.invitations.length === 0 ? (
                <EmptyState
                  icon="mail"
                  title="No invitations"
                  description="No invitations are visible for this organization."
                />
              ) : (
                <ul className="space-y-3" aria-label="Organization invitations">
                  {workspace.invitations.map((invitation) => (
                    <li
                      key={invitation.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-700"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <span className="font-semibold text-slate-900">{invitation.email}</span> ·{" "}
                          {ROLE_LABELS[invitation.role] ?? invitation.role} · {invitation.status} ·
                          expires {formatPortalDate(invitation.expiresAt)}
                        </span>
                        {invitation.status === "pending" ? (
                          <Button
                            type="button"
                            variant="secondary"
                            loading={busyId === invitation.id}
                            disabled={busyId !== null}
                            onClick={() => void handleRevokeInvitation(invitation.id)}
                          >
                            Revoke
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <form
                className="mt-5 space-y-4 border-t border-slate-200 pt-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleCreateInvitation();
                }}
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label="Invitation email"
                    type="email"
                    value={inviteEmail}
                    onChange={(event) => setInviteEmail(event.target.value)}
                    disabled={inviteBusy}
                    required
                  />
                  <div>
                    <label
                      htmlFor="invite-role"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Invitation role
                    </label>
                    <select
                      id="invite-role"
                      value={inviteRole}
                      onChange={(event) =>
                        setInviteRole(event.target.value as StaffWorkspace["role"])
                      }
                      disabled={inviteBusy}
                      className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                    >
                      {ROLE_OPTIONS.map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <Button type="submit" variant="portal" loading={inviteBusy}>
                  Create invitation
                </Button>
                {inviteToken === null ? null : (
                  <Alert variant="success" title="Invitation token (share securely)">
                    <code className="break-all text-xs">{inviteToken}</code>
                  </Alert>
                )}
                {inviteManualText === null ? null : (
                  <Alert variant="info" title="Invitation message (copy and send securely)">
                    <pre className="whitespace-pre-wrap break-words font-sans text-xs">
                      {inviteManualText}
                    </pre>
                  </Alert>
                )}
              </form>
            </PortalCard>
          </>
        ) : null}

        {effectivePage === "customers" ? (
          <>
            <PortalCard
              title="Linked customers"
              description="Customers linked to your organization with an active profile.read grant. Copy the Customer ID for application or autopilot forms."
            >
              {workspace.customers.length === 0 ? (
                <EmptyState
                  icon="profile"
                  title="No linked customers yet"
                  description="Linked customers appear here once your organization has an active customer link and profile.read access grant."
                />
              ) : (
                <ul className="space-y-3" aria-label="Linked customers">
                  {workspace.customers.map((customer) => (
                    <li
                      key={customer.customerId}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">
                            {customer.displayName}
                          </p>
                          <p className="mt-1 text-xs text-slate-600">
                            {customer.email ?? "Email not in profile"}
                            {customer.phone === null ? "" : ` · ${customer.phone}`}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => void handleCopyCustomerId(customer.customerId)}
                            aria-label={`Copy customer ID for ${customer.displayName}`}
                          >
                            {copiedCustomerId === customer.customerId
                              ? "Copied"
                              : "Copy customer ID"}
                          </Button>
                          {(workspace.role === "owner" || workspace.role === "admin") &&
                          customer.email !== null ? (
                            <Button
                              type="button"
                              variant="secondary"
                              loading={customerInviteBusyEmail === customer.email}
                              disabled={customerInviteBusyEmail !== null}
                              onClick={() => void handleSendCustomerInvite(customer.email!)}
                              aria-label={`Email access invite to ${customer.displayName}`}
                            >
                              Email access invite
                            </Button>
                          ) : null}
                          {(workspace.role === "owner" || workspace.role === "admin") &&
                          customer.grantId !== null ? (
                            <Button
                              type="button"
                              variant="secondary"
                              loading={revokingGrantId === customer.grantId}
                              disabled={revokingGrantId !== null}
                              onClick={() => void handleRevokeCustomerGrant(customer.grantId!)}
                              aria-label={`Revoke access for ${customer.displayName}`}
                            >
                              Revoke access
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      <div className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Customer ID
                        </p>
                        <code className="mt-0.5 block break-all text-xs text-slate-900">
                          {customer.customerId}
                        </code>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-slate-600">
                        {[customer.shopName, customer.localCustomerNumber]
                          .filter((item): item is string => item !== null && item.length > 0)
                          .join(" · ")}
                        {customer.grantPurposes.length === 0
                          ? ""
                          : ` · Access: ${customer.grantPurposes.join(", ")}`}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {workspace.role === "owner" ||
              workspace.role === "admin" ||
              workspace.role === "operator" ? (
                <form
                  className="mt-5 space-y-4 border-t border-slate-200 pt-5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleLinkCustomer();
                  }}
                >
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Link customer &amp; grant access
                    </h3>
                    <p className="mt-1 text-xs leading-5 text-slate-600">
                      Enter the email the customer uses to sign in to the portal. Linking grants the
                      selected access purposes; the customer then grants AI and external-submission
                      consents in the portal Access &amp; consent page. Operators who link a
                      customer are automatically assigned to that customer.
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      label="Customer login email"
                      type="email"
                      value={linkCustomerEmail}
                      onChange={(event) => setLinkCustomerEmail(event.target.value)}
                      disabled={linkCustomerBusy}
                      required
                    />
                    <TextField
                      label="Local customer number (optional)"
                      value={linkLocalNumber}
                      onChange={(event) => setLinkLocalNumber(event.target.value)}
                      disabled={linkCustomerBusy}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="link-customer-shop"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Shop
                    </label>
                    <select
                      id="link-customer-shop"
                      value={linkShopId}
                      onChange={(event) => setLinkShopId(event.target.value)}
                      disabled={linkCustomerBusy}
                      className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                      required
                    >
                      <option value="">Select an active shop</option>
                      {workspace.shops
                        .filter((shop) => shop.status === "active")
                        .map((shop) => (
                          <option key={shop.id} value={shop.id}>
                            {shop.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <fieldset>
                    <legend className="text-sm font-medium text-slate-700">Access purposes</legend>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {CUSTOMER_GRANT_PURPOSES.map((purpose) => (
                        <Checkbox
                          key={purpose}
                          label={CUSTOMER_GRANT_PURPOSE_LABELS[purpose] ?? purpose}
                          checked={linkPurposes.includes(purpose)}
                          disabled={linkCustomerBusy || purpose === "profile.read"}
                          onChange={(event) =>
                            setLinkPurposes((current) =>
                              event.target.checked
                                ? [...current, purpose]
                                : current.filter((entry) => entry !== purpose),
                            )
                          }
                        />
                      ))}
                    </div>
                  </fieldset>
                  <Button
                    type="submit"
                    variant="portal"
                    loading={linkCustomerBusy}
                    disabled={linkShopId.length === 0}
                  >
                    Link customer &amp; grant access
                  </Button>
                </form>
              ) : null}
            </PortalCard>
            <PortalCard
              title="Customer assignments"
              description="Assignments visible to your role. Customer profile access requires an active shop grant and API."
            >
              {workspace.assignments.length === 0 ? (
                <EmptyState
                  icon="profile"
                  title="No customer assignments"
                  description="Assignments will appear when an Owner or Admin assigns customers."
                />
              ) : (
                <ul className="space-y-3" aria-label="Customer assignments">
                  {workspace.assignments.map((assignment) => (
                    <li
                      key={assignment.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-700"
                    >
                      <span className="font-mono text-slate-900">
                        Customer {assignment.customerId.slice(0, 8)}…
                      </span>
                      <span>
                        {assignment.assignmentRole} · assigned{" "}
                        {formatPortalDate(assignment.createdAt)}
                      </span>
                      {workspace.role === "owner" || workspace.role === "admin" ? (
                        <Button
                          type="button"
                          variant="secondary"
                          loading={busyId === assignment.id}
                          disabled={busyId !== null}
                          onClick={() => void handleRemoveAssignment(assignment.id)}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {workspace.role === "owner" || workspace.role === "admin" ? (
                <form
                  className="mt-5 space-y-4 border-t border-slate-200 pt-5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleCreateAssignment();
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-3">
                    <TextField
                      label="Customer ID"
                      value={assignmentCustomerId}
                      onChange={(event) => setAssignmentCustomerId(event.target.value)}
                      hint="Global Customer UUID"
                      disabled={assignmentBusy}
                      required
                    />
                    <div>
                      <label
                        htmlFor="assignment-member"
                        className="block text-sm font-medium text-slate-700"
                      >
                        Assignee
                      </label>
                      <select
                        id="assignment-member"
                        value={assignmentMemberId}
                        onChange={(event) => {
                          const memberId = event.target.value;
                          setAssignmentMemberId(memberId);
                          const member = workspace.members.find((item) => item.id === memberId);
                          if (member?.role === "operator") {
                            setAssignmentRole(member.role);
                          }
                        }}
                        disabled={assignmentBusy}
                        className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                        required
                      >
                        <option value="">Select member</option>
                        {workspace.members
                          .filter(
                            (member) => member.status === "active" && member.role === "operator",
                          )
                          .map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.displayName ?? member.id} ({member.role})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="assignment-role"
                        className="block text-sm font-medium text-slate-700"
                      >
                        Assignment role
                      </label>
                      <select
                        id="assignment-role"
                        value={assignmentRole}
                        onChange={(event) => setAssignmentRole(event.target.value as "operator")}
                        disabled={assignmentBusy}
                        className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                      >
                        <option value="operator">Operator</option>
                      </select>
                    </div>
                  </div>
                  <Button type="submit" variant="portal" loading={assignmentBusy}>
                    Add assignment
                  </Button>
                </form>
              ) : null}
            </PortalCard>
          </>
        ) : null}

        {effectivePage === "applications" ? (
          <>
            <PortalCard
              title="Task queue"
              description="Derived from application status and field verification state for your role."
            >
              {applicationTasks.length === 0 ? (
                <EmptyState
                  icon="checkCircle"
                  title="No open tasks for your role"
                  description="Missing fields, requested changes, verifications, and reviews will appear here."
                />
              ) : (
                <ul className="space-y-3" aria-label="Application task queue">
                  {applicationTasks.map((task) => (
                    <li
                      key={task.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">{task.title}</span>
                        <Badge tone="neutral">{task.label}</Badge>
                      </div>
                      <p className="mt-1 text-xs leading-5 text-slate-600">{task.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
            </PortalCard>
            <PortalCard
              title="Applications"
              description="Staff-visible applications for customers in your organization or assignments."
            >
              {workspace.applications.length === 0 ? (
                <EmptyState
                  icon="applications"
                  title="No applications yet"
                  description="Create an application for an assigned customer or wait for an Operator to prepare one."
                />
              ) : (
                <ul className="space-y-3" aria-label="Staff applications">
                  {workspace.applications.map((application) => (
                    <li
                      key={application.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {application.title}
                        </span>
                        <span className="text-xs text-slate-600">
                          {application.status.replaceAll("_", " ")} · Customer{" "}
                          {application.customerId.slice(0, 8)}…
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Destination: {application.destinationName}
                      </p>
                      {(() => {
                        const reviews = workspace.applicationReviews.filter(
                          (review) => review.applicationId === application.id,
                        );
                        if (reviews.length === 0) return null;
                        return (
                          <div className="mt-4 border-t border-slate-200 pt-4">
                            <h3 className="text-sm font-semibold text-slate-900">
                              Internal review history
                            </h3>
                            <ol
                              className="mt-2 space-y-2"
                              aria-label={`Internal review history for ${application.title}`}
                            >
                              {reviews.map((review) => {
                                const reviewer = workspace.members.find(
                                  (member) => member.id === review.reviewerMemberId,
                                );
                                return (
                                  <li key={review.id} className="text-xs leading-5 text-slate-700">
                                    <span className="font-semibold">
                                      {review.decision === "approved"
                                        ? "Approved internally"
                                        : "Changes requested"}
                                    </span>
                                    {" · "}
                                    {reviewer?.displayName ?? "Reviewer"}
                                    {" · "}
                                    {formatPortalDate(review.createdAt)}
                                    {review.note ? ` · ${review.note}` : ""}
                                  </li>
                                );
                              })}
                            </ol>
                          </div>
                        );
                      })()}
                      <ApplicationFieldsPanel
                        applicationStatus={application.status}
                        role={workspace.role}
                        fields={workspace.applicationFields.filter(
                          (field) => field.applicationId === application.id,
                        )}
                        busy={busyId !== null}
                        onSet={(fieldKey, fieldValue) =>
                          void runApplicationAction(
                            application.id,
                            () => setStaffApplicationField(application.id, fieldKey, fieldValue),
                            "Application field saved.",
                          )
                        }
                        onDelete={(fieldId) =>
                          void runApplicationAction(
                            application.id,
                            () => deleteStaffApplicationField(fieldId),
                            "Application field deleted.",
                          )
                        }
                        onVerify={(fieldId, status) =>
                          void runApplicationAction(
                            application.id,
                            () => verifyStaffApplicationField(fieldId, status),
                            status === "verified" ? "Field verified." : "Field rejected.",
                          )
                        }
                      />
                      {workspace.role !== "reviewer" &&
                      ["draft", "in_preparation", "changes_requested"].includes(
                        application.status,
                      ) ? (
                        <div className="mt-3">
                          <Button
                            type="button"
                            variant="secondary"
                            loading={busyId === application.id}
                            disabled={busyId !== null}
                            onClick={() =>
                              void runApplicationAction(
                                application.id,
                                () => submitStaffApplicationForReview(application.id),
                                "Application submitted for internal review.",
                              )
                            }
                          >
                            Submit for review
                          </Button>
                        </div>
                      ) : null}
                      {workspace.role !== "reviewer" &&
                      application.status === "awaiting_customer_approval" ? (
                        <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                          <p className="text-xs leading-5 text-slate-600">
                            Show the final application to the customer. When the customer approves,
                            record their assisted approval here to enable submission.
                          </p>
                          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                            <p className="text-xs leading-5 text-slate-600">
                              Send a one-time approval code to the customer&apos;s email or mobile.
                              The customer reads the code to you; enter it here to record verified
                              approval.
                            </p>
                            <div className="flex flex-wrap items-end gap-2">
                              <div className="min-w-[160px]">
                                <label
                                  htmlFor={`otp-channel-${application.id}`}
                                  className="block text-xs font-medium text-slate-700"
                                >
                                  Code delivery
                                </label>
                                <select
                                  id={`otp-channel-${application.id}`}
                                  value={approvalOtps[application.id]?.channel ?? "any"}
                                  onChange={(event) => {
                                    const channel = event.target.value as StaffApprovalOtpChannel;
                                    setApprovalOtps((current) => {
                                      const existing = current[application.id];
                                      return {
                                        ...current,
                                        [application.id]: {
                                          challengeId: existing?.challengeId ?? "",
                                          expiresAt: existing?.expiresAt ?? "",
                                          channels: existing?.channels ?? [],
                                          code: existing?.code ?? "",
                                          channel,
                                        },
                                      };
                                    });
                                  }}
                                  disabled={otpBusy !== null}
                                  className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                                >
                                  <option value="any">Auto (email/SMS)</option>
                                  <option value="email">Email</option>
                                  <option value="sms">SMS</option>
                                </select>
                              </div>
                              <Button
                                type="button"
                                variant="secondary"
                                loading={
                                  otpBusy?.applicationId === application.id &&
                                  otpBusy.action === "send"
                                }
                                disabled={otpBusy !== null}
                                onClick={() => void handleSendApprovalCode(application.id)}
                              >
                                Send approval code
                              </Button>
                            </div>
                            {approvalOtps[application.id]?.challengeId ? (
                              <div className="space-y-2 border-t border-slate-200 pt-2">
                                <p className="text-xs leading-5 text-slate-600">
                                  Code sent to{" "}
                                  {approvalOtps[application.id]!.channels.filter(
                                    (entry) => entry.sent,
                                  )
                                    .map((entry) => `${entry.channel} (${entry.maskedDestination})`)
                                    .join(", ") || "the customer"}
                                  . Expires{" "}
                                  {formatPortalDate(approvalOtps[application.id]!.expiresAt)}.
                                </p>
                                <TextField
                                  label={`Approval code for ${application.title}`}
                                  value={approvalOtps[application.id]!.code}
                                  onChange={(event) => {
                                    const value = event.target.value;
                                    setApprovalOtps((current) => {
                                      const existing = current[application.id];
                                      if (existing === undefined) return current;
                                      return {
                                        ...current,
                                        [application.id]: { ...existing, code: value },
                                      };
                                    });
                                  }}
                                  disabled={otpBusy !== null}
                                />
                                <Button
                                  type="button"
                                  variant="portal"
                                  loading={
                                    otpBusy?.applicationId === application.id &&
                                    otpBusy.action === "verify"
                                  }
                                  disabled={otpBusy !== null}
                                  onClick={() => void handleVerifyApprovalCode(application.id)}
                                >
                                  Verify code &amp; record approval
                                </Button>
                              </div>
                            ) : null}
                          </div>
                          <TextField
                            label={`Assisted approval note for ${application.title}`}
                            value={assistedApprovalNotes[application.id] ?? ""}
                            onChange={(event) =>
                              setAssistedApprovalNotes((current) => ({
                                ...current,
                                [application.id]: event.target.value,
                              }))
                            }
                            disabled={busyId !== null}
                          />
                          <Button
                            type="button"
                            variant="portal"
                            loading={busyId === application.id}
                            disabled={busyId !== null}
                            onClick={() =>
                              void runApplicationAction(
                                application.id,
                                () =>
                                  recordStaffAssistedApproval(
                                    application.id,
                                    assistedApprovalNotes[application.id] ?? "",
                                  ),
                                "Customer approval recorded (operator-attested).",
                              )
                            }
                          >
                            Customer approved (assisted)
                          </Button>
                        </div>
                      ) : null}
                      {workspace.role === "reviewer" &&
                      application.status === "awaiting_internal_review" ? (
                        <div className="mt-3 space-y-2">
                          <TextField
                            label={`Review note for ${application.title}`}
                            value={reviewNotes[application.id] ?? ""}
                            onChange={(event) =>
                              setReviewNotes((current) => ({
                                ...current,
                                [application.id]: event.target.value,
                              }))
                            }
                            disabled={busyId !== null}
                          />
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="portal"
                              loading={busyId === application.id}
                              disabled={busyId !== null}
                              onClick={() =>
                                void runApplicationAction(
                                  application.id,
                                  () =>
                                    recordStaffApplicationReview(
                                      application.id,
                                      "approved",
                                      reviewNotes[application.id] ?? "",
                                    ),
                                  "Internal review approved. Operator can now record assisted customer approval.",
                                )
                              }
                            >
                              Approve internally
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              loading={busyId === application.id}
                              disabled={busyId !== null}
                              onClick={() =>
                                void runApplicationAction(
                                  application.id,
                                  () =>
                                    recordStaffApplicationReview(
                                      application.id,
                                      "changes_requested",
                                      reviewNotes[application.id] ?? "",
                                    ),
                                  "Changes requested.",
                                )
                              }
                            >
                              Request changes
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {workspace.role === "owner" ||
              workspace.role === "admin" ||
              workspace.role === "operator" ? (
                <form
                  className="mt-5 space-y-4 border-t border-slate-200 pt-5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleCreateApplication();
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-3">
                    <TextField
                      label="Application customer ID"
                      value={appCustomerId}
                      onChange={(event) => setAppCustomerId(event.target.value)}
                      hint="Global Customer UUID"
                      disabled={appBusy}
                      required
                    />
                    <TextField
                      label="Application title"
                      value={appTitle}
                      onChange={(event) => setAppTitle(event.target.value)}
                      disabled={appBusy}
                      required
                    />
                    <TextField
                      label="Destination"
                      value={appDestination}
                      onChange={(event) => setAppDestination(event.target.value)}
                      disabled={appBusy}
                      required
                    />
                  </div>
                  <Button type="submit" variant="portal" loading={appBusy}>
                    Create application
                  </Button>
                </form>
              ) : null}
            </PortalCard>
          </>
        ) : null}

        {effectivePage === "autopilot" ? (
          !["owner", "admin", "operator"].includes(workspace.role) ? (
            <Alert variant="error" title="Operator role required">
              Only Owners, Admins, and Operators can use the Autopilot console.
            </Alert>
          ) : (
            <>
              <Alert variant="info" title="AI Application Autopilot">
                Send one operator instruction to create a durable, resumable job. The orchestrator
                records each stage, pauses for missing documents or optional exact-snapshot
                approval, and supports pause/resume/retry/cancel with an audit timeline.
              </Alert>

              <PortalCard
                title="New autopilot job"
                description="Natural-language instruction plus the resolved customer ID."
              >
                <div className="space-y-4">
                  <TextField
                    label="Operator instruction"
                    value={instructionText}
                    onChange={(event) => setInstructionText(event.target.value)}
                    placeholder="Apply for Karim to CSE at XYZ University by 2027-01-15"
                    hint="Include customer name, institution/site, program or post, and deadline when known."
                    disabled={automationBusyId !== null}
                  />
                  {workspace.customers.length === 0 ? null : (
                    <div>
                      <label
                        htmlFor="autopilot-linked-customer"
                        className="block text-sm font-medium text-slate-700"
                      >
                        Choose a linked customer
                      </label>
                      <select
                        id="autopilot-linked-customer"
                        value={
                          workspace.customers.some(
                            (customer) => customer.customerId === instructionCustomerId,
                          )
                            ? instructionCustomerId
                            : ""
                        }
                        onChange={(event) => setInstructionCustomerId(event.target.value)}
                        disabled={automationBusyId !== null}
                        className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                      >
                        <option value="">Select a linked customer (optional)</option>
                        {workspace.customers.map((customer) => (
                          <option key={customer.customerId} value={customer.customerId}>
                            {customer.displayName} — {customer.customerId}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1.5 text-xs text-slate-600">
                        Select to fill Customer ID automatically, or paste a UUID below.
                      </p>
                    </div>
                  )}
                  <TextField
                    label="Customer ID"
                    value={instructionCustomerId}
                    onChange={(event) => setInstructionCustomerId(event.target.value)}
                    hint="UUID of the customer this instruction applies to; server RPC enforces assignment and grant authorization."
                    disabled={automationBusyId !== null}
                  />
                  {automationInstructionError === null ? null : (
                    <Alert variant="error" title="Instruction">
                      {automationInstructionError}
                    </Alert>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={automationBusyId !== null}
                      onClick={handlePreviewInstruction}
                    >
                      Preview plan
                    </Button>
                    <Button
                      type="button"
                      variant="portal"
                      loading={automationBusyId === "create"}
                      disabled={automationBusyId !== null}
                      onClick={() => void handleCreateAutomationJob()}
                    >
                      Create autopilot job
                    </Button>
                  </div>

                  {instructionPreview === null ? null : (
                    <section
                      aria-label="Plan preview"
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700"
                    >
                      <h3 className="text-sm font-semibold text-slate-900">
                        Structured plan preview
                      </h3>
                      <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                        <div>
                          <dt className="font-semibold text-slate-500">Customer</dt>
                          <dd>{instructionPreview.customerName ?? "Needs clarification"}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-slate-500">Institution / site</dt>
                          <dd>{instructionPreview.institutionName ?? "Needs clarification"}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-slate-500">Program / post</dt>
                          <dd>{instructionPreview.programName ?? "Needs clarification"}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-slate-500">Deadline</dt>
                          <dd>{instructionPreview.deadline ?? "Needs clarification"}</dd>
                        </div>
                        {instructionPreview.siteUrl === undefined ? null : (
                          <div className="sm:col-span-2">
                            <dt className="font-semibold text-slate-500">Site URL</dt>
                            <dd className="break-all">{instructionPreview.siteUrl}</dd>
                          </div>
                        )}
                      </dl>
                      {instructionPreview.clarificationQuestions.length === 0 ? (
                        <p className="mt-3 text-emerald-800">
                          Ready for planning. The job will still require consent, integration
                          approval, and policy gates at execution time.
                        </p>
                      ) : (
                        <div className="mt-3">
                          <p className="font-semibold text-amber-900">Clarification questions</p>
                          <ul
                            className="mt-1 list-disc space-y-1 pl-5"
                            aria-label="Clarification questions"
                          >
                            {instructionPreview.clarificationQuestions.map((question) => (
                              <li key={question}>{question}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </section>
                  )}
                </div>
              </PortalCard>

              {automationError !== null ? (
                <>
                  <Alert variant="error" title="Autopilot jobs unavailable">
                    {automationError}
                  </Alert>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void loadAutomationJobs()}
                  >
                    Try again
                  </Button>
                </>
              ) : automationLoading && automationJobs === null ? (
                <LoadingSkeletonCard label="Loading autopilot jobs" />
              ) : automationJobs === null || automationJobs.length === 0 ? (
                <PortalCard>
                  <EmptyState
                    icon="sparkles"
                    title="No autopilot jobs yet"
                    description="Create a job from an operator instruction to see its stage timeline here."
                  />
                </PortalCard>
              ) : (
                <ul className="space-y-4" aria-label="Autopilot jobs">
                  {automationJobs.map((job) => {
                    const reasonDraft = automationActionReason[job.id] ?? "";
                    const canPause = !["paused", "submitted", "cancelled", "failed"].includes(
                      job.status,
                    );
                    const canResume =
                      job.status === "paused" || job.status === "awaiting_human_handoff";
                    const canRetry = job.status === "failed" || job.status === "needs_review";
                    const canCancel = !["submitted", "cancelled"].includes(job.status);
                    const canApprove = job.status === "awaiting_approval";
                    const canAdvance = (AUTOMATION_ACTIVE_STATUSES as readonly string[]).includes(
                      job.status,
                    );

                    return (
                      <li
                        key={job.id}
                        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                              Job {job.id}
                            </p>
                            <h3 className="mt-1 text-base font-semibold text-slate-950">
                              {job.instructionText}
                            </h3>
                          </div>
                          <Badge
                            tone={
                              job.status === "submitted"
                                ? "success"
                                : job.status === "failed"
                                  ? "danger"
                                  : job.status === "cancelled"
                                    ? "neutral"
                                    : "info"
                            }
                          >
                            {automationStatusLabel(job.status)}
                          </Badge>
                        </div>

                        <dl className="mt-3 grid gap-2 text-xs text-slate-700 sm:grid-cols-3">
                          <div>
                            <dt className="font-semibold text-slate-500">Customer / application</dt>
                            <dd className="break-all font-mono">
                              {job.customerId} · {job.applicationId}
                            </dd>
                          </div>
                          <div>
                            <dt className="font-semibold text-slate-500">Attempts / budget</dt>
                            <dd>
                              {job.attempt}/{job.maxAttempts} · $
                              {(job.costSpentCents / 100).toFixed(2)} / $
                              {(job.costBudgetCents / 100).toFixed(2)}
                            </dd>
                          </div>
                          <div>
                            <dt className="font-semibold text-slate-500">References</dt>
                            <dd className="break-all">
                              {[
                                job.requirementSetId ? `req ${job.requirementSetId}` : null,
                                job.gapReportId ? `gap ${job.gapReportId}` : null,
                                job.documentRequestId ? `request ${job.documentRequestId}` : null,
                                job.snapshotId ? `snapshot ${job.snapshotId}` : null,
                                job.receiptReference ? `receipt ${job.receiptReference}` : null,
                              ]
                                .filter((item): item is string => item !== null)
                                .join(" · ") || "—"}
                            </dd>
                          </div>
                        </dl>

                        {job.errorCode === null && job.pauseReason === null ? null : (
                          <Alert
                            variant={job.errorCode === null ? "info" : "error"}
                            title={job.errorCode === null ? "Paused" : "Failure"}
                          >
                            {job.errorCode ?? job.pauseReason}
                          </Alert>
                        )}

                        <div className="mt-4 grid gap-4 sm:grid-cols-2">
                          <div>
                            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                              Stages
                            </h4>
                            <ol
                              className="mt-1 space-y-1 text-xs text-slate-700"
                              aria-label={`Stages for ${job.id}`}
                            >
                              {job.stages.map((stage) => (
                                <li key={stage.id}>
                                  {stage.stage} · {stage.status} · attempt {stage.attempt}
                                  {stage.errorCode === null ? "" : ` · ${stage.errorCode}`}
                                </li>
                              ))}
                            </ol>
                          </div>
                          <div>
                            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                              Timeline
                            </h4>
                            <ol
                              className="mt-1 space-y-1 text-xs text-slate-700"
                              aria-label={`Timeline for ${job.id}`}
                            >
                              {job.events.map((event) => {
                                const statusValue =
                                  typeof event.metadata.status === "string"
                                    ? event.metadata.status
                                    : null;
                                const errorValue =
                                  typeof event.metadata.error_code === "string"
                                    ? event.metadata.error_code
                                    : null;
                                return (
                                  <li key={event.id}>
                                    {event.event}
                                    {event.stage === null ? "" : ` · ${event.stage}`}
                                    {statusValue === null ? "" : ` · ${statusValue}`}
                                    {errorValue === null ? "" : ` · ${errorValue}`}
                                  </li>
                                );
                              })}
                            </ol>
                          </div>
                        </div>

                        {job.documentRequestId !== null && job.status === "awaiting_documents" ? (
                          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="font-semibold text-slate-900">
                                Customer document request
                              </p>
                              <Button
                                type="button"
                                variant="portal"
                                loading={documentLinkBusyId === job.documentRequestId}
                                disabled={documentLinkBusyId !== null}
                                onClick={() => void handleCreateUploadLink(job.documentRequestId!)}
                              >
                                Create upload link
                              </Button>
                            </div>
                            <p className="mt-1">
                              Share this 30-minute link with the customer. They must sign in to the
                              portal to upload the requested documents.
                            </p>
                            {documentUploadLinks[job.documentRequestId] === undefined ? null : (
                              <div className="mt-3 flex flex-wrap items-start gap-3">
                                <DocumentUploadQr
                                  value={documentUploadLinks[job.documentRequestId]!.url}
                                  label={`QR code for document upload link ${job.id}`}
                                />
                                <div className="min-w-0 flex-1 space-y-1">
                                  <input
                                    readOnly
                                    aria-label={`Document upload link for ${job.id}`}
                                    value={documentUploadLinks[job.documentRequestId]!.url}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-800"
                                    onFocus={(event) => event.currentTarget.select()}
                                  />
                                  <p>
                                    Expires{" "}
                                    {new Date(
                                      documentUploadLinks[job.documentRequestId]!.expiresAt,
                                    ).toLocaleString()}
                                  </p>
                                  <p>
                                    Scan the QR code or share the link. The customer must sign in to
                                    the portal to upload the requested document(s).
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : null}

                        <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                          <TextField
                            label={`Action reason for ${job.id}`}
                            value={reasonDraft}
                            onChange={(event) =>
                              setAutomationActionReason((current) => ({
                                ...current,
                                [job.id]: event.target.value,
                              }))
                            }
                            hint="Required to pause; optional for cancel."
                            disabled={automationBusyId !== null}
                          />
                          <div className="flex flex-wrap gap-2">
                            {canApprove ? (
                              <Button
                                type="button"
                                variant="portal"
                                loading={automationBusyId === job.id}
                                disabled={automationBusyId !== null}
                                onClick={() => void handleAutomationAction(job, "approve")}
                              >
                                Approve &amp; Submit
                              </Button>
                            ) : null}
                            {canAdvance ? (
                              <Button
                                type="button"
                                variant="portal"
                                loading={automationBusyId === job.id}
                                disabled={automationBusyId !== null}
                                onClick={() => void handleAutomationAction(job, "advance")}
                              >
                                Advance job
                              </Button>
                            ) : null}
                            {canPause ? (
                              <Button
                                type="button"
                                variant="secondary"
                                loading={automationBusyId === job.id}
                                disabled={automationBusyId !== null}
                                onClick={() => void handleAutomationAction(job, "pause")}
                              >
                                Pause job
                              </Button>
                            ) : null}
                            {canResume ? (
                              <Button
                                type="button"
                                variant="portal"
                                loading={automationBusyId === job.id}
                                disabled={automationBusyId !== null}
                                onClick={() => void handleAutomationAction(job, "resume")}
                              >
                                Resume job
                              </Button>
                            ) : null}
                            {canRetry ? (
                              <Button
                                type="button"
                                variant="secondary"
                                loading={automationBusyId === job.id}
                                disabled={automationBusyId !== null}
                                onClick={() => void handleAutomationAction(job, "retry")}
                              >
                                Retry job
                              </Button>
                            ) : null}
                            {canCancel ? (
                              <Button
                                type="button"
                                variant="danger"
                                loading={automationBusyId === job.id}
                                disabled={automationBusyId !== null}
                                onClick={() => void handleAutomationAction(job, "cancel")}
                              >
                                Cancel job
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )
        ) : null}

        {effectivePage === "integrations" ? (
          workspace.role !== "owner" && workspace.role !== "admin" ? (
            <Alert variant="error" title="Owner/Admin required">
              Only Owners and Admins can view or manage the site integration registry.
            </Alert>
          ) : (
            <>
              <Alert variant="info" title="Integration governance">
                Site specs require legal/ToS approval before tenant enablement. Globally approved
                integrations are automatically enabled for every organization, including new
                organizations. Draft specs never execute. You can disable an integration for this
                tenant to opt out (or re-enable it later); changes and kill switches are restricted
                to Owners and Admins and recorded in the immutable registry audit trail.
              </Alert>

              {platformSwitches.length > 0 ? (
                <Alert variant="error" title="Platform kill switch active">
                  {platformSwitches.map((killSwitch) => (
                    <p key={killSwitch.id}>
                      {killSwitch.scope} switch: {killSwitch.reason}
                    </p>
                  ))}
                </Alert>
              ) : null}

              {tenantWideSwitches.length > 0 ? (
                <Alert variant="error" title="Tenant-wide kill switch active">
                  {tenantWideSwitches.map((killSwitch) => (
                    <p key={killSwitch.id}>{killSwitch.reason}</p>
                  ))}
                </Alert>
              ) : null}

              {integrationsError !== null ? (
                <>
                  <Alert variant="error" title="Integration registry unavailable">
                    {integrationsError}
                  </Alert>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      void loadIntegrations();
                    }}
                  >
                    Try again
                  </Button>
                </>
              ) : integrationsLoading && integrations === null ? (
                <LoadingSkeletonCard label="Loading integration registry" />
              ) : integrations === null || integrationEntries.length === 0 ? (
                <PortalCard>
                  <EmptyState
                    icon="applications"
                    title="No site integrations yet"
                    description="Approved site specs will appear here after discovery and policy review."
                  />
                </PortalCard>
              ) : (
                <div className="space-y-4" aria-label="Site integrations">
                  {integrationEntries.map((entry) => {
                    const orderedRevisions = [...entry.revisions].sort(
                      (left, right) => right.version - left.version,
                    );
                    const currentRevision =
                      orderedRevisions.find(
                        (revision) => revision.id === entry.currentRevisionId,
                      ) ?? orderedRevisions[0];
                    const enabled = entry.enablement?.enabled === true;
                    const eligibleForEnablement =
                      entry.status === "approved" &&
                      entry.tosStatus === "approved" &&
                      currentRevision?.status === "approved";
                    const tenantSwitch = entry.killSwitches.find(
                      (killSwitch) =>
                        killSwitch.scope === "tenant" &&
                        killSwitch.integrationId === entry.id &&
                        killSwitch.active,
                    );
                    const reasonDraft = killSwitchReason[entry.id] ?? "";

                    return (
                      <PortalCard
                        key={entry.id}
                        title={entry.displayName}
                        description={`${entry.canonicalDomain} · ${entry.canonicalUrl}`}
                      >
                        <div
                          className="flex flex-wrap gap-2"
                          aria-label={`${entry.displayName} status`}
                        >
                          <Badge
                            tone={
                              entry.status === "approved"
                                ? "success"
                                : entry.status === "prohibited"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            Status: {entry.status}
                          </Badge>
                          <Badge tone={entry.tosStatus === "approved" ? "success" : "warning"}>
                            ToS: {entry.tosStatus}
                          </Badge>
                          <Badge tone={entry.riskTier === "high" ? "warning" : "neutral"}>
                            Risk: {entry.riskTier}
                          </Badge>
                          <Badge
                            tone={
                              entry.healthStatus === "passing"
                                ? "success"
                                : entry.healthStatus === "failing"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            Health: {entry.healthStatus}
                          </Badge>
                          <Badge tone={enabled ? "success" : "neutral"}>
                            {enabled ? "Tenant enabled" : "Not enabled"}
                          </Badge>
                          {tenantSwitch === undefined ? null : (
                            <Badge tone="danger">Tenant kill switch active</Badge>
                          )}
                        </div>

                        <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
                          <div>
                            <dt className="font-semibold uppercase tracking-wide text-slate-500">
                              Current revision
                            </dt>
                            <dd className="mt-1 text-slate-800">
                              {currentRevision === undefined
                                ? "—"
                                : `v${currentRevision.version} · ${currentRevision.status}`}
                            </dd>
                          </div>
                          <div>
                            <dt className="font-semibold uppercase tracking-wide text-slate-500">
                              Owner
                            </dt>
                            <dd className="mt-1 text-slate-800">{entry.ownerLabel}</dd>
                          </div>
                          <div>
                            <dt className="font-semibold uppercase tracking-wide text-slate-500">
                              Auth method
                            </dt>
                            <dd className="mt-1 text-slate-800">
                              {currentRevision?.spec.authMethod ?? "—"}
                            </dd>
                          </div>
                        </dl>

                        <div className="mt-4">
                          <h3 className="text-sm font-semibold text-slate-900">Version history</h3>
                          <ol
                            className="mt-2 space-y-2"
                            aria-label={`Revision history for ${entry.displayName}`}
                          >
                            {orderedRevisions.map((revision) => {
                              const previous = orderedRevisions.find(
                                (candidate) => candidate.version === revision.version - 1,
                              );
                              const changes =
                                previous === undefined
                                  ? []
                                  : diffIntegrationSpecs(previous.spec, revision.spec);

                              return (
                                <li
                                  key={revision.id}
                                  className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-700"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-900">
                                      v{revision.version} · {revision.status}
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-500">
                                      {revision.specHash.slice(0, 12)}…
                                    </span>
                                  </div>
                                  {previous === undefined ? (
                                    <p className="mt-1 text-slate-600">Initial revision.</p>
                                  ) : changes.length === 0 ? (
                                    <p className="mt-1 text-slate-600">
                                      No spec changes from v{previous.version}.
                                    </p>
                                  ) : (
                                    <ul
                                      className="mt-1 space-y-1"
                                      aria-label={`Changes in revision v${revision.version}`}
                                    >
                                      {changes.slice(0, 8).map((change) => (
                                        <li key={change.path} className="break-words">
                                          <span className="font-mono font-semibold text-slate-800">
                                            {change.path}
                                          </span>
                                          : {truncateDiffValue(change.before)} →{" "}
                                          {truncateDiffValue(change.after)}
                                        </li>
                                      ))}
                                      {changes.length > 8 ? (
                                        <li>+{changes.length - 8} more changed fields</li>
                                      ) : null}
                                    </ul>
                                  )}
                                </li>
                              );
                            })}
                          </ol>
                        </div>

                        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
                          {enabled ? (
                            <Button
                              type="button"
                              variant="secondary"
                              loading={integrationBusyId === entry.id}
                              disabled={integrationBusyId !== null}
                              onClick={() => void handleSetIntegrationEnablement(entry, false)}
                            >
                              Disable for tenant
                            </Button>
                          ) : eligibleForEnablement ? (
                            <Button
                              type="button"
                              variant="portal"
                              loading={integrationBusyId === entry.id}
                              disabled={integrationBusyId !== null}
                              onClick={() => void handleSetIntegrationEnablement(entry, true)}
                            >
                              Enable for tenant
                            </Button>
                          ) : (
                            <p className="text-xs text-slate-600">
                              Not eligible for tenant enablement until policy, ToS, and current
                              revision are approved.
                            </p>
                          )}
                        </div>

                        <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                          <TextField
                            label={`Kill switch reason for ${entry.displayName}`}
                            value={reasonDraft}
                            onChange={(event) =>
                              setKillSwitchReason((current) => ({
                                ...current,
                                [entry.id]: event.target.value,
                              }))
                            }
                            hint="Required to activate or deactivate a tenant kill switch (max 500 characters)."
                            disabled={integrationBusyId !== null}
                          />
                          {tenantSwitch === undefined ? (
                            <Button
                              type="button"
                              variant="danger"
                              loading={integrationBusyId === entry.id}
                              disabled={
                                integrationBusyId !== null || reasonDraft.trim().length === 0
                              }
                              onClick={() => void handleSetIntegrationKillSwitch(entry, true)}
                            >
                              Activate kill switch
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="danger"
                              loading={integrationBusyId === entry.id}
                              disabled={
                                integrationBusyId !== null || reasonDraft.trim().length === 0
                              }
                              onClick={() => void handleSetIntegrationKillSwitch(entry, false)}
                            >
                              Deactivate kill switch
                            </Button>
                          )}
                        </div>
                      </PortalCard>
                    );
                  })}
                </div>
              )}
            </>
          )
        ) : null}

        {effectivePage === "settings" ? (
          <>
            <PortalCard
              title="Shops"
              description="Branches inside this organization. Owners and Admins can add a shop."
            >
              {workspace.shops.length === 0 ? (
                <EmptyState
                  icon="profile"
                  title="No shops yet"
                  description="Create the first shop for this organization."
                />
              ) : (
                <ul className="space-y-2" aria-label="Organization shops">
                  {workspace.shops.map((shop) => (
                    <li
                      key={shop.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-sm"
                    >
                      <span className="font-medium text-slate-900">{shop.name}</span>
                      <span className="text-xs text-slate-600">{shop.status}</span>
                    </li>
                  ))}
                </ul>
              )}
              {workspace.role === "owner" || workspace.role === "admin" ? (
                <form
                  className="mt-4 space-y-3 border-t border-slate-200 pt-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleCreateShop();
                  }}
                >
                  <TextField
                    label="New shop name"
                    value={shopName}
                    onChange={(event) => setShopName(event.target.value)}
                    disabled={shopBusy}
                    required
                  />
                  <Button type="submit" variant="portal" loading={shopBusy}>
                    Create shop
                  </Button>
                </form>
              ) : null}
            </PortalCard>

            {workspace.platformSuperAdmin ? (
              <PortalCard
                title="Create business workspace"
                description="Platform Super Admin: create a new organization with its first shop. You become its Owner and the new organization becomes your active workspace."
              >
                <form
                  className="space-y-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleCreateOrganization();
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      label="New organization name"
                      value={newOrgName}
                      onChange={(event) => setNewOrgName(event.target.value)}
                      disabled={newOrgBusy}
                      required
                    />
                    <TextField
                      label="New organization slug"
                      value={newOrgSlug}
                      onChange={(event) => setNewOrgSlug(event.target.value)}
                      hint="Lowercase letters, numbers, and hyphens (2-63 characters)."
                      disabled={newOrgBusy}
                      required
                    />
                  </div>
                  <TextField
                    label="First shop name"
                    value={newOrgShopName}
                    onChange={(event) => setNewOrgShopName(event.target.value)}
                    disabled={newOrgBusy}
                    required
                  />
                  <Button type="submit" variant="portal" loading={newOrgBusy}>
                    Create organization &amp; shop
                  </Button>
                </form>
              </PortalCard>
            ) : null}

            <PortalCard title="Organization" description="Read-only organization context.">
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Name
                  </dt>
                  <dd className="mt-1 text-slate-900">{workspace.organization.name}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Slug
                  </dt>
                  <dd className="mt-1 text-slate-900">{workspace.organization.slug ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Status
                  </dt>
                  <dd className="mt-1 text-slate-900">{workspace.organization.status}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Your role
                  </dt>
                  <dd className="mt-1 text-slate-900">
                    {ROLE_LABELS[workspace.role] ?? workspace.role}
                  </dd>
                </div>
              </dl>
              <form
                className="mt-5 space-y-4 border-t border-slate-200 pt-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSaveOrganization();
                }}
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label="Organization name"
                    value={orgName}
                    onChange={(event) => setOrgName(event.target.value)}
                    disabled={orgBusy}
                    required
                  />
                  <TextField
                    label="Slug"
                    value={orgSlug}
                    onChange={(event) => setOrgSlug(event.target.value)}
                    hint="Lowercase letters, numbers, and hyphens (2–63 characters)."
                    disabled={orgBusy}
                  />
                </div>
                <Button type="submit" variant="portal" loading={orgBusy}>
                  Save organization
                </Button>
              </form>
            </PortalCard>

            <PortalCard
              title="Security & retention"
              description="Owner/Admin controls enforced by server-side RPCs."
            >
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSaveSecuritySettings();
                }}
              >
                <Checkbox
                  label="Allow staff invitations"
                  checked={securityInvitationsEnabled}
                  onChange={(event) => setSecurityInvitationsEnabled(event.target.checked)}
                  disabled={securityBusy}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label="Maximum invitation expiry (days)"
                    type="number"
                    value={securityMaxExpiryDays}
                    onChange={(event) => setSecurityMaxExpiryDays(event.target.value)}
                    hint="1–30 days; new invitations cannot exceed this limit."
                    disabled={securityBusy}
                    required
                  />
                  <TextField
                    label="Audit retention preference (days)"
                    type="number"
                    value={securityRetentionDays}
                    onChange={(event) => setSecurityRetentionDays(event.target.value)}
                    hint="30–3650 days."
                    disabled={securityBusy}
                    required
                  />
                </div>
                <Button type="submit" variant="portal" loading={securityBusy}>
                  Save security settings
                </Button>
              </form>
              <p className="mt-4 text-xs leading-5 text-slate-600">
                Audit retention is stored as an organization preference. Audit events are immutable
                and are not automatically purged yet; document retention enforcement remains part of
                the future Document Vault.
              </p>
            </PortalCard>

            <PortalCard
              title="Recent audit events"
              description="Latest organization-scoped actions. Audit rows cannot be edited or deleted."
            >
              {workspace.auditEvents.length === 0 ? (
                <EmptyState
                  icon="activity"
                  title="No audit events yet"
                  description="Organization changes will appear here as immutable audit records."
                />
              ) : (
                <ol className="space-y-3" aria-label="Recent audit events">
                  {workspace.auditEvents.map((event) => {
                    const actor = workspace.members.find((m) => m.id === event.actorMemberId);
                    return (
                      <li
                        key={event.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-700"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-sm font-semibold text-slate-900">
                            {event.action}
                          </span>
                          <span className="text-slate-600">
                            {formatPortalDate(event.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-600">
                          {actor?.displayName ?? event.actorType} · {event.targetType}
                          {event.targetId ? ` ${event.targetId.slice(0, 8)}…` : ""}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              )}
            </PortalCard>
          </>
        ) : null}

        {effectivePage === "website-registry" ? (
          <WebsiteRegistryPanel
            role={workspace.role}
            organizationId={workspace.organization.id}
            members={workspace.members.map((member) => ({
              id: member.id,
              displayName: member.displayName,
              role: member.role,
              status: member.status,
            }))}
          />
        ) : null}

        {effectivePage === "qrprint" ? (
          <QrPrintPanel shops={workspace.shops} organizationName={workspace.organization.name} />
        ) : null}

        {effectivePage === "not-found" ? (
          <PortalCard>
            <EmptyState
              icon="overview"
              title="Workspace page not found"
              description="That staff destination does not exist."
              action={
                <Link
                  href="/app"
                  className="inline-flex min-h-11 items-center rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  Return to overview
                </Link>
              }
            />
          </PortalCard>
        ) : null}
      </main>
    </div>
  );
}
