import {
  HUMAN_HANDOFF_COMPLETION_ACTORS,
  HUMAN_HANDOFF_MODES,
  HUMAN_HANDOFF_STATUSES,
  HUMAN_HANDOFF_TYPES,
  type HumanHandoffMode,
  type HumanHandoffStatus,
  type HumanHandoffType,
} from "@formpilot/shared/browser-automation";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import {
  HandoffError,
  type HandoffCompletionActor,
  type HandoffRepository,
  type StaffHandoffView,
} from "./service.js";

type HandoffRow = {
  id: string;
  tenant_id: string;
  customer_id: string;
  application_id: string;
  job_id: string;
  handoff_type: string;
  mode: string;
  status: string;
  reason: string;
  instructions: string | null;
  expires_at: string;
  completed_at: string | null;
  completed_by_type: string | null;
  completed_by_member_id: string | null;
  completed_by_customer_user_id: string | null;
  evidence_hash: string | null;
};

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function parseType(value: string): HumanHandoffType {
  if (!HUMAN_HANDOFF_TYPES.includes(value as HumanHandoffType)) {
    throw new HandoffError("dependency_unavailable", "Handoff data has an invalid type.");
  }
  return value as HumanHandoffType;
}

function parseMode(value: string): HumanHandoffMode {
  if (!HUMAN_HANDOFF_MODES.includes(value as HumanHandoffMode)) {
    throw new HandoffError("dependency_unavailable", "Handoff data has an invalid mode.");
  }
  return value as HumanHandoffMode;
}

function parseStatus(value: string): HumanHandoffStatus {
  if (!HUMAN_HANDOFF_STATUSES.includes(value as HumanHandoffStatus)) {
    throw new HandoffError("dependency_unavailable", "Handoff data has an invalid status.");
  }
  return value as HumanHandoffStatus;
}

function parseActor(value: string | null): HandoffCompletionActor | null {
  if (value === null) return null;
  if (!HUMAN_HANDOFF_COMPLETION_ACTORS.includes(value as HandoffCompletionActor)) {
    return null;
  }
  return value as HandoffCompletionActor;
}

function mapRow(row: HandoffRow): StaffHandoffView {
  return {
    handoffId: row.id,
    tenantId: row.tenant_id,
    customerId: row.customer_id,
    applicationId: row.application_id,
    jobId: row.job_id,
    handoffType: parseType(row.handoff_type),
    mode: parseMode(row.mode),
    status: parseStatus(row.status),
    reason: row.reason,
    instructions: row.instructions,
    expiresAt: row.expires_at,
    completedAt: row.completed_at,
    completedByType: parseActor(row.completed_by_type),
    completedByMemberId: row.completed_by_member_id,
    completedByCustomerUserId: row.completed_by_customer_user_id,
    evidenceHash: row.evidence_hash,
  };
}

function mapSqlError(message: string): HandoffError {
  if (message.includes("human_handoff_not_found")) {
    return new HandoffError("not_found", "Handoff was not found.");
  }
  if (message.includes("human_handoff_not_active")) {
    return new HandoffError("conflict", "Handoff is no longer active.");
  }
  if (message.includes("human_handoff_expired")) {
    return new HandoffError("conflict", "Handoff has expired.");
  }
  if (message.includes("human_handoff_token_expired")) {
    return new HandoffError("conflict", "Remote handoff token has expired.");
  }
  if (message.includes("human_handoff_token_invalid")) {
    return new HandoffError("conflict", "Remote handoff token is invalid.");
  }
  if (
    message.includes("human_handoff_completion_invalid") ||
    message.includes("human_handoff_type_invalid") ||
    message.includes("human_handoff_mode_invalid") ||
    message.includes("human_handoff_reason_invalid") ||
    message.includes("human_handoff_instructions_invalid") ||
    message.includes("human_handoff_expiry_invalid") ||
    message.includes("human_handoff_token_expiry_invalid") ||
    message.includes("human_handoff_job_invalid")
  ) {
    return new HandoffError("invalid_input", "Handoff request is invalid.");
  }
  return new HandoffError("dependency_unavailable", "Handoff service is temporarily unavailable.");
}

/**
 * Server-only Supabase repository for staff/customer handoff status and
 * completion APIs. Handoff rows never contain passwords, OTPs, or session
 * secrets; evidence hashes are optional and strictly hex-validated by SQL.
 */
export class SupabaseHandoffRepository implements HandoffRepository {
  private readonly client: SupabaseRestClient;

  constructor(config: SupabaseServerConfig) {
    this.client = new SupabaseRestClient(config);
  }

  async findById(handoffId: string): Promise<StaffHandoffView | undefined> {
    const rows = await this.client.json<HandoffRow[]>(
      `/rest/v1/human_handoff_sessions?${query({
        select:
          "id,tenant_id,customer_id,application_id,job_id,handoff_type,mode,status,reason,instructions,expires_at,completed_at,completed_by_type,completed_by_member_id,completed_by_customer_user_id,evidence_hash",
        id: `eq.${handoffId}`,
        limit: "1",
      })}`,
    );

    return Array.isArray(rows) && rows.length > 0 ? mapRow(rows[0]!) : undefined;
  }

  async canStaffManageCustomer(input: {
    tenantId: string;
    authUserId: string;
    customerId: string;
  }): Promise<boolean> {
    const result = await this.client.json<unknown>(
      "/rest/v1/rpc/automation_staff_can_manage_customer",
      {
        method: "POST",
        body: JSON.stringify({
          p_organization_id: input.tenantId,
          p_auth_user_id: input.authUserId,
          p_customer_id: input.customerId,
        }),
      },
    );

    return result === true;
  }

  async complete(input: {
    handoffId: string;
    completionType: HandoffCompletionActor;
    actorMemberId?: string | null;
    customerUserId?: string | null;
    evidenceHash?: string | null;
  }): Promise<StaffHandoffView> {
    const row = await this.rpc<HandoffRow>("/rest/v1/rpc/human_handoff_complete", {
      p_handoff_id: input.handoffId,
      p_completion_type: input.completionType,
      p_actor_member_id: input.actorMemberId ?? null,
      p_customer_user_id: input.customerUserId ?? null,
      p_evidence_hash: input.evidenceHash ?? null,
    });
    return mapRow(row);
  }

  async cancel(handoffId: string): Promise<StaffHandoffView> {
    const row = await this.rpc<HandoffRow>("/rest/v1/rpc/human_handoff_cancel", {
      p_handoff_id: handoffId,
    });
    return mapRow(row);
  }

  async expireDue(nowIso: string): Promise<number> {
    const result = await this.rpc<{ expired?: unknown }>("/rest/v1/rpc/human_handoff_expire_due", {
      p_now: nowIso,
    });

    if (
      typeof result.expired !== "number" ||
      !Number.isInteger(result.expired) ||
      result.expired < 0
    ) {
      throw new HandoffError("dependency_unavailable", "Handoff expiry response was invalid.");
    }

    return result.expired;
  }

  async issueRemoteToken(input: {
    handoffId: string;
    tokenHash: string;
    expiresAt: string;
  }): Promise<{ tokenId: string; expiresAt: string }> {
    const result = await this.rpc<{ token_id?: unknown; expires_at?: unknown }>(
      "/rest/v1/rpc/human_handoff_issue_remote_token",
      {
        p_handoff_id: input.handoffId,
        p_token_hash: input.tokenHash,
        p_expires_at: input.expiresAt,
      },
    );

    if (typeof result.token_id !== "string" || typeof result.expires_at !== "string") {
      throw new HandoffError(
        "dependency_unavailable",
        "Remote handoff token response was invalid.",
      );
    }

    return { tokenId: result.token_id, expiresAt: result.expires_at };
  }

  async redeemRemoteToken(input: {
    handoffId: string;
    customerId: string;
    tokenHash: string;
    customerUserId: string;
    evidenceHash: string | null;
  }): Promise<StaffHandoffView> {
    const row = await this.rpc<HandoffRow>("/rest/v1/rpc/human_handoff_redeem_remote_token", {
      p_handoff_id: input.handoffId,
      p_customer_id: input.customerId,
      p_token_hash: input.tokenHash,
      p_customer_user_id: input.customerUserId,
      p_evidence_hash: input.evidenceHash,
    });
    return mapRow(row);
  }

  private async rpc<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const response = await this.client.request(
      path,
      { method: "POST", body: JSON.stringify(body) },
      true,
    );
    const text = await response.text();

    if (!response.ok) {
      let message = "";
      try {
        const parsed = JSON.parse(text) as { message?: unknown };
        message = typeof parsed.message === "string" ? parsed.message : "";
      } catch {
        message = "";
      }
      throw mapSqlError(message);
    }

    try {
      return JSON.parse(text) as T;
    } catch {
      throw new HandoffError(
        "dependency_unavailable",
        "Handoff service returned an invalid response.",
      );
    }
  }
}
