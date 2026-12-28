import { createHash } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import {
  normalizeSupabaseUrl,
  requireServiceRoleKey,
  SupabaseRestClient,
  type SupabaseServerConfig,
} from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";

export type StaffInvitationOnboardingOptions = {
  supabase: SupabaseServerConfig;
  now?: () => Date;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
};

export type InvitationInspection = {
  email: string;
  role: string;
  organizationName: string;
  expiresAt: string;
};

export type AcceptedInvitation = {
  email: string;
  organizationId: string;
  organizationName: string;
  role: string;
  memberId: string;
};

type InvitationRow = {
  id: string;
  organization_id: string;
  email: string;
  role: string;
  status: string;
  expires_at: string;
};

const INVITATION_TOKEN_PATTERN = /^[0-9a-f]{64}$/i;
const STAFF_ROLE_VALUES = new Set(["owner", "admin", "operator", "reviewer"]);

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
}

function normalizeToken(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiError("validation_error", "Invitation token is invalid.");
  }
  const token = value.trim();
  if (!INVITATION_TOKEN_PATTERN.test(token)) {
    throw new ApiError("validation_error", "Invitation token is invalid.");
  }
  return token;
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

function parseJsonText(text: string): unknown {
  if (text.trim().length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function errorDetailFromText(text: string): string {
  const parsed = parseJsonText(text);
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    for (const key of ["message", "msg", "error_description", "error"]) {
      if (typeof record[key] === "string" && record[key].trim().length > 0) {
        return record[key].trim();
      }
    }
  }
  return text.trim();
}

export class StaffInvitationOnboardingService {
  private readonly client: SupabaseRestClient;
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly rateLimitMax: number;
  private readonly rateLimitWindowMs: number;
  private readonly rateEvents = new Map<string, number[]>();

  constructor(options: StaffInvitationOnboardingOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.baseUrl = normalizeSupabaseUrl(options.supabase.url);
    this.serviceRoleKey = requireServiceRoleKey(options.supabase.serviceRoleKey);
    this.fetchImpl = options.supabase.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.rateLimitMax = options.rateLimitMax ?? 10;
    this.rateLimitWindowMs = options.rateLimitWindowMs ?? 15 * 60_000;
  }

  async inspectInvitation(tokenInput: unknown): Promise<InvitationInspection> {
    const token = normalizeToken(tokenInput);
    const invitation = await this.requirePendingInvitation(token);
    const organizationName = await this.resolveOrganizationName(invitation.organization_id);
    return {
      email: invitation.email,
      role: invitation.role,
      organizationName,
      expiresAt: invitation.expires_at,
    };
  }

  async acceptNewAccount(input: {
    token: unknown;
    fullName: unknown;
    password: unknown;
  }): Promise<AcceptedInvitation> {
    const token = normalizeToken(input.token);
    const fullName = normalizeFullName(input.fullName);
    const password = validatePassword(input.password);
    const tokenHash = sha256Hex(token);
    this.checkRateLimit(`accept:${tokenHash}`);

    const invitation = await this.requirePendingInvitation(token);
    const organizationName = await this.resolveOrganizationName(invitation.organization_id);
    const email = invitation.email.trim().toLowerCase();

    let createResponse: Response;
    try {
      createResponse = await this.client.request(
        "/auth/v1/admin/users",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            email,
            password,
            email_confirm: true,
            app_metadata: { role: invitation.role, account_type: "staff" },
            user_metadata: { full_name: fullName, account_type: "staff" },
          }),
        },
        true,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Authentication service is unavailable.");
    }
    const createdText = await createResponse.text();
    if (!createResponse.ok) {
      const detail = errorDetailFromText(createdText);
      if (
        createResponse.status === 400 ||
        createResponse.status === 409 ||
        createResponse.status === 422
      ) {
        if (/already|exists|registered|duplicate/i.test(detail)) {
          throw new ApiError(
            "conflict",
            "An account with this email already exists. Sign in with that account and accept the invitation from the staff workspace.",
          );
        }
      }
      throw new ApiError("dependency_unavailable", "Staff account could not be created.");
    }
    const created = parseJsonText(createdText);
    if (
      typeof created !== "object" ||
      created === null ||
      Array.isArray(created) ||
      typeof (created as { id?: unknown }).id !== "string" ||
      !isUuid((created as { id: string }).id)
    ) {
      throw new ApiError("dependency_unavailable", "Staff account response was invalid.");
    }
    const userId = (created as { id: string }).id;

    try {
      const accessToken = await this.signInWithPassword(email, password);
      const accepted = await this.acceptInvitationWithUserToken(token, accessToken);
      return {
        email,
        organizationId: accepted.organizationId,
        organizationName,
        role: accepted.role,
        memberId: accepted.memberId,
      };
    } catch (error) {
      await this.deleteAuthUserSafe(userId);
      if (error instanceof ApiError) throw error;
      throw new ApiError("dependency_unavailable", "Invitation could not be accepted.");
    }
  }

  private async requirePendingInvitation(token: string): Promise<InvitationRow> {
    const tokenHash = sha256Hex(token);
    let rows: InvitationRow[];
    try {
      rows = await this.client.json<InvitationRow[]>(
        `/rest/v1/organization_invitations?token_hash=eq.${tokenHash}&select=id,organization_id,email,role,status,expires_at&limit=1`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Invitation service is unavailable.");
    }
    const row = rows[0];
    if (row === undefined) {
      throw new ApiError("not_found", "Invitation was not found.");
    }
    if (row.status === "accepted") {
      throw new ApiError("conflict", "This invitation was already accepted.");
    }
    if (row.status !== "pending") {
      throw new ApiError("conflict", "This invitation is no longer pending.");
    }
    if (
      !Number.isFinite(Date.parse(row.expires_at)) ||
      Date.parse(row.expires_at) <= this.now().getTime()
    ) {
      try {
        await this.client.request(
          `/rest/v1/organization_invitations?id=eq.${encodeURIComponent(row.id)}`,
          {
            method: "PATCH",
            headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
            body: JSON.stringify({ status: "expired" }),
          },
        );
      } catch {
        // Best effort status update; the invitation is rejected below regardless.
      }
      throw new ApiError("conflict", "This invitation has expired.");
    }
    if (
      typeof row.email !== "string" ||
      row.email.trim().length === 0 ||
      !STAFF_ROLE_VALUES.has(row.role) ||
      !isUuid(row.organization_id)
    ) {
      throw new ApiError("conflict", "This invitation is no longer valid.");
    }
    return row;
  }

  private async resolveOrganizationName(organizationId: string): Promise<string> {
    try {
      const rows = await this.client.json<Array<{ name?: unknown }>>(
        `/rest/v1/organizations?id=eq.${encodeURIComponent(organizationId)}&select=name&limit=1`,
      );
      if (typeof rows[0]?.name === "string" && rows[0].name.trim().length > 0) {
        return rows[0].name.trim();
      }
    } catch {
      // Fall through to a safe generic organization label.
    }
    return "your organization";
  }

  private async signInWithPassword(email: string, password: string): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          apikey: this.serviceRoleKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ email, password }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Authentication service is unavailable.");
    }
    const text = await response.text();
    if (!response.ok) {
      throw new ApiError("dependency_unavailable", "Staff account sign-in failed.");
    }
    const parsed = parseJsonText(text);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      typeof (parsed as { access_token?: unknown }).access_token !== "string" ||
      (parsed as { access_token: string }).access_token.length === 0
    ) {
      throw new ApiError("dependency_unavailable", "Staff account sign-in response was invalid.");
    }
    return (parsed as { access_token: string }).access_token;
  }

  private async acceptInvitationWithUserToken(
    token: string,
    accessToken: string,
  ): Promise<{ organizationId: string; role: string; memberId: string }> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/rest/v1/rpc/staff_accept_invitation`, {
        method: "POST",
        headers: {
          apikey: this.serviceRoleKey,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ p_token: token }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Invitation service is unavailable.");
    }
    const text = await response.text();
    if (!response.ok) {
      const detail = errorDetailFromText(text).toLowerCase();
      if (detail.includes("invitation_not_found")) {
        throw new ApiError("not_found", "Invitation was not found.");
      }
      if (detail.includes("invitation_expired")) {
        throw new ApiError("conflict", "This invitation has expired.");
      }
      if (detail.includes("invitation_email_mismatch")) {
        throw new ApiError("conflict", "Invitation email does not match the account email.");
      }
      if (detail.includes("staff_membership_exists")) {
        throw new ApiError("conflict", "This account already belongs to a staff workspace.");
      }
      throw new ApiError("dependency_unavailable", "Invitation could not be accepted.");
    }
    const parsed = parseJsonText(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new ApiError("dependency_unavailable", "Invitation response was invalid.");
    }
    const record = parsed as Record<string, unknown>;
    const organizationId = record.organization_id;
    const memberId = record.member_id;
    const role = record.role;
    if (
      typeof organizationId !== "string" ||
      !isUuid(organizationId) ||
      typeof memberId !== "string" ||
      !isUuid(memberId) ||
      typeof role !== "string" ||
      !STAFF_ROLE_VALUES.has(role)
    ) {
      throw new ApiError("dependency_unavailable", "Invitation response was invalid.");
    }
    return { organizationId, role, memberId };
  }

  private async deleteAuthUserSafe(userId: string): Promise<void> {
    try {
      await this.client.request(
        `/auth/v1/admin/users/${encodeURIComponent(userId)}`,
        {
          method: "DELETE",
          headers: { Accept: "application/json" },
        },
        true,
      );
    } catch {
      // Best-effort cleanup of a partially-created account.
    }
  }

  private checkRateLimit(key: string): void {
    const nowMs = this.now().getTime();
    const recent = (this.rateEvents.get(key) ?? []).filter(
      (timestamp) => nowMs - timestamp < this.rateLimitWindowMs,
    );
    if (recent.length >= this.rateLimitMax) {
      this.rateEvents.set(key, recent);
      throw new ApiError("rate_limited", "Too many attempts. Please try again later.");
    }
    recent.push(nowMs);
    this.rateEvents.set(key, recent);
    if (this.rateEvents.size > 5000) {
      const oldest = this.rateEvents.keys().next().value;
      if (oldest !== undefined) this.rateEvents.delete(oldest);
    }
  }
}

export function loadStaffInvitationOnboardingService(
  env: Record<string, string | undefined>,
): StaffInvitationOnboardingService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (url.length === 0 || serviceRoleKey.length === 0) return undefined;
  return new StaffInvitationOnboardingService({
    supabase: { url, serviceRoleKey },
  });
}
