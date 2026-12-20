import { createHash } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import { requireStaff } from "../auth/guards.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import {
  SupabaseRequestError,
  SupabaseRestClient,
  type SupabaseServerConfig,
} from "../documents/supabase-rest.js";
import {
  EmailWorkflowService,
  type EmailWorkflowDeliveryStatus,
  type ManualDeliveryPayload,
} from "./email-workflows.js";

export type AuthEmailWorkflowOptions = {
  supabase: SupabaseServerConfig;
  emailWorkflows: EmailWorkflowService;
  appBaseUrl: string;
  now?: () => Date;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
};

export type RegistrationEmailResult = {
  status: EmailWorkflowDeliveryStatus;
  deliveryId?: string;
};

export type PasswordResetEmailResult = {
  accepted: true;
  delivery: "sent" | "ignored" | "disabled" | "failed";
};

export type StaffInvitationEmailResult = {
  status: EmailWorkflowDeliveryStatus;
  manualDelivery?: ManualDeliveryPayload;
  providerMessageId?: string;
};

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const INVITATION_TOKEN_PATTERN = /^[0-9a-f]{64}$/i;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
}

function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiError("validation_error", "Email address is invalid.");
  }
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 320 || !EMAIL_PATTERN.test(email)) {
    throw new ApiError("validation_error", "Email address is invalid.");
  }
  return email;
}

function normalizeFullName(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiError("validation_error", "Full name is required.");
  }
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length === 0 || trimmed.length > 200 || hasControlCharacter(trimmed)) {
    throw new ApiError("validation_error", "Full name is invalid.");
  }
  return trimmed;
}

function validatePassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 200) {
    throw new ApiError("validation_error", "Password must be between 8 and 200 characters.");
  }
  if (hasControlCharacter(value)) {
    throw new ApiError("validation_error", "Password contains invalid characters.");
  }
  return value;
}

function validateBaseUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("APP_PUBLIC_URL is invalid.");
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new Error("APP_PUBLIC_URL must use HTTPS except localhost development.");
  }
  if (
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    throw new Error("APP_PUBLIC_URL must not contain credentials, query, or fragment.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeRoleLabel(role: string): string {
  if (role === "owner") return "Owner";
  if (role === "admin") return "Admin";
  if (role === "operator") return "Operator";
  if (role === "reviewer") return "Reviewer";
  return role;
}

export class AuthEmailWorkflowService {
  private readonly client: SupabaseRestClient;
  private readonly emailWorkflows: EmailWorkflowService;
  private readonly appBaseUrl: string;
  private readonly now: () => Date;
  private readonly rateLimitMax: number;
  private readonly rateLimitWindowMs: number;
  private readonly rateEvents = new Map<string, number[]>();

  constructor(options: AuthEmailWorkflowOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.emailWorkflows = options.emailWorkflows;
    this.appBaseUrl = validateBaseUrl(options.appBaseUrl);
    this.now = options.now ?? (() => new Date());
    this.rateLimitMax = options.rateLimitMax ?? 5;
    this.rateLimitWindowMs = options.rateLimitWindowMs ?? 15 * 60_000;
    if (!Number.isInteger(this.rateLimitMax) || this.rateLimitMax < 1) {
      throw new Error("Auth email rate limit must be positive.");
    }
  }

  getStatus() {
    return this.emailWorkflows.getDeliveryStatus();
  }

  async registerCustomer(input: {
    email: unknown;
    password: unknown;
    fullName: unknown;
  }): Promise<RegistrationEmailResult> {
    const email = normalizeEmail(input.email);
    const password = validatePassword(input.password);
    const fullName = normalizeFullName(input.fullName);
    if (!this.emailWorkflows.liveDeliveryEnabled) {
      throw new ApiError(
        "dependency_unavailable",
        "Email delivery is not enabled; use the standard confirmation flow.",
      );
    }
    this.checkRateLimit(`register:${email}`);

    let link: { actionLink: string; userId: string | null };
    try {
      link = await this.generateAdminLink({
        type: "signup",
        email,
        password,
        data: { account_type: "customer", full_name: fullName },
        redirectTo: `${this.appBaseUrl}/portal/login`,
      });
    } catch (error) {
      if (error instanceof SupabaseRequestError) {
        if (error.status === 422 || error.status === 409) {
          throw new ApiError("conflict", "An account with this email already exists.");
        }
        if (error.status === 400) {
          throw new ApiError("validation_error", "Registration details were rejected.");
        }
      }
      throw new ApiError("dependency_unavailable", "Authentication service is unavailable.");
    }

    let delivery;
    try {
      delivery = await this.emailWorkflows.deliver({
        purpose: "email_verification",
        recipientEmail: email,
        recipientName: fullName,
        templateKey: "email_verification",
        actionUrl: link.actionLink,
      });
    } catch {
      await this.deleteAuthUserSafe(link.userId);
      throw new ApiError("dependency_unavailable", "Verification email could not be sent.");
    }
    if (delivery.status !== "sent") {
      await this.deleteAuthUserSafe(link.userId);
      throw new ApiError("dependency_unavailable", "Verification email could not be sent.");
    }
    return { status: delivery.status, deliveryId: delivery.deliveryId };
  }

  async sendPasswordReset(input: { email: unknown }): Promise<PasswordResetEmailResult> {
    const email = normalizeEmail(input.email);
    this.checkRateLimit(`password_reset:${email}`);
    if (!this.emailWorkflows.liveDeliveryEnabled) {
      return { accepted: true, delivery: "disabled" };
    }

    let link: { actionLink: string; userId: string | null };
    try {
      link = await this.generateAdminLink({
        type: "recovery",
        email,
        redirectTo: `${this.appBaseUrl}/portal/reset-password`,
      });
    } catch (error) {
      if (error instanceof SupabaseRequestError && (error.status === 404 || error.status === 422)) {
        return { accepted: true, delivery: "ignored" };
      }
      return { accepted: true, delivery: "failed" };
    }

    try {
      const delivered = await this.emailWorkflows.deliver({
        purpose: "password_reset",
        recipientEmail: email,
        templateKey: "password_reset",
        actionUrl: link.actionLink,
      });
      return {
        accepted: true,
        delivery: delivered.status === "sent" ? "sent" : "failed",
      };
    } catch {
      return { accepted: true, delivery: "failed" };
    }
  }

  async sendStaffInvitationEmail(
    principal: Principal | null,
    input: {
      email: unknown;
      role: unknown;
      token: unknown;
      expiresAt?: unknown;
    },
  ): Promise<StaffInvitationEmailResult> {
    const staff = requireStaff(principal);
    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can email staff invitations.");
    }
    if (
      !isUuid(staff.tenantId) ||
      typeof input.role !== "string" ||
      !["owner", "admin", "operator", "reviewer"].includes(input.role)
    ) {
      throw new ApiError("validation_error", "Invitation role is invalid.");
    }
    if (staff.role === "admin" && input.role === "owner") {
      throw new ApiError("forbidden", "Admins cannot invite Owners.");
    }
    if (typeof input.token !== "string" || !INVITATION_TOKEN_PATTERN.test(input.token)) {
      throw new ApiError("validation_error", "Invitation token is invalid.");
    }
    const email = normalizeEmail(input.email);
    const tokenHash = sha256Hex(input.token.trim().toLowerCase());

    let invitations: Array<{
      id: string;
      token_hash: string;
      expires_at: string;
      status: string;
    }>;
    try {
      invitations = await this.client.json(
        `/rest/v1/organization_invitations?${new URLSearchParams({
          organization_id: `eq.${staff.tenantId}`,
          email: `eq.${email}`,
          role: `eq.${input.role}`,
          status: "eq.pending",
          select: "id,token_hash,expires_at,status",
          limit: "20",
        }).toString()}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Invitation state is unavailable.");
    }
    const nowMs = this.now().getTime();
    const invitation = invitations.find(
      (row) =>
        row.status === "pending" &&
        row.token_hash.toLowerCase() === tokenHash &&
        Date.parse(row.expires_at) > nowMs,
    );
    if (invitation === undefined) {
      throw new ApiError("not_found", "Pending invitation was not found or has expired.");
    }

    const [organizationName, inviterName] = await Promise.all([
      this.resolveOrganizationName(staff.tenantId),
      staff.memberId === undefined
        ? Promise.resolve("Business Owner")
        : this.resolveMemberName(staff.memberId, "Business Owner"),
    ]);
    const actionUrl = `${this.appBaseUrl}/app?invitationToken=${encodeURIComponent(input.token.trim())}`;

    let delivered;
    try {
      delivered = await this.emailWorkflows.deliver({
        purpose: "staff_invitation",
        recipientEmail: email,
        organizationId: staff.tenantId,
        ...(staff.memberId === undefined ? {} : { organizationMemberId: staff.memberId }),
        templateKey: "staff_invitation",
        data: {
          organization_name: organizationName,
          inviter_name: inviterName,
          role: safeRoleLabel(input.role),
        },
        actionUrl,
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Invitation email could not be sent.");
    }
    return {
      status: delivered.status,
      ...(delivered.manualDelivery === undefined
        ? {}
        : { manualDelivery: delivered.manualDelivery }),
      ...(delivered.providerMessageId === undefined
        ? {}
        : { providerMessageId: delivered.providerMessageId }),
    };
  }

  private checkRateLimit(key: string): void {
    const nowMs = this.now().getTime();
    const recent = (this.rateEvents.get(key) ?? []).filter(
      (timestamp) => nowMs - timestamp < this.rateLimitWindowMs,
    );
    if (recent.length >= this.rateLimitMax) {
      this.rateEvents.set(key, recent);
      throw new ApiError("rate_limited", "Too many email requests. Please try again later.");
    }
    recent.push(nowMs);
    this.rateEvents.set(key, recent);
    if (this.rateEvents.size > 5000) {
      const oldest = this.rateEvents.keys().next().value;
      if (oldest !== undefined) this.rateEvents.delete(oldest);
    }
  }

  private async generateAdminLink(input: {
    type: "signup" | "recovery";
    email: string;
    password?: string;
    data?: Record<string, unknown>;
    redirectTo: string;
  }): Promise<{ actionLink: string; userId: string | null }> {
    const raw = await this.client.json<unknown>("/auth/v1/admin/generate_link", {
      method: "POST",
      body: JSON.stringify({
        type: input.type,
        email: input.email,
        ...(input.password === undefined ? {} : { password: input.password }),
        ...(input.data === undefined ? {} : { data: input.data }),
        redirect_to: input.redirectTo,
      }),
    });
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new ApiError("dependency_unavailable", "Authentication link response was invalid.");
    }
    const record = raw as Record<string, unknown>;
    const actionLink = record.action_link;
    if (
      typeof actionLink !== "string" ||
      (!actionLink.startsWith("https://") && !actionLink.startsWith("http://"))
    ) {
      throw new ApiError("dependency_unavailable", "Authentication link response was invalid.");
    }
    let userId: string | null = null;
    if (typeof record.id === "string" && isUuid(record.id)) userId = record.id;
    else if (
      typeof record.user === "object" &&
      record.user !== null &&
      !Array.isArray(record.user) &&
      typeof (record.user as Record<string, unknown>).id === "string" &&
      isUuid((record.user as Record<string, unknown>).id as string)
    ) {
      userId = (record.user as Record<string, unknown>).id as string;
    }
    return { actionLink, userId };
  }

  private async deleteAuthUserSafe(userId: string | null): Promise<void> {
    if (userId === null || !isUuid(userId)) return;
    try {
      await this.client.request(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
    } catch {
      // Best-effort cleanup of an unconfirmed user when email delivery failed.
    }
  }

  private async resolveOrganizationName(organizationId: string): Promise<string> {
    try {
      const rows = await this.client.json<Array<{ name?: unknown }>>(
        `/rest/v1/organizations?id=eq.${encodeURIComponent(organizationId)}&select=name&limit=1`,
      );
      const name = rows[0]?.name;
      if (typeof name === "string" && name.trim().length > 0) return name.trim();
    } catch {
      // Fall back to a generic organization label.
    }
    return "your organization";
  }

  private async resolveMemberName(memberId: string, fallback: string): Promise<string> {
    try {
      const rows = await this.client.json<Array<{ display_name?: unknown }>>(
        `/rest/v1/organization_members?id=eq.${encodeURIComponent(memberId)}&select=display_name&limit=1`,
      );
      const name = rows[0]?.display_name;
      if (typeof name === "string" && name.trim().length > 0) return name.trim();
    } catch {
      // Fall back to a generic inviter label.
    }
    return fallback;
  }
}
