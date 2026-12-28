import { isUuid } from "@formpilot/shared/ids";
import { requireStaff } from "../auth/guards.js";
import type { Principal } from "../auth/principal.js";
import {
  SupabaseRestClient,
  SupabaseRequestError,
  type SupabaseServerConfig,
} from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";

export type ManualSubmissionRecordInput = {
  applicationId: string;
  receiptReference: string;
  note?: string;
};

export type ManualSubmissionRecord = {
  applicationId: string;
  customerId: string;
  status: "submitted";
  submittedAt: string;
  receiptReference: string;
  note: string | null;
};

type ApplicationRow = {
  id: string;
  customer_id: string;
  tenant_id: string | null;
  status: string;
  title: string;
  destination_name: string;
};

type ManualSubmissionServiceOptions = {
  supabase: SupabaseServerConfig;
  now?: () => Date;
};

/**
 * Records an application the operator/customer submitted manually on an
 * external site in their own browser (Manual-Assisted Mode). No browser worker
 * or external automation is involved; this only stores the staff-attested
 * receipt/reference and advances the approved application to submitted with an
 * append-only status history and audit record.
 */
export class ManualSubmissionService {
  private readonly client: SupabaseRestClient;
  private readonly now: () => Date;

  constructor(options: ManualSubmissionServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.now = options.now ?? (() => new Date());
  }

  async record(
    principal: Principal | null,
    input: ManualSubmissionRecordInput,
  ): Promise<ManualSubmissionRecord> {
    const staff = requireStaff(principal);
    if (staff.role !== "owner" && staff.role !== "admin" && staff.role !== "operator") {
      throw new ApiError(
        "forbidden",
        "Only Owners, Admins, and Operators can record manual submissions.",
      );
    }
    if (!isUuid(input.applicationId)) {
      throw new ApiError("validation_error", "Application ID is invalid.");
    }
    const receiptReference = input.receiptReference.trim();
    if (receiptReference.length === 0 || receiptReference.length > 200) {
      throw new ApiError(
        "validation_error",
        "Receipt or reference must be between 1 and 200 characters.",
      );
    }
    const noteRaw = input.note?.trim() ?? "";
    if (noteRaw.length > 1000) {
      throw new ApiError("validation_error", "Note must be at most 1000 characters.");
    }

    let applications: ApplicationRow[];
    try {
      applications = await this.client.json<ApplicationRow[]>(
        `/rest/v1/applications?id=eq.${input.applicationId}&select=id,customer_id,tenant_id,status,title,destination_name&limit=1`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Application state is unavailable.");
    }
    const application = applications[0];
    if (application === undefined) {
      throw new ApiError("not_found", "Application was not found.");
    }
    if (application.tenant_id !== staff.tenantId) {
      throw new ApiError("forbidden", "Application is outside your organization.");
    }

    let canManage: unknown;
    try {
      canManage = await this.client.json<unknown>(
        "/rest/v1/rpc/automation_staff_can_manage_customer",
        {
          method: "POST",
          body: JSON.stringify({
            p_organization_id: staff.tenantId,
            p_auth_user_id: staff.userId,
            p_customer_id: application.customer_id,
          }),
        },
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Customer authorization is unavailable.");
    }
    if (canManage !== true) {
      throw new ApiError("forbidden", "You are not authorized for this application's customer.");
    }
    if (application.status === "submitted") {
      throw new ApiError("conflict", "Application is already submitted.");
    }
    if (application.status !== "approved") {
      throw new ApiError(
        "conflict",
        "Application must be customer-approved (assisted) before manual submission can be recorded.",
      );
    }

    const submittedAt = this.now().toISOString();
    const historyNote = `Manual-assisted submission. Receipt/reference: ${receiptReference}.${
      noteRaw.length > 0 ? ` Note: ${noteRaw}` : ""
    }`;

    try {
      const rows = await this.client.json<ApplicationRow[]>(
        `/rest/v1/applications?id=eq.${input.applicationId}&select=id,status,submitted_at`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ status: "submitted", submitted_at: submittedAt }),
        },
      );
      if (
        !Array.isArray(rows) ||
        rows.length !== 1 ||
        (rows[0] as { status?: unknown }).status !== "submitted"
      ) {
        throw new Error("application update was not confirmed");
      }
    } catch {
      throw new ApiError("dependency_unavailable", "Application status could not be updated.");
    }

    try {
      await this.client.request("/rest/v1/application_status_history", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          application_id: application.id,
          customer_id: application.customer_id,
          from_status: "approved",
          to_status: "submitted",
          note: historyNote,
          actor_type: "staff",
        }),
      });
    } catch {
      // Best-effort rollback keeps the application in approved state if the
      // append-only status history could not be written.
      await this.client
        .request(`/rest/v1/applications?id=eq.${input.applicationId}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ status: "approved", submitted_at: null }),
        })
        .catch(() => undefined);
      throw new ApiError(
        "dependency_unavailable",
        "Manual submission history could not be recorded.",
      );
    }

    try {
      await this.client.request("/rest/v1/organization_audit_events", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          organization_id: staff.tenantId,
          actor_member_id: isUuid(staff.memberId ?? "") ? staff.memberId : null,
          actor_type: "staff",
          action: "application.manual_submission_recorded",
          target_type: "application",
          target_id: application.id,
          metadata: {
            source: "manual_assisted",
            receipt_reference: receiptReference,
            note_present: noteRaw.length > 0,
          },
        }),
      });
    } catch (error) {
      if (error instanceof SupabaseRequestError && error.status >= 400 && error.status < 500) {
        // The append-only status history above is already authoritative.
      }
    }

    return {
      applicationId: application.id,
      customerId: application.customer_id,
      status: "submitted",
      submittedAt,
      receiptReference,
      note: noteRaw.length > 0 ? noteRaw : null,
    };
  }
}

export function loadManualSubmissionService(
  env: Record<string, string | undefined>,
  options: { fetchImpl?: typeof fetch; now?: () => Date } = {},
): ManualSubmissionService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (url.length === 0 && serviceRoleKey.length === 0) return undefined;
  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }
  return new ManualSubmissionService({
    supabase: {
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    },
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}
