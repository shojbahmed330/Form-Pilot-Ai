import type { SupabaseClient } from "@supabase/supabase-js";
import { validateIntegrationSpec, type IntegrationSpec } from "@formpilot/shared/integrations";
import { parseOperatorInstruction } from "@formpilot/shared/orchestrator";
import { supabase } from "../lib/supabase";

export class StaffDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaffDataError";
  }
}

export type StaffWorkspace = {
  membershipId: string;
  role: "owner" | "admin" | "operator" | "reviewer";
  organization: {
    id: string;
    name: string;
    slug: string | null;
    status: string;
  };
  members: Array<{
    id: string;
    displayName: string | null;
    role: string;
    status: string;
    createdAt: string;
  }>;
  shops: Array<{ id: string; name: string; status: string }>;
  assignments: Array<{
    id: string;
    customerId: string;
    memberId: string;
    assignmentRole: string;
    createdAt: string;
  }>;
  invitations: Array<{
    id: string;
    email: string;
    role: string;
    status: string;
    expiresAt: string;
    createdAt: string;
  }>;
  applications: Array<{
    id: string;
    customerId: string;
    title: string;
    destinationName: string;
    status: string;
    updatedAt: string;
  }>;
  applicationFields: Array<{
    id: string;
    applicationId: string;
    fieldKey: string;
    fieldValue: string;
    verificationStatus: string;
  }>;
  applicationReviews: Array<{
    id: string;
    applicationId: string;
    reviewerMemberId: string;
    decision: string;
    note: string | null;
    createdAt: string;
  }>;
  applicationSnapshots: Array<{
    id: string;
    applicationId: string;
    customerId: string;
    title: string;
    destinationName: string;
    fields: Array<Record<string, unknown>>;
    createdAt: string;
  }>;
  applicationStatusHistory: Array<{
    id: string;
    applicationId: string;
    fromStatus: string | null;
    toStatus: string;
    note: string | null;
    actorType: string;
    createdAt: string;
  }>;
  customerDocuments: Array<{
    id: string;
    customerId: string;
    category: string;
    scope: string;
    status: string;
    currentVersionId: string | null;
    expiresAt: string | null;
    updatedAt: string;
  }>;
  organizationSettings: {
    invitationsEnabled: boolean;
    invitationMaxExpiryDays: number;
    auditRetentionDays: number;
    updatedAt: string | null;
  };
  auditEvents: Array<{
    id: string;
    action: string;
    actorMemberId: string | null;
    actorType: string;
    targetType: string;
    targetId: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
  }>;
};

export async function setStaffApplicationField(
  applicationId: string,
  fieldKey: string,
  fieldValue: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_set_application_field", {
    p_application_id: applicationId,
    p_field_key: fieldKey,
    p_field_value: fieldValue,
  });
  if (error !== null) throw new StaffDataError(mapStaffRpcError(error.message));
}

export async function deleteStaffApplicationField(fieldId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_delete_application_field", {
    p_field_id: fieldId,
  });
  if (error !== null) throw new StaffDataError(mapStaffRpcError(error.message));
}

export async function verifyStaffApplicationField(
  fieldId: string,
  status: "verified" | "rejected",
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_verify_application_field", {
    p_field_id: fieldId,
    p_status: status,
  });
  if (error !== null) throw new StaffDataError(mapStaffRpcError(error.message));
}

export async function loadStaffApplications(): Promise<StaffWorkspace["applications"]> {
  const client = requireClient();
  const { data, error } = await client
    .from("applications")
    .select("id,customer_id,title,destination_name,status,updated_at")
    .order("updated_at", { ascending: false });

  if (error !== null) {
    throw new StaffDataError("We could not load applications.");
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    customerId: row.customer_id,
    title: row.title,
    destinationName: row.destination_name,
    status: row.status,
    updatedAt: row.updated_at,
  }));
}

export async function createStaffApplication(
  customerId: string,
  title: string,
  destinationName: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_create_application", {
    p_customer_id: customerId,
    p_title: title,
    p_destination_name: destinationName,
  });
  if (error !== null) throw new StaffDataError(mapStaffRpcError(error.message));
}

export async function submitStaffApplicationForReview(applicationId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_submit_application_for_review", {
    p_application_id: applicationId,
  });
  if (error !== null) throw new StaffDataError(mapStaffRpcError(error.message));
}

export async function recordStaffApplicationReview(
  applicationId: string,
  decision: "approved" | "changes_requested",
  note: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_record_application_review", {
    p_application_id: applicationId,
    p_decision: decision,
    p_note: note,
  });
  if (error !== null) throw new StaffDataError(mapStaffRpcError(error.message));
}

export async function recordStaffAssistedApproval(
  applicationId: string,
  note: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_record_assisted_customer_approval", {
    p_application_id: applicationId,
    p_note: note,
  });
  if (error !== null) throw new StaffDataError(mapStaffRpcError(error.message));
}

function requireClient(): SupabaseClient {
  if (supabase === null) {
    throw new StaffDataError("Supabase is not configured for this environment.");
  }

  return supabase;
}

export type StaffInvitationResult = {
  invitationId: string;
  email: string;
  role: StaffWorkspace["role"];
  expiresAt: string;
  token: string;
};

export async function createStaffInvitation(
  email: string,
  role: StaffWorkspace["role"],
  expiresDays = 7,
): Promise<StaffInvitationResult> {
  const client = requireClient();
  const { data, error } = await client.rpc("staff_create_invitation", {
    p_email: email,
    p_role: role,
    p_expires_days: expiresDays,
  });

  if (error !== null || data === null) {
    throw new StaffDataError(mapStaffRpcError(error?.message ?? ""));
  }

  const record = data as Record<string, unknown>;
  return {
    invitationId: String(record.invitation_id),
    email: String(record.email),
    role: record.role as StaffWorkspace["role"],
    expiresAt: String(record.expires_at),
    token: String(record.token),
  };
}

export type StaffInvitationEmailResult = {
  status: string;
  sent: boolean;
  manualActionUrl?: string;
  manualText?: string;
  providerMessageId?: string;
};

export async function sendStaffInvitationEmail(input: {
  email: string;
  role: StaffWorkspace["role"];
  token: string;
  expiresAt?: string;
}): Promise<StaffInvitationEmailResult | null> {
  const apiBaseRaw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (apiBaseRaw.length === 0) return null;
  let apiBase: URL;
  try {
    apiBase = new URL(apiBaseRaw);
  } catch {
    return null;
  }
  if (
    apiBase.protocol !== "https:" &&
    !(apiBase.protocol === "http:" && ["localhost", "127.0.0.1"].includes(apiBase.hostname))
  ) {
    return null;
  }
  const client = requireClient();
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError !== null || sessionData.session === null) {
    throw new StaffDataError("Your session has expired. Please sign in again.");
  }
  let response: Response;
  try {
    response = await fetch(`${apiBase.toString().replace(/\/+$/, "")}/v1/staff/invitations/email`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        email: input.email,
        role: input.role,
        token: input.token,
        ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
      }),
    });
  } catch {
    throw new StaffDataError("We could not reach the invitation email service.");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    if (response.status === 403) {
      throw new StaffDataError("Only Owners and Admins can email staff invitations.");
    }
    if (response.status === 404) {
      throw new StaffDataError("Pending invitation was not found or has expired.");
    }
    if (response.status === 429) {
      throw new StaffDataError("Too many email requests. Please try again later.");
    }
    throw new StaffDataError("The invitation email could not be sent. Share the token securely.");
  }
  if (body === null || typeof body !== "object") {
    throw new StaffDataError("The invitation email response was invalid.");
  }
  const record = body as Record<string, unknown>;
  const status = typeof record.status === "string" ? record.status : "unknown";
  const manual =
    typeof record.manualDelivery === "object" &&
    record.manualDelivery !== null &&
    !Array.isArray(record.manualDelivery)
      ? (record.manualDelivery as Record<string, unknown>)
      : null;
  return {
    status,
    sent: status === "sent",
    ...(manual !== null && typeof manual.actionUrl === "string"
      ? { manualActionUrl: manual.actionUrl }
      : {}),
    ...(manual !== null && typeof manual.text === "string" ? { manualText: manual.text } : {}),
    ...(typeof record.providerMessageId === "string"
      ? { providerMessageId: record.providerMessageId }
      : {}),
  };
}

export async function revokeStaffInvitation(invitationId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_revoke_invitation", {
    p_invitation_id: invitationId,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function acceptStaffInvitation(token: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_accept_invitation", {
    p_token: token,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function createStaffAssignment(
  customerId: string,
  memberId: string,
  role: "operator" | "reviewer",
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_create_assignment", {
    p_customer_id: customerId,
    p_member_id: memberId,
    p_assignment_role: role,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function removeStaffAssignment(assignmentId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_remove_assignment", {
    p_assignment_id: assignmentId,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function updateStaffMemberRole(
  memberId: string,
  role: StaffWorkspace["role"],
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_update_member_role", {
    p_member_id: memberId,
    p_role: role,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function removeStaffMember(memberId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_remove_member", {
    p_member_id: memberId,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function updateOrganization(name: string, slug: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_update_organization", {
    p_name: name,
    p_slug: slug,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function updateOrganizationSettings(
  invitationsEnabled: boolean,
  invitationMaxExpiryDays: number,
  auditRetentionDays: number,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_update_organization_settings", {
    p_invitations_enabled: invitationsEnabled,
    p_invitation_max_expiry_days: invitationMaxExpiryDays,
    p_audit_retention_days: auditRetentionDays,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export type StaffIntegrationRevision = {
  id: string;
  version: number;
  status: string;
  spec: IntegrationSpec;
  specHash: string;
  createdAt: string;
  reviewedAt: string | null;
};

export type StaffIntegrationEntry = {
  id: string;
  canonicalDomain: string;
  canonicalUrl: string;
  displayName: string;
  institutionName: string | null;
  programName: string | null;
  status: string;
  tosStatus: string;
  riskTier: string;
  healthStatus: string;
  currentRevisionId: string | null;
  ownerLabel: string;
  updatedAt: string;
  revisions: StaffIntegrationRevision[];
  enablement: {
    enabled: boolean;
    integrationRevisionId: string;
    enabledAt: string;
    disabledAt: string | null;
  } | null;
  killSwitches: Array<{
    id: string;
    scope: string;
    active: boolean;
    reason: string;
    activatedAt: string;
    deactivatedAt: string | null;
    organizationId: string | null;
    integrationId: string | null;
  }>;
};

export type StaffIntegrationRegistry = {
  organizationId: string;
  entries: StaffIntegrationEntry[];
};

export async function loadStaffIntegrationRegistry(
  organizationId: string,
): Promise<StaffIntegrationRegistry> {
  const client = requireClient();
  const [integrationsResult, revisionsResult, enablementsResult, switchesResult] =
    await Promise.all([
      client
        .from("site_integrations")
        .select(
          "id,canonical_domain,canonical_url,display_name,institution_name,program_name,status,tos_status,risk_tier,health_status,current_revision_id,owner_label,updated_at",
        )
        .order("display_name", { ascending: true }),
      client
        .from("site_integration_revisions")
        .select("id,integration_id,version,status,spec_json,spec_hash,created_at,reviewed_at")
        .order("version", { ascending: false }),
      client
        .from("site_integration_tenant_enablements")
        .select(
          "id,organization_id,integration_id,integration_revision_id,enabled,enabled_at,disabled_at",
        )
        .eq("organization_id", organizationId),
      client
        .from("site_integration_kill_switches")
        .select("id,scope,integration_id,organization_id,active,reason,activated_at,deactivated_at")
        .order("activated_at", { ascending: false }),
    ]);

  if (
    integrationsResult.error !== null ||
    integrationsResult.data === null ||
    revisionsResult.error !== null ||
    revisionsResult.data === null ||
    enablementsResult.error !== null ||
    enablementsResult.data === null ||
    switchesResult.error !== null ||
    switchesResult.data === null
  ) {
    throw new StaffDataError("We could not load the integration registry. Please try again.");
  }

  const revisionsByIntegration = new Map<string, StaffIntegrationRevision[]>();

  for (const row of revisionsResult.data) {
    let spec: IntegrationSpec;

    try {
      spec = validateIntegrationSpec(row.spec_json);
    } catch {
      throw new StaffDataError("The integration registry contains an invalid site spec.");
    }

    const revision: StaffIntegrationRevision = {
      id: row.id,
      version: row.version,
      status: row.status,
      spec,
      specHash: row.spec_hash,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at ?? null,
    };
    const existing = revisionsByIntegration.get(row.integration_id) ?? [];
    existing.push(revision);
    revisionsByIntegration.set(row.integration_id, existing);
  }

  const enablementByIntegration = new Map<
    string,
    NonNullable<StaffIntegrationEntry["enablement"]>
  >();

  for (const row of enablementsResult.data) {
    if (row.organization_id !== organizationId) {
      continue;
    }

    enablementByIntegration.set(row.integration_id, {
      enabled: row.enabled,
      integrationRevisionId: row.integration_revision_id,
      enabledAt: row.enabled_at,
      disabledAt: row.disabled_at ?? null,
    });
  }

  const entries: StaffIntegrationEntry[] = integrationsResult.data.map((row) => ({
    id: row.id,
    canonicalDomain: row.canonical_domain,
    canonicalUrl: row.canonical_url,
    displayName: row.display_name,
    institutionName: row.institution_name ?? null,
    programName: row.program_name ?? null,
    status: row.status,
    tosStatus: row.tos_status,
    riskTier: row.risk_tier,
    healthStatus: row.health_status,
    currentRevisionId: row.current_revision_id ?? null,
    ownerLabel: row.owner_label,
    updatedAt: row.updated_at,
    revisions: revisionsByIntegration.get(row.id) ?? [],
    enablement: enablementByIntegration.get(row.id) ?? null,
    killSwitches: switchesResult.data
      .filter(
        (killSwitch) =>
          killSwitch.active &&
          (killSwitch.integration_id === null || killSwitch.integration_id === row.id),
      )
      .map((killSwitch) => ({
        id: killSwitch.id,
        scope: killSwitch.scope,
        active: killSwitch.active,
        reason: killSwitch.reason,
        activatedAt: killSwitch.activated_at,
        deactivatedAt: killSwitch.deactivated_at ?? null,
        organizationId: killSwitch.organization_id ?? null,
        integrationId: killSwitch.integration_id ?? null,
      })),
  }));

  return { organizationId, entries };
}

export async function setStaffIntegrationEnablement(
  integrationId: string,
  enabled: boolean,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_set_site_integration_enablement", {
    p_integration_id: integrationId,
    p_enabled: enabled,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function setStaffIntegrationKillSwitch(
  integrationId: string | null,
  active: boolean,
  reason: string,
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_set_site_integration_kill_switch", {
    p_integration_id: integrationId,
    p_active: active,
    p_reason: reason,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export type StaffAutomationStage = {
  id: string;
  jobId: string;
  stage: string;
  status: string;
  attempt: number;
  outputRefs: Record<string, unknown>;
  errorCode: string | null;
  createdAt: string;
};

export type StaffAutomationEvent = {
  id: string;
  jobId: string;
  stage: string | null;
  event: string;
  actorType: string;
  actorMemberId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type StaffAutomationJob = {
  id: string;
  customerId: string;
  applicationId: string;
  operatorMemberId: string | null;
  status: string;
  instructionText: string;
  plan: Record<string, unknown> | null;
  integrationId: string | null;
  requirementSetId: string | null;
  gapReportId: string | null;
  documentRequestId: string | null;
  snapshotId: string | null;
  snapshotHash: string | null;
  receiptReference: string | null;
  attempt: number;
  maxAttempts: number;
  costBudgetCents: number;
  costSpentCents: number;
  approvalRequired: boolean;
  approvalGrantedAt: string | null;
  approvalGrantedByMemberId: string | null;
  pauseReason: string | null;
  resumeStatus: string | null;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  stages: StaffAutomationStage[];
  events: StaffAutomationEvent[];
};

export async function loadStaffAutomationJobs(): Promise<StaffAutomationJob[]> {
  const client = requireClient();
  const jobsResult = await client
    .from("automation_jobs")
    .select(
      "id,customer_id,application_id,operator_member_id,status,instruction_text,plan_json,integration_id,requirement_set_id,gap_report_id,document_request_id,snapshot_id,snapshot_hash,receipt_reference,attempt,max_attempts,cost_budget_cents,cost_spent_cents,approval_required,approval_granted_at,approval_granted_by_member_id,pause_reason,resume_status,error_code,created_at,updated_at,finished_at",
    )
    .order("created_at", { ascending: false })
    .limit(50);

  if (jobsResult.error !== null || jobsResult.data === null) {
    throw new StaffDataError("We could not load autopilot jobs. Please try again.");
  }

  const jobIds = jobsResult.data.map((row) => String(row.id));
  let stagesData: Array<Record<string, unknown>> = [];
  let eventsData: Array<Record<string, unknown>> = [];

  if (jobIds.length > 0) {
    const [stagesResult, eventsResult] = await Promise.all([
      client
        .from("automation_job_stages")
        .select("id,job_id,stage,status,attempt,output_refs,error_code,created_at")
        .in("job_id", jobIds)
        .order("created_at", { ascending: true }),
      client
        .from("automation_job_events")
        .select("id,job_id,stage,event,actor_type,actor_member_id,metadata,created_at")
        .in("job_id", jobIds)
        .order("created_at", { ascending: true }),
    ]);

    if (stagesResult.error !== null || eventsResult.error !== null) {
      throw new StaffDataError("We could not load autopilot timelines. Please try again.");
    }

    stagesData = stagesResult.data ?? [];
    eventsData = eventsResult.data ?? [];
  }

  const stagesByJob = new Map<string, StaffAutomationStage[]>();
  const eventsByJob = new Map<string, StaffAutomationEvent[]>();

  for (const row of stagesData) {
    const jobId = String(row.job_id);
    const existing = stagesByJob.get(jobId) ?? [];
    existing.push({
      id: String(row.id),
      jobId,
      stage: String(row.stage),
      status: String(row.status),
      attempt: Number(row.attempt),
      outputRefs:
        row.output_refs !== null && typeof row.output_refs === "object"
          ? (row.output_refs as Record<string, unknown>)
          : {},
      errorCode: row.error_code === null ? null : String(row.error_code),
      createdAt: String(row.created_at),
    });
    stagesByJob.set(jobId, existing);
  }

  for (const row of eventsData) {
    const jobId = String(row.job_id);
    const existing = eventsByJob.get(jobId) ?? [];
    existing.push({
      id: String(row.id),
      jobId,
      stage: row.stage === null ? null : String(row.stage),
      event: String(row.event),
      actorType: String(row.actor_type),
      actorMemberId: row.actor_member_id === null ? null : String(row.actor_member_id),
      metadata:
        row.metadata !== null && typeof row.metadata === "object"
          ? (row.metadata as Record<string, unknown>)
          : {},
      createdAt: String(row.created_at),
    });
    eventsByJob.set(jobId, existing);
  }

  return jobsResult.data.map((row) => {
    const id = String(row.id);

    return {
      id,
      customerId: String(row.customer_id),
      applicationId: String(row.application_id),
      operatorMemberId: row.operator_member_id === null ? null : String(row.operator_member_id),
      status: String(row.status),
      instructionText: String(row.instruction_text),
      plan:
        row.plan_json !== null && typeof row.plan_json === "object"
          ? (row.plan_json as Record<string, unknown>)
          : null,
      integrationId: row.integration_id === null ? null : String(row.integration_id),
      requirementSetId: row.requirement_set_id === null ? null : String(row.requirement_set_id),
      gapReportId: row.gap_report_id === null ? null : String(row.gap_report_id),
      documentRequestId: row.document_request_id === null ? null : String(row.document_request_id),
      snapshotId: row.snapshot_id === null ? null : String(row.snapshot_id),
      snapshotHash: row.snapshot_hash === null ? null : String(row.snapshot_hash),
      receiptReference: row.receipt_reference === null ? null : String(row.receipt_reference),
      attempt: Number(row.attempt),
      maxAttempts: Number(row.max_attempts),
      costBudgetCents: Number(row.cost_budget_cents),
      costSpentCents: Number(row.cost_spent_cents),
      approvalRequired: Boolean(row.approval_required),
      approvalGrantedAt: row.approval_granted_at === null ? null : String(row.approval_granted_at),
      approvalGrantedByMemberId:
        row.approval_granted_by_member_id === null
          ? null
          : String(row.approval_granted_by_member_id),
      pauseReason: row.pause_reason === null ? null : String(row.pause_reason),
      resumeStatus: row.resume_status === null ? null : String(row.resume_status),
      errorCode: row.error_code === null ? null : String(row.error_code),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      finishedAt: row.finished_at === null ? null : String(row.finished_at),
      stages: stagesByJob.get(id) ?? [],
      events: eventsByJob.get(id) ?? [],
    };
  });
}

export async function createStaffAutomationJob(input: {
  customerId: string;
  instruction: string;
  idempotencyKey: string;
}): Promise<{ jobId: string; created: boolean; status: string }> {
  const client = requireClient();
  let parsed: ReturnType<typeof parseOperatorInstruction>;

  try {
    parsed = parseOperatorInstruction(input.instruction);
  } catch {
    throw new StaffDataError("Enter an instruction between 1 and 2000 characters.");
  }

  const plan = {
    instructionText: parsed.instructionText,
    ...(parsed.customerName === undefined ? {} : { customerName: parsed.customerName }),
    ...(parsed.institutionName === undefined ? {} : { institutionName: parsed.institutionName }),
    ...(parsed.programName === undefined ? {} : { programName: parsed.programName }),
    ...(parsed.deadline === undefined ? {} : { deadline: parsed.deadline }),
    ...(parsed.siteUrl === undefined ? {} : { siteUrl: parsed.siteUrl }),
    customerId: input.customerId,
    clarificationQuestions: parsed.clarificationQuestions,
    readyForPlanning: parsed.readyForPlanning,
  };

  const { data, error } = await client.rpc("staff_create_automation_job", {
    p_customer_id: input.customerId,
    p_instruction_text: input.instruction,
    p_idempotency_key: input.idempotencyKey,
    p_plan_json: plan,
    p_application_id: null,
  });

  if (error !== null || data === null) {
    throw new StaffDataError(mapStaffRpcError(error?.message ?? ""));
  }

  const record = data as Record<string, unknown>;
  return {
    jobId: String(record.id),
    created: Boolean(record.created),
    status: String(record.status),
  };
}

export async function pauseStaffAutomationJob(jobId: string, reason: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_pause_automation_job", {
    p_job_id: jobId,
    p_reason: reason,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function resumeStaffAutomationJob(jobId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_resume_automation_job", { p_job_id: jobId });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function retryStaffAutomationJob(jobId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_retry_automation_job", { p_job_id: jobId });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

export async function cancelStaffAutomationJob(jobId: string, reason?: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc("staff_cancel_automation_job", {
    p_job_id: jobId,
    p_reason: reason ?? null,
  });

  if (error !== null) {
    throw new StaffDataError(mapStaffRpcError(error.message));
  }
}

async function postStaffAutomationAction(
  jobId: string,
  action: "approve" | "advance",
): Promise<void> {
  const apiBaseRaw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (apiBaseRaw.length === 0) {
    throw new StaffDataError("The automation API is not configured for this environment.");
  }
  let apiBase: URL;
  try {
    apiBase = new URL(apiBaseRaw);
  } catch {
    throw new StaffDataError("The automation API URL is invalid.");
  }
  if (
    apiBase.protocol !== "https:" &&
    !(apiBase.protocol === "http:" && ["localhost", "127.0.0.1"].includes(apiBase.hostname))
  ) {
    throw new StaffDataError("The automation API must use HTTPS.");
  }

  const client = requireClient();
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError !== null || sessionData.session === null) {
    throw new StaffDataError("Your session has expired. Please sign in again.");
  }

  let response: Response;
  try {
    response = await fetch(
      `${apiBase.toString().replace(/\/+$/, "")}/v1/automation/jobs/${encodeURIComponent(jobId)}/${action}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          Accept: "application/json",
        },
      },
    );
  } catch {
    throw new StaffDataError("We could not reach the automation API. Please try again.");
  }

  if (!response.ok) {
    let message = "";
    try {
      const body = (await response.json()) as { error?: { message?: unknown } };
      if (typeof body.error?.message === "string") message = body.error.message;
    } catch {
      message = "";
    }
    if (response.status === 401 || response.status === 403) {
      throw new StaffDataError("Your staff role is not authorized to perform this job action.");
    }
    throw new StaffDataError(
      message.length > 0
        ? mapStaffRpcError(message)
        : action === "approve"
          ? "The automation job could not be approved."
          : "The automation job could not be advanced.",
    );
  }
}

export async function approveStaffAutomationJob(jobId: string): Promise<void> {
  await postStaffAutomationAction(jobId, "approve");
}

export async function advanceStaffAutomationJob(jobId: string): Promise<void> {
  await postStaffAutomationAction(jobId, "advance");
}

export type StaffDocumentUploadLink = {
  requestId: string;
  token: string;
  url: string;
  expiresAt: string;
};

export async function createStaffDocumentUploadToken(
  requestId: string,
): Promise<StaffDocumentUploadLink> {
  const apiBaseRaw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (apiBaseRaw.length === 0) {
    throw new StaffDataError("The document request API is not configured for this environment.");
  }
  let apiBase: URL;
  try {
    apiBase = new URL(apiBaseRaw);
  } catch {
    throw new StaffDataError("The document request API URL is invalid.");
  }
  if (
    apiBase.protocol !== "https:" &&
    !(apiBase.protocol === "http:" && ["localhost", "127.0.0.1"].includes(apiBase.hostname))
  ) {
    throw new StaffDataError("The document request API must use HTTPS.");
  }

  const client = requireClient();
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError !== null || sessionData.session === null) {
    throw new StaffDataError("Your session has expired. Please sign in again.");
  }

  let response: Response;
  try {
    response = await fetch(
      `${apiBase.toString().replace(/\/+$/, "")}/v1/document-requests/${encodeURIComponent(requestId)}/upload-token`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({}),
      },
    );
  } catch {
    throw new StaffDataError("We could not reach the document request API. Please try again.");
  }

  if (!response.ok) {
    let message = "";
    try {
      const body = (await response.json()) as { error?: { message?: unknown } };
      if (typeof body.error?.message === "string") message = body.error.message;
    } catch {
      message = "";
    }
    if (response.status === 401 || response.status === 403) {
      throw new StaffDataError("Your staff role is not authorized to issue upload links.");
    }
    throw new StaffDataError(
      message.length > 0
        ? mapStaffRpcError(message)
        : "The document upload link could not be created.",
    );
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new StaffDataError("The document upload link response was invalid.");
  }
  const record = body as Record<string, unknown>;
  if (
    typeof record.token !== "string" ||
    typeof record.url !== "string" ||
    typeof record.expiresAt !== "string" ||
    typeof record.requestId !== "string" ||
    record.token.length === 0 ||
    record.url.length === 0
  ) {
    throw new StaffDataError("The document upload link response was invalid.");
  }
  return {
    requestId: record.requestId,
    token: record.token,
    url: record.url,
    expiresAt: record.expiresAt,
  };
}

export type StaffManualSubmissionResult = {
  applicationId: string;
  customerId: string;
  status: "submitted";
  submittedAt: string;
  receiptReference: string;
  note: string | null;
};

async function staffApiBase(): Promise<URL> {
  const apiBaseRaw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (apiBaseRaw.length === 0) {
    throw new StaffDataError("The staff API is not configured for this environment.");
  }
  let apiBase: URL;
  try {
    apiBase = new URL(apiBaseRaw);
  } catch {
    throw new StaffDataError("The staff API URL is invalid.");
  }
  if (
    apiBase.protocol !== "https:" &&
    !(apiBase.protocol === "http:" && ["localhost", "127.0.0.1"].includes(apiBase.hostname))
  ) {
    throw new StaffDataError("The staff API must use HTTPS.");
  }
  return apiBase;
}

async function staffSessionToken(): Promise<string> {
  const client = requireClient();
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError !== null || sessionData.session === null) {
    throw new StaffDataError("Your session has expired. Please sign in again.");
  }
  return sessionData.session.access_token;
}

async function staffApiJson(
  path: string,
  init: { method: string; body?: unknown; fallbackError: string },
): Promise<unknown> {
  const apiBase = await staffApiBase();
  const token = await staffSessionToken();
  let response: Response;
  try {
    response = await fetch(`${apiBase.toString().replace(/\/+$/, "")}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    throw new StaffDataError("We could not reach the staff API. Please try again.");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const message =
      body !== null &&
      typeof body === "object" &&
      "error" in body &&
      typeof (body as { error?: { message?: unknown } }).error?.message === "string"
        ? String((body as { error: { message: string } }).error.message)
        : "";
    if (response.status === 401 || response.status === 403) {
      throw new StaffDataError("Your staff role is not authorized for this action.");
    }
    throw new StaffDataError(message.length > 0 ? mapStaffRpcError(message) : init.fallbackError);
  }
  return body;
}

export async function recordStaffManualSubmission(
  applicationId: string,
  receiptReference: string,
  note: string,
): Promise<StaffManualSubmissionResult> {
  const body = await staffApiJson(
    `/v1/applications/${encodeURIComponent(applicationId)}/manual-submission`,
    {
      method: "POST",
      body: {
        receiptReference,
        ...(note.trim().length > 0 ? { note: note.trim() } : {}),
      },
      fallbackError: "The manual submission could not be recorded.",
    },
  );
  const submission =
    body !== null && typeof body === "object" && "submission" in body
      ? (body as { submission?: unknown }).submission
      : null;
  if (submission === null || typeof submission !== "object" || Array.isArray(submission)) {
    throw new StaffDataError("The manual submission response was invalid.");
  }
  const record = submission as Record<string, unknown>;
  if (
    record.status !== "submitted" ||
    typeof record.applicationId !== "string" ||
    typeof record.customerId !== "string" ||
    typeof record.submittedAt !== "string" ||
    typeof record.receiptReference !== "string"
  ) {
    throw new StaffDataError("The manual submission response was invalid.");
  }
  return {
    applicationId: record.applicationId,
    customerId: record.customerId,
    status: "submitted",
    submittedAt: record.submittedAt,
    receiptReference: record.receiptReference,
    note: typeof record.note === "string" ? record.note : null,
  };
}

export type StaffDocumentSignedUrl = {
  documentId: string;
  url: string;
  expiresAt: string;
};

export async function getStaffDocumentSignedUrl(
  documentId: string,
): Promise<StaffDocumentSignedUrl> {
  const body = await staffApiJson(`/v1/documents/${encodeURIComponent(documentId)}/signed-url`, {
    method: "POST",
    body: { expiresInSeconds: 300 },
    fallbackError: "The document link could not be created.",
  });
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new StaffDataError("The document link response was invalid.");
  }
  const record = body as Record<string, unknown>;
  if (
    typeof record.documentId !== "string" ||
    typeof record.url !== "string" ||
    typeof record.expiresAt !== "string"
  ) {
    throw new StaffDataError("The document link response was invalid.");
  }
  return { documentId: record.documentId, url: record.url, expiresAt: record.expiresAt };
}

function mapStaffRpcError(message: string): string {
  const normalized = message.toLowerCase();

  if (normalized.includes("last_owner_protected")) {
    return "The last active owner cannot be demoted or removed.";
  }
  if (normalized.includes("admin_cannot_manage_owner")) {
    return "Admins cannot change or remove an Owner.";
  }
  if (normalized.includes("cannot_remove_self") || normalized.includes("cannot_demote_self")) {
    return "You cannot remove or demote your own account.";
  }
  if (normalized.includes("invalid_staff_role")) {
    return "That staff role is not valid.";
  }
  if (normalized.includes("organization_slug_invalid")) {
    return "Use a lowercase slug with letters, numbers, and hyphens (2–63 characters).";
  }
  if (normalized.includes("organization_name_required")) {
    return "Organization name is required.";
  }
  if (normalized.includes("staff_admin_required")) {
    return "Only an Owner or Admin can manage this organization.";
  }
  if (normalized.includes("member_not_found") || normalized.includes("member_removed")) {
    return "That staff member could not be updated.";
  }
  if (normalized.includes("invitation_email_invalid")) {
    return "Enter a valid invitation email.";
  }
  if (normalized.includes("invitation_expiry_invalid")) {
    return "Invitation expiry must be 1–30 days.";
  }
  if (normalized.includes("invitations_disabled")) {
    return "Invitations are disabled in organization security settings.";
  }
  if (normalized.includes("invitation_expiry_exceeds_max")) {
    return "Invitation expiry exceeds the organization maximum.";
  }
  if (normalized.includes("audit_retention_invalid")) {
    return "Audit retention must be between 30 and 3650 days.";
  }
  if (normalized.includes("settings_values_required")) {
    return "All security settings values are required.";
  }
  if (
    normalized.includes("invitation_not_found") ||
    normalized.includes("invitation_not_found_or_not_pending")
  ) {
    return "That invitation is no longer pending.";
  }
  if (normalized.includes("invitation_expired")) {
    return "That invitation has expired.";
  }
  if (normalized.includes("invitation_email_mismatch")) {
    return "This invitation belongs to a different email address.";
  }
  if (normalized.includes("staff_membership_exists")) {
    return "This account already has an active or pending membership.";
  }
  if (normalized.includes("invalid_assignment_role")) {
    return "Assignment role must be operator or reviewer.";
  }
  if (normalized.includes("assignment_role_mismatch")) {
    return "The member's role must match the assignment role.";
  }
  if (normalized.includes("customer_not_found")) {
    return "Customer ID was not found.";
  }
  if (normalized.includes("assignment_not_found")) {
    return "That assignment no longer exists.";
  }
  if (normalized.includes("customer_not_assigned")) {
    return "That customer is not assigned to your staff account.";
  }
  if (
    normalized.includes("staff_role_not_permitted") ||
    normalized.includes("reviewer_role_required")
  ) {
    return "Your staff role is not permitted to perform this action.";
  }
  if (normalized.includes("reviewer_not_assigned")) {
    return "You are not assigned as Reviewer for this customer.";
  }
  if (normalized.includes("application_fields_required")) {
    return "Title and destination are required.";
  }
  if (
    normalized.includes("application_not_editable") ||
    normalized.includes("application_not_submittable")
  ) {
    return "The application is not in an editable state.";
  }
  if (normalized.includes("application_not_awaiting_review")) {
    return "This application is not awaiting internal review.";
  }
  if (normalized.includes("application_not_awaiting_customer_approval")) {
    return "This application is not awaiting assisted customer approval.";
  }
  if (normalized.includes("application_snapshot_required")) {
    return "A final snapshot is required before recording customer approval.";
  }
  if (normalized.includes("customer-approved (assisted)")) {
    return "Record customer approval (assisted) before recording a manual submission.";
  }
  if (normalized.includes("already submitted")) {
    return "This application is already submitted.";
  }
  if (
    normalized.includes("outside your organization") ||
    normalized.includes("not authorized for this application")
  ) {
    return "You are not authorized to record this manual submission.";
  }
  if (normalized.includes("application_not_found")) {
    return "Application was not found.";
  }
  if (normalized.includes("invalid_review_decision")) {
    return "Review decision is not valid.";
  }
  if (normalized.includes("field_key_invalid")) {
    return "Field key must start with a letter and use lowercase letters, numbers, and underscores (max 64).";
  }
  if (normalized.includes("field_value_required")) {
    return "Field value is required.";
  }
  if (normalized.includes("field_not_found")) {
    return "Field was not found.";
  }
  if (normalized.includes("application_not_in_organization")) {
    return "Application does not belong to your organization.";
  }
  if (normalized.includes("invalid_verification_status")) {
    return "Verification status is not valid.";
  }
  if (normalized.includes("site_integration_not_approved")) {
    return "This integration is not approved for tenant enablement.";
  }
  if (normalized.includes("site_integration_tos_not_approved")) {
    return "Legal/ToS approval is required before enabling this integration.";
  }
  if (normalized.includes("site_integration_revision_not_approved")) {
    return "The current site spec revision is not approved.";
  }
  if (normalized.includes("site_integration_kill_switch_invalid")) {
    return "Enter a short kill-switch reason (up to 500 characters).";
  }
  if (normalized.includes("site_integration_not_found")) {
    return "That integration was not found.";
  }
  if (normalized.includes("automation_customer_not_authorized")) {
    return "You are not authorized for this customer's applications.";
  }
  if (normalized.includes("automation_instruction_invalid")) {
    return "Enter an instruction between 1 and 2000 characters.";
  }
  if (normalized.includes("automation_idempotency_key_invalid")) {
    return "The instruction request key is invalid. Please try again.";
  }
  if (normalized.includes("automation_idempotency_conflict")) {
    return "This request key conflicts with a different instruction. Please try again.";
  }
  if (normalized.includes("automation_job_not_found")) {
    return "That autopilot job was not found.";
  }
  if (normalized.includes("automation_job_not_cancellable")) {
    return "This job can no longer be cancelled.";
  }
  if (normalized.includes("automation_job_not_pausable")) {
    return "This job cannot be paused right now.";
  }
  if (
    normalized.includes("automation_job_not_paused") ||
    normalized.includes("automation_job_not_resumable")
  ) {
    return "This job is not paused or waiting for handoff.";
  }
  if (normalized.includes("automation_job_not_retryable")) {
    return "Only failed or needs-review jobs can be retried.";
  }
  if (
    normalized.includes("automation_plan_invalid") ||
    normalized.includes("automation_reason_invalid")
  ) {
    return "The autopilot request payload is invalid.";
  }

  return "The staff operation could not be completed. Please try again.";
}

export async function loadStaffWorkspace(): Promise<StaffWorkspace | null> {
  const client = requireClient();
  const { data: userData, error: userError } = await client.auth.getUser();

  if (userError !== null || userData.user === null) {
    throw new StaffDataError("Your session has expired. Please sign in again.");
  }

  const membershipResult = await client
    .from("organization_members")
    .select("id,organization_id,role,display_name,status")
    .eq("auth_user_id", userData.user.id)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();

  if (membershipResult.error !== null) {
    throw new StaffDataError("We could not verify your staff membership. Please try again.");
  }

  const membership = membershipResult.data;

  if (membership === null) {
    return null;
  }

  const organizationId = membership.organization_id;
  const [
    orgResult,
    membersResult,
    shopsResult,
    assignmentsResult,
    invitationsResult,
    applicationsResult,
    fieldsResult,
    reviewsResult,
    snapshotsResult,
    statusHistoryResult,
    customerDocumentsResult,
    settingsResult,
    auditResult,
  ] = await Promise.all([
    client
      .from("organizations")
      .select("id,name,slug,status")
      .eq("id", organizationId)
      .maybeSingle(),
    client
      .from("organization_members")
      .select("id,display_name,role,status,created_at")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: true }),
    client
      .from("shops")
      .select("id,name,status")
      .eq("organization_id", organizationId)
      .order("name", { ascending: true }),
    client
      .from("customer_assignments")
      .select("id,customer_id,member_id,assignment_role,created_at")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false }),
    client
      .from("organization_invitations")
      .select("id,email,role,status,expires_at,created_at")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false }),
    client
      .from("applications")
      .select("id,customer_id,title,destination_name,status,updated_at")
      .eq("tenant_id", organizationId)
      .order("updated_at", { ascending: false }),
    client
      .from("application_fields")
      .select("id,application_id,field_key,field_value,verification_status")
      .order("field_key", { ascending: true }),
    client
      .from("application_reviews")
      .select("id,application_id,reviewer_member_id,decision,note,created_at")
      .order("created_at", { ascending: false }),
    client
      .from("application_snapshots")
      .select("id,application_id,customer_id,title,destination_name,fields,created_at")
      .order("created_at", { ascending: false }),
    client
      .from("application_status_history")
      .select("id,application_id,from_status,to_status,note,actor_type,created_at")
      .order("created_at", { ascending: false })
      .limit(500),
    client
      .from("customer_documents")
      .select("id,customer_id,category,scope,status,current_version_id,expires_at,updated_at")
      .order("updated_at", { ascending: false })
      .limit(200),
    client
      .from("organization_settings")
      .select("invitations_enabled,invitation_max_expiry_days,audit_retention_days,updated_at")
      .eq("organization_id", organizationId)
      .maybeSingle(),
    client
      .from("organization_audit_events")
      .select("id,action,actor_member_id,actor_type,target_type,target_id,metadata,created_at")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  if (
    orgResult.error !== null ||
    orgResult.data === null ||
    membersResult.error !== null ||
    shopsResult.error !== null ||
    assignmentsResult.error !== null ||
    invitationsResult.error !== null ||
    applicationsResult.error !== null ||
    fieldsResult.error !== null ||
    reviewsResult.error !== null ||
    snapshotsResult.error !== null ||
    statusHistoryResult.error !== null ||
    customerDocumentsResult.error !== null ||
    settingsResult.error !== null ||
    auditResult.error !== null
  ) {
    throw new StaffDataError("We could not load your organization workspace. Please try again.");
  }

  return {
    membershipId: membership.id,
    role: membership.role as StaffWorkspace["role"],
    organization: {
      id: orgResult.data.id,
      name: orgResult.data.name,
      slug: orgResult.data.slug ?? null,
      status: orgResult.data.status,
    },
    members: (membersResult.data ?? []).map((member) => ({
      id: member.id,
      displayName: member.display_name ?? null,
      role: member.role,
      status: member.status,
      createdAt: member.created_at,
    })),
    shops: (shopsResult.data ?? []).map((shop) => ({
      id: shop.id,
      name: shop.name,
      status: shop.status,
    })),
    assignments: (assignmentsResult.data ?? []).map((assignment) => ({
      id: assignment.id,
      customerId: assignment.customer_id,
      memberId: assignment.member_id,
      assignmentRole: assignment.assignment_role,
      createdAt: assignment.created_at,
    })),
    invitations: (invitationsResult.data ?? []).map((invitation) => ({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expires_at,
      createdAt: invitation.created_at,
    })),
    applications: (applicationsResult.data ?? []).map((application) => ({
      id: application.id,
      customerId: application.customer_id,
      title: application.title,
      destinationName: application.destination_name,
      status: application.status,
      updatedAt: application.updated_at,
    })),
    applicationFields: (fieldsResult.data ?? []).map((field) => ({
      id: field.id,
      applicationId: field.application_id,
      fieldKey: field.field_key,
      fieldValue: field.field_value,
      verificationStatus: field.verification_status,
    })),
    applicationReviews: (reviewsResult.data ?? []).map((review) => ({
      id: review.id,
      applicationId: review.application_id,
      reviewerMemberId: review.reviewer_member_id,
      decision: review.decision,
      note: review.note ?? null,
      createdAt: review.created_at,
    })),
    applicationSnapshots: (snapshotsResult.data ?? []).map((snapshot) => ({
      id: snapshot.id,
      applicationId: snapshot.application_id,
      customerId: snapshot.customer_id,
      title: snapshot.title,
      destinationName: snapshot.destination_name,
      fields: Array.isArray(snapshot.fields)
        ? (snapshot.fields as Array<Record<string, unknown>>)
        : [],
      createdAt: snapshot.created_at,
    })),
    applicationStatusHistory: (statusHistoryResult.data ?? []).map((history) => ({
      id: history.id,
      applicationId: history.application_id,
      fromStatus: history.from_status ?? null,
      toStatus: history.to_status,
      note: history.note ?? null,
      actorType: history.actor_type,
      createdAt: history.created_at,
    })),
    customerDocuments: (customerDocumentsResult.data ?? []).map((document) => ({
      id: document.id,
      customerId: document.customer_id,
      category: document.category,
      scope: document.scope,
      status: document.status,
      currentVersionId: document.current_version_id ?? null,
      expiresAt: document.expires_at ?? null,
      updatedAt: document.updated_at,
    })),
    organizationSettings:
      settingsResult.data === null
        ? {
            invitationsEnabled: true,
            invitationMaxExpiryDays: 30,
            auditRetentionDays: 365,
            updatedAt: null,
          }
        : {
            invitationsEnabled: settingsResult.data.invitations_enabled,
            invitationMaxExpiryDays: settingsResult.data.invitation_max_expiry_days,
            auditRetentionDays: settingsResult.data.audit_retention_days,
            updatedAt: settingsResult.data.updated_at,
          },
    auditEvents: (auditResult.data ?? []).map((event) => ({
      id: event.id,
      action: event.action,
      actorMemberId: event.actor_member_id ?? null,
      actorType: event.actor_type,
      targetType: event.target_type,
      targetId: event.target_id ?? null,
      metadata:
        typeof event.metadata === "object" && event.metadata !== null
          ? (event.metadata as Record<string, unknown>)
          : {},
      createdAt: event.created_at,
    })),
  };
}
