import { isUuid } from "@formpilot/shared/ids";
import type { SupabaseRestClient } from "../documents/supabase-rest.js";
import type { EmailWorkflowService } from "./email-workflows.js";

type Recipient = { email: string; name?: string };

async function resolveAuthUserEmail(
  client: SupabaseRestClient,
  authUserId: string,
): Promise<Recipient | null> {
  if (!isUuid(authUserId)) return null;
  try {
    const raw = await client.json<unknown>(
      `/auth/v1/admin/users/${encodeURIComponent(authUserId)}`,
    );
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const email = record.email;
    if (typeof email !== "string" || email.trim().length === 0) return null;
    const metadata =
      typeof record.user_metadata === "object" &&
      record.user_metadata !== null &&
      !Array.isArray(record.user_metadata)
        ? (record.user_metadata as Record<string, unknown>)
        : {};
    const fullName =
      typeof metadata.full_name === "string" && metadata.full_name.trim().length > 0
        ? metadata.full_name.trim()
        : undefined;
    return { email: email.trim(), ...(fullName === undefined ? {} : { name: fullName }) };
  } catch {
    return null;
  }
}

export async function resolveCustomerEmailRecipient(
  client: SupabaseRestClient,
  customerId: string,
): Promise<Recipient | null> {
  if (!isUuid(customerId)) return null;
  try {
    const rows = await client.json<Array<{ auth_user_id?: unknown }>>(
      `/rest/v1/customer_auth_identities?customer_id=eq.${encodeURIComponent(customerId)}&select=auth_user_id&limit=1`,
    );
    const authUserId = rows[0]?.auth_user_id;
    if (typeof authUserId !== "string") return null;
    return await resolveAuthUserEmail(client, authUserId);
  } catch {
    return null;
  }
}

export async function resolveMemberEmailRecipient(
  client: SupabaseRestClient,
  memberId: string,
): Promise<Recipient | null> {
  if (!isUuid(memberId)) return null;
  try {
    const rows = await client.json<Array<{ auth_user_id?: unknown; display_name?: unknown }>>(
      `/rest/v1/organization_members?id=eq.${encodeURIComponent(memberId)}&select=auth_user_id,display_name&limit=1`,
    );
    const member = rows[0];
    if (member === undefined || typeof member.auth_user_id !== "string") return null;
    const auth = await resolveAuthUserEmail(client, member.auth_user_id);
    if (auth === null) return null;
    const displayName =
      typeof member.display_name === "string" && member.display_name.trim().length > 0
        ? member.display_name.trim()
        : auth.name;
    return {
      email: auth.email,
      ...(displayName === undefined ? {} : { name: displayName }),
    };
  } catch {
    return null;
  }
}

/**
 * Sends email copies of orchestrator notifications through EmailWorkflowService.
 * Best-effort: the in-app notification/job state is authoritative, and provider
 * failures are recorded by the email outbox without failing the job.
 */
export async function sendOrchestratorNotificationEmail(input: {
  client: SupabaseRestClient;
  emailWorkflows: EmailWorkflowService;
  tenantId: string;
  customerId: string;
  operatorMemberId: string;
  audience: "customer" | "operator" | "both";
  kind: string;
  title: string;
  body: string;
}): Promise<void> {
  if (input.audience === "customer" || input.audience === "both") {
    const recipient = await resolveCustomerEmailRecipient(input.client, input.customerId);
    if (recipient !== null) {
      try {
        await input.emailWorkflows.deliver({
          purpose: "application_status",
          recipientEmail: recipient.email,
          ...(recipient.name === undefined ? {} : { recipientName: recipient.name }),
          organizationId: input.tenantId,
          templateKey: "application_status",
          data: {
            application_title: input.title.slice(0, 200),
            status: input.kind.slice(0, 64),
            status_summary: input.body.slice(0, 500),
          },
        });
      } catch {
        // Outbox/notification failures must not break the orchestrator.
      }
    }
  }

  if (input.audience === "operator" || input.audience === "both") {
    const recipient = await resolveMemberEmailRecipient(input.client, input.operatorMemberId);
    if (recipient !== null) {
      try {
        await input.emailWorkflows.deliver({
          purpose: "business_notification",
          recipientEmail: recipient.email,
          ...(recipient.name === undefined ? {} : { recipientName: recipient.name }),
          organizationId: input.tenantId,
          templateKey: "business_notification",
          data: {
            business_name: "FormPilot AI",
            notification_title: input.title.slice(0, 200),
            notification_summary: input.body.slice(0, 500),
          },
        });
      } catch {
        // Best effort.
      }
    }
  }
}
