import { createHmac, randomInt, randomUUID } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import { requireStaff } from "../auth/guards.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";
import type { EmailWorkflowService } from "./email-workflows.js";
import { maskPhoneNumber, normalizePhoneNumber } from "./sms-transport.js";
import type { SmsWorkflowService } from "./sms-workflows.js";

export type ApplicationApprovalOtpOptions = {
  supabase: SupabaseServerConfig;
  emailWorkflows?: EmailWorkflowService;
  smsWorkflows?: SmsWorkflowService;
  codeSecret: string;
  ttlSeconds?: number;
  maxAttempts?: number;
  now?: () => Date;
  randomIntImpl?: (min: number, max: number) => number;
  randomUuid?: () => string;
};

export type OtpChannel = "email" | "sms";
export type OtpChannelSelection = "any" | OtpChannel;

export type SentOtpChannel = {
  channel: OtpChannel;
  maskedDestination: string;
  sent: boolean;
};

export type SendApplicationApprovalOtpResult = {
  challengeId: string;
  applicationId: string;
  expiresAt: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
  channels: SentOtpChannel[];
};

export type VerifyApplicationApprovalOtpResult = {
  approvalId: string;
  applicationId: string;
  status: "approved";
  snapshotId: string;
  approvalMethod: "customer_otp";
};

type ApplicationRow = {
  id: string;
  customer_id: string;
  tenant_id: string | null;
  title: string;
  status: string;
};

class OtpRpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "OtpRpcError";
    this.code = code;
  }
}

const OTP_CODE_PATTERN = /^\d{6}$/;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
}

function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

function sanitizeTitle(value: string): string {
  let cleaned = "";
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint >= 32 && codePoint !== 127) cleaned += character;
  }
  return cleaned.trim().slice(0, 80) || "your application";
}

function extractErrorMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      for (const key of ["message", "error_description", "error", "msg"]) {
        if (typeof record[key] === "string" && record[key].trim().length > 0) {
          return record[key].trim();
        }
      }
    }
  } catch {
    // Fall through to the raw text.
  }
  return text.trim();
}

function mapRpcError(error: OtpRpcError): ApiError {
  const code = error.code;
  if (code.includes("otp_resend_too_soon")) {
    return new ApiError("rate_limited", "Please wait a moment before sending another code.");
  }
  if (code.includes("otp_rate_limited")) {
    return new ApiError("rate_limited", "Too many approval codes requested. Try again later.");
  }
  if (code.includes("application_not_found")) {
    return new ApiError("not_found", "Application was not found.");
  }
  if (code.includes("application_not_awaiting_customer_approval")) {
    return new ApiError("conflict", "Application is not awaiting customer approval.");
  }
  if (code.includes("customer_deletion_pending")) {
    return new ApiError("conflict", "Customer account deletion is pending.");
  }
  if (code.includes("application_snapshot_required")) {
    return new ApiError("conflict", "An application snapshot is required before approval.");
  }
  if (code.includes("approval_snapshot_changed")) {
    return new ApiError("conflict", "The application snapshot changed. Send a new approval code.");
  }
  if (code.includes("otp_creator_invalid")) {
    return new ApiError("forbidden", "You are not allowed to request approval codes.");
  }
  if (code.includes("otp_expired")) {
    return new ApiError("validation_error", "The approval code has expired. Send a new code.");
  }
  if (code.includes("otp_locked")) {
    return new ApiError("rate_limited", "Too many incorrect attempts. Send a new approval code.");
  }
  if (code.includes("otp_already_used")) {
    return new ApiError("conflict", "This approval code was already used.");
  }
  if (code.includes("otp_invalid")) {
    return new ApiError(
      "validation_error",
      "The approval code is incorrect. Check the code and try again.",
    );
  }
  return new ApiError("dependency_unavailable", "Approval code service is unavailable.");
}

export class ApplicationApprovalOtpService {
  private readonly client: SupabaseRestClient;
  private readonly emailWorkflows: EmailWorkflowService | undefined;
  private readonly smsWorkflows: SmsWorkflowService | undefined;
  private readonly codeSecret: string;
  private readonly ttlSeconds: number;
  private readonly maxAttempts: number;
  private readonly now: () => Date;
  private readonly randomIntImpl: (min: number, max: number) => number;
  private readonly randomUuid: () => string;

  constructor(options: ApplicationApprovalOtpOptions) {
    if (options.codeSecret.trim().length < 16) {
      throw new Error("OTP code secret must be at least 16 characters.");
    }
    this.client = new SupabaseRestClient(options.supabase);
    this.emailWorkflows = options.emailWorkflows;
    this.smsWorkflows = options.smsWorkflows;
    this.codeSecret = options.codeSecret;
    this.ttlSeconds = options.ttlSeconds ?? 600;
    this.maxAttempts = options.maxAttempts ?? 5;
    if (!Number.isInteger(this.ttlSeconds) || this.ttlSeconds < 300 || this.ttlSeconds > 1800) {
      throw new Error("OTP TTL must be between 300 and 1800 seconds.");
    }
    if (!Number.isInteger(this.maxAttempts) || this.maxAttempts < 3 || this.maxAttempts > 10) {
      throw new Error("OTP max attempts must be between 3 and 10.");
    }
    this.now = options.now ?? (() => new Date());
    this.randomIntImpl = options.randomIntImpl ?? ((min, max) => randomInt(min, max));
    this.randomUuid = options.randomUuid ?? (() => randomUUID());
  }

  getStatus(): {
    otpAvailable: boolean;
    emailDeliveryEnabled: boolean;
    smsDeliveryEnabled: boolean;
  } {
    const emailDeliveryEnabled = this.emailWorkflows?.liveDeliveryEnabled === true;
    const smsDeliveryEnabled = this.smsWorkflows?.liveDeliveryEnabled === true;
    return {
      otpAvailable: emailDeliveryEnabled || smsDeliveryEnabled,
      emailDeliveryEnabled,
      smsDeliveryEnabled,
    };
  }

  async sendApplicationApprovalOtp(
    principal: Principal | null,
    input: { applicationId: unknown; channel?: unknown },
  ): Promise<SendApplicationApprovalOtpResult> {
    const staff = requireMessageOtpStaff(principal);
    const applicationId = validateUuid(input.applicationId, "Application ID is invalid.");
    const channel = validateChannel(input.channel);
    const memberId = requireMemberId(staff);
    const app = await this.authorizeApplicationAccess(staff, memberId, applicationId);
    const contact = await this.resolveCustomerContact(app.customer_id);

    const emailAvailable =
      this.emailWorkflows?.liveDeliveryEnabled === true && contact.email !== undefined;
    const smsAvailable =
      this.smsWorkflows?.liveDeliveryEnabled === true && contact.phone !== undefined;

    if (channel === "email") {
      if (this.emailWorkflows?.liveDeliveryEnabled !== true) {
        throw new ApiError("dependency_unavailable", "Email delivery is not configured.");
      }
      if (contact.email === undefined) {
        throw new ApiError("dependency_unavailable", "The customer has no email on file.");
      }
    } else if (channel === "sms") {
      if (this.smsWorkflows?.liveDeliveryEnabled !== true) {
        throw new ApiError("dependency_unavailable", "SMS delivery is not configured.");
      }
      if (contact.phone === undefined) {
        throw new ApiError(
          "dependency_unavailable",
          "The customer has no valid mobile number on file.",
        );
      }
    } else if (!emailAvailable && !smsAvailable) {
      throw new ApiError(
        "dependency_unavailable",
        "Email or SMS delivery is not configured, or the customer has no valid contact on file.",
      );
    }

    const challengeId = this.randomUuid();
    if (!isUuid(challengeId)) {
      throw new ApiError("dependency_unavailable", "Approval code generation failed.");
    }
    const code = String(this.randomIntImpl(0, 1_000_000)).padStart(6, "0");
    if (!OTP_CODE_PATTERN.test(code)) {
      throw new ApiError("dependency_unavailable", "Approval code generation failed.");
    }
    const expiresAt = new Date(this.now().getTime() + this.ttlSeconds * 1000).toISOString();
    const codeHash = this.hashCode(challengeId, code);

    try {
      await this.callRpc("application_approval_otp_register", {
        p_challenge_id: challengeId,
        p_organization_id: staff.tenantId,
        p_customer_id: app.customer_id,
        p_application_id: applicationId,
        p_code_hash: codeHash,
        p_expires_at: expiresAt,
        p_max_attempts: this.maxAttempts,
        p_created_by_member_id: memberId,
        p_channels: [],
      });
    } catch (error) {
      throw this.toApiError(error);
    }

    const channels: SentOtpChannel[] = [];
    let delivered = false;

    const tryEmail = async (): Promise<void> => {
      if (!emailAvailable || contact.email === undefined) return;
      const maskedDestination = maskEmail(contact.email);
      try {
        const result = await this.emailWorkflows!.deliver({
          purpose: "approval_otp",
          recipientEmail: contact.email,
          recipientName: contact.name,
          organizationId: staff.tenantId,
          organizationMemberId: memberId,
          templateKey: "approval_otp",
          data: {
            code,
            application_title: sanitizeTitle(app.title),
            expires_minutes: String(Math.round(this.ttlSeconds / 60)),
          },
        });
        const sent = result.status === "sent";
        channels.push({ channel: "email", maskedDestination, sent });
        if (sent) delivered = true;
      } catch {
        channels.push({ channel: "email", maskedDestination, sent: false });
      }
    };

    const trySms = async (): Promise<void> => {
      if (!smsAvailable || contact.phone === undefined) return;
      const maskedDestination = maskPhoneNumber(contact.phone);
      try {
        const result = await this.smsWorkflows!.deliver({
          purpose: "approval_otp",
          recipientPhone: contact.phone,
          organizationId: staff.tenantId,
          templateKey: "approval_otp",
          data: {
            code,
            application_title: sanitizeTitle(app.title),
            expires_minutes: String(Math.round(this.ttlSeconds / 60)),
          },
        });
        const sent = result.status === "sent";
        channels.push({ channel: "sms", maskedDestination, sent });
        if (sent) delivered = true;
      } catch {
        channels.push({ channel: "sms", maskedDestination, sent: false });
      }
    };

    if (channel === "email") {
      await tryEmail();
    } else if (channel === "sms") {
      await trySms();
    } else {
      if (emailAvailable) await tryEmail();
      if (!delivered && smsAvailable) await trySms();
    }

    if (!delivered) {
      try {
        await this.callRpc("application_approval_otp_cancel", { p_challenge_id: challengeId });
      } catch {
        // Best effort cleanup; the undelivered code cannot reach the customer.
      }
      throw new ApiError(
        "dependency_unavailable",
        "Approval code could not be delivered. Check email/SMS delivery and try again.",
      );
    }

    try {
      await this.callRpc("application_approval_otp_record_delivery", {
        p_challenge_id: challengeId,
        p_channels: channels.map((entry) => ({
          channel: entry.channel,
          destination: entry.maskedDestination,
          sent: entry.sent,
        })),
      });
    } catch {
      // Delivery already succeeded; audit channel metadata can be reconciled later.
    }

    return {
      challengeId,
      applicationId,
      expiresAt,
      expiresInSeconds: this.ttlSeconds,
      resendAfterSeconds: 45,
      channels,
    };
  }

  async verifyApplicationApprovalOtp(
    principal: Principal | null,
    input: { applicationId: unknown; challengeId: unknown; code: unknown },
  ): Promise<VerifyApplicationApprovalOtpResult> {
    const staff = requireMessageOtpStaff(principal);
    const applicationId = validateUuid(input.applicationId, "Application ID is invalid.");
    const challengeId = validateUuid(input.challengeId, "Approval challenge is invalid.");
    if (typeof input.code !== "string" || !OTP_CODE_PATTERN.test(input.code.trim())) {
      throw new ApiError("validation_error", "Enter the 6-digit approval code.");
    }
    const memberId = requireMemberId(staff);
    await this.authorizeApplicationAccess(staff, memberId, applicationId);

    const codeHash = this.hashCode(challengeId, input.code.trim());
    let result: unknown;
    try {
      result = await this.callRpc("application_approval_otp_verify", {
        p_challenge_id: challengeId,
        p_application_id: applicationId,
        p_code_hash: codeHash,
      });
    } catch (error) {
      throw this.toApiError(error);
    }
    if (typeof result !== "object" || result === null || Array.isArray(result)) {
      throw new ApiError("dependency_unavailable", "Approval code response was invalid.");
    }
    const record = result as Record<string, unknown>;
    if (record.ok === false && typeof record.error === "string") {
      throw mapRpcError(new OtpRpcError(record.error, record.error));
    }
    const approvalId = record.approval_id;
    const snapshotId = record.snapshot_id;
    if (
      record.ok !== true ||
      typeof approvalId !== "string" ||
      !isUuid(approvalId) ||
      typeof snapshotId !== "string" ||
      !isUuid(snapshotId) ||
      record.status !== "approved" ||
      record.approval_method !== "customer_otp"
    ) {
      throw new ApiError("dependency_unavailable", "Approval code response was invalid.");
    }
    return {
      approvalId,
      applicationId,
      status: "approved",
      snapshotId,
      approvalMethod: "customer_otp",
    };
  }

  private hashPayload(challengeId: string, code: string): string {
    return `application_approval:${challengeId}:${code}`;
  }

  private hashCode(challengeId: string, code: string): string {
    return createHmac("sha256", this.codeSecret)
      .update(this.hashPayload(challengeId, code))
      .digest("hex");
  }

  private toApiError(error: unknown): ApiError {
    if (error instanceof OtpRpcError) return mapRpcError(error);
    return new ApiError("dependency_unavailable", "Approval code service is unavailable.");
  }

  private async callRpc(path: string, body: Record<string, unknown>): Promise<unknown> {
    let response: Response;
    try {
      response = await this.client.request(
        `/rest/v1/rpc/${path}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        true,
      );
    } catch {
      throw new OtpRpcError("dependency_unavailable", "Approval code request failed.");
    }
    const text = await response.text();
    if (!response.ok) {
      const message = extractErrorMessage(text);
      throw new OtpRpcError(message, message);
    }
    if (text.trim().length === 0) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new OtpRpcError("invalid_response", "Approval code response was invalid.");
    }
  }

  private async authorizeApplicationAccess(
    staff: StaffPrincipal,
    memberId: string,
    applicationId: string,
  ): Promise<ApplicationRow> {
    let rows: ApplicationRow[];
    try {
      rows = await this.client.json<ApplicationRow[]>(
        `/rest/v1/applications?id=eq.${encodeURIComponent(
          applicationId,
        )}&select=id,customer_id,tenant_id,title,status&limit=1`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Application details are unavailable.");
    }
    const app = rows[0];
    if (app === undefined || app.tenant_id !== staff.tenantId) {
      throw new ApiError("not_found", "Application was not found.");
    }
    if (staff.role === "operator") {
      let assignments: Array<{ id?: unknown }>;
      try {
        assignments = await this.client.json<Array<{ id?: unknown }>>(
          `/rest/v1/customer_assignments?${new URLSearchParams({
            organization_id: `eq.${staff.tenantId}`,
            customer_id: `eq.${app.customer_id}`,
            member_id: `eq.${memberId}`,
            select: "id",
            limit: "1",
          }).toString()}`,
        );
      } catch {
        throw new ApiError("dependency_unavailable", "Application access could not be verified.");
      }
      if (assignments.length === 0) {
        throw new ApiError("forbidden", "You are not assigned to this customer.");
      }
    }
    return app;
  }

  private async resolveCustomerContact(customerId: string): Promise<{
    email?: string;
    phone?: string;
    name: string;
  }> {
    let authUserId: string | undefined;
    try {
      const rows = await this.client.json<Array<{ auth_user_id?: unknown }>>(
        `/rest/v1/customer_auth_identities?customer_id=eq.${encodeURIComponent(
          customerId,
        )}&select=auth_user_id&limit=1`,
      );
      if (typeof rows[0]?.auth_user_id === "string") authUserId = rows[0].auth_user_id;
    } catch {
      throw new ApiError("dependency_unavailable", "Customer contact details are unavailable.");
    }

    let email: string | undefined;
    let authPhone: string | undefined;
    let metadataName: string | undefined;
    if (authUserId !== undefined && isUuid(authUserId)) {
      try {
        const raw = await this.client.json<unknown>(
          `/auth/v1/admin/users/${encodeURIComponent(authUserId)}`,
        );
        if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
          const record = raw as Record<string, unknown>;
          if (typeof record.email === "string" && record.email.trim().length > 0) {
            const normalized = record.email.trim().toLowerCase();
            if (!hasControlCharacter(normalized)) email = normalized;
          }
          if (typeof record.phone === "string" && record.phone.trim().length > 0) {
            authPhone = record.phone.trim();
          }
          const metadata = record.user_metadata;
          if (typeof metadata === "object" && metadata !== null && !Array.isArray(metadata)) {
            const fullName = (metadata as Record<string, unknown>).full_name;
            if (typeof fullName === "string" && fullName.trim().length > 0) {
              metadataName = fullName.trim();
            }
          }
        }
      } catch {
        // Profile fields below may still provide a usable phone/name.
      }
    }

    let profileName: string | undefined;
    let profilePhone: string | undefined;
    let profileVersionId: string | undefined;
    try {
      const versions = await this.client.json<Array<{ id?: unknown }>>(
        `/rest/v1/customer_profile_versions?customer_id=eq.${encodeURIComponent(
          customerId,
        )}&select=id&order=version.desc&limit=1`,
      );
      if (typeof versions[0]?.id === "string") profileVersionId = versions[0].id;
    } catch {
      // Profile lookup is best effort for contact channels.
    }
    if (profileVersionId !== undefined) {
      try {
        const fields = await this.client.json<
          Array<{ field_name?: unknown; field_value?: unknown; status?: unknown }>
        >(
          `/rest/v1/customer_profile_fields?profile_version_id=eq.${encodeURIComponent(
            profileVersionId,
          )}&select=field_name,field_value,status&order=created_at.desc`,
        );
        for (const field of fields) {
          if (field.status === "rejected" || field.status === "superseded") continue;
          if (typeof field.field_value !== "string") continue;
          const value = field.field_value.trim();
          if (value.length === 0) continue;
          if (profilePhone === undefined && field.field_name === "phone") {
            profilePhone = value;
          }
          if (
            profileName === undefined &&
            typeof field.field_name === "string" &&
            ["full_name", "legal_name", "display_name"].includes(field.field_name)
          ) {
            profileName = value;
          }
        }
      } catch {
        // Best effort.
      }
    }

    let phone: string | undefined;
    for (const candidate of [profilePhone, authPhone]) {
      if (candidate === undefined) continue;
      try {
        phone = normalizePhoneNumber(candidate);
        break;
      } catch {
        // Try the next candidate.
      }
    }

    return {
      ...(email === undefined ? {} : { email }),
      ...(phone === undefined ? {} : { phone }),
      name: profileName ?? metadataName ?? "Customer",
    };
  }
}

function requireMessageOtpStaff(principal: Principal | null): StaffPrincipal {
  const staff = requireStaff(principal);
  if (staff.role !== "owner" && staff.role !== "admin" && staff.role !== "operator") {
    throw new ApiError(
      "forbidden",
      "Only Owners, Admins and Operators can request approval codes.",
    );
  }
  return staff;
}

function requireMemberId(staff: StaffPrincipal): string {
  if (staff.memberId === undefined || !isUuid(staff.memberId)) {
    throw new ApiError("forbidden", "Staff member context is missing.");
  }
  return staff.memberId;
}

function validateUuid(value: unknown, message: string): string {
  if (typeof value !== "string" || !isUuid(value)) {
    throw new ApiError("validation_error", message);
  }
  return value;
}

function validateChannel(value: unknown): OtpChannelSelection {
  if (value === undefined || value === null || value === "") return "any";
  if (value === "any" || value === "email" || value === "sms") return value;
  throw new ApiError("validation_error", "Approval code channel is invalid.");
}

export function parseOtpConfig(env: Record<string, string | undefined>): {
  codeSecret?: string;
  ttlSeconds: number;
  maxAttempts: number;
} {
  const secret = env.OTP_HASH_SECRET?.trim();
  if (secret !== undefined && secret.length > 0 && secret.length < 32) {
    throw new Error("OTP_HASH_SECRET must be at least 32 characters when configured.");
  }
  const ttlRaw = env.OTP_TTL_SECONDS?.trim();
  let ttlSeconds = 600;
  if (ttlRaw !== undefined && ttlRaw.length > 0) {
    const parsed = Number(ttlRaw);
    if (!Number.isInteger(parsed) || parsed < 300 || parsed > 1800) {
      throw new Error("OTP_TTL_SECONDS must be between 300 and 1800.");
    }
    ttlSeconds = parsed;
  }
  const attemptsRaw = env.OTP_MAX_ATTEMPTS?.trim();
  let maxAttempts = 5;
  if (attemptsRaw !== undefined && attemptsRaw.length > 0) {
    const parsed = Number(attemptsRaw);
    if (!Number.isInteger(parsed) || parsed < 3 || parsed > 10) {
      throw new Error("OTP_MAX_ATTEMPTS must be between 3 and 10.");
    }
    maxAttempts = parsed;
  }
  return {
    ...(secret !== undefined && secret.length > 0 ? { codeSecret: secret } : {}),
    ttlSeconds,
    maxAttempts,
  };
}
