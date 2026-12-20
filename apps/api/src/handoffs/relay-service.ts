import { createHash, randomBytes } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import type { JobTokenClaims } from "@formpilot/shared/job-token";
import { requireCustomer } from "../auth/guards.js";
import type { Principal } from "../auth/principal.js";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import { ApiError } from "../http/errors.js";

export type BrowserRelayServiceOptions = {
  supabase: SupabaseServerConfig;
  publicWsUrl?: string;
  ticketTtlSeconds?: number;
  now?: () => Date;
};

export type IssuedRelayTicket = {
  handoffId: string;
  sessionId: string;
  ticket: string;
  wsUrl: string;
  expiresAt: string;
  sessionExpiresAt: string;
  mode: "assisted_kiosk" | "remote_handoff";
};

export type RelayVerification = {
  sessionId: string;
  handoffId: string;
  tenantId: string;
  customerId: string;
  automationJobId: string;
  mode: "assisted_kiosk" | "remote_handoff";
  expiresAt: string;
  customerAuthUserId: string;
  ticketId: string;
};

const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SAFE_REASON_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const RELAY_TTL_MAX_SECONDS = 900;
const TICKET_TTL_DEFAULT_SECONDS = 120;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

export function validateRelayPublicWsUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("BROWSER_RELAY_PUBLIC_WS_URL is invalid.");
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "wss:" && !(parsed.protocol === "ws:" && localHost)) {
    throw new Error("BROWSER_RELAY_PUBLIC_WS_URL must use wss except localhost development.");
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error("BROWSER_RELAY_PUBLIC_WS_URL must not contain credentials.");
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new Error("BROWSER_RELAY_PUBLIC_WS_URL must not contain query or fragment components.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

export class BrowserRelayService {
  private readonly client: SupabaseRestClient;
  private readonly publicWsUrl: string | undefined;
  private readonly ticketTtlSeconds: number;
  private readonly now: () => Date;

  constructor(options: BrowserRelayServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.publicWsUrl =
      options.publicWsUrl === undefined ? undefined : validateRelayPublicWsUrl(options.publicWsUrl);
    this.ticketTtlSeconds = options.ticketTtlSeconds ?? TICKET_TTL_DEFAULT_SECONDS;
    if (
      !Number.isInteger(this.ticketTtlSeconds) ||
      this.ticketTtlSeconds < 30 ||
      this.ticketTtlSeconds > 300
    ) {
      throw new Error("Relay ticket TTL must be an integer between 30 and 300 seconds.");
    }
    this.now = options.now ?? (() => new Date());
  }

  async issueCustomerTicket(
    principal: Principal | null,
    handoffId: string,
  ): Promise<IssuedRelayTicket> {
    const customer = requireCustomer(principal);
    if (!isUuid(handoffId)) {
      throw new ApiError("validation_error", "Handoff ID must be a UUID.");
    }
    if (!isUuid(customer.userId)) {
      throw new ApiError("forbidden", "A valid customer auth identity is required.");
    }
    if (this.publicWsUrl === undefined) {
      throw new ApiError("conflict", "Browser relay is not configured for this environment.");
    }

    let handoffs: Array<{
      id: string;
      customer_id: string;
      mode: string;
      status: string;
      expires_at: string;
    }>;
    try {
      handoffs = await this.client.json(
        `/rest/v1/human_handoff_sessions?${query({
          id: `eq.${handoffId}`,
          customer_id: `eq.${customer.customerId}`,
          select: "id,customer_id,mode,status,expires_at",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Relay handoff state is unavailable.");
    }
    const handoff = handoffs[0];
    if (handoff === undefined || handoff.customer_id !== customer.customerId) {
      throw new ApiError("not_found", "Handoff was not found.");
    }
    const nowMs = this.now().getTime();
    if (
      (handoff.status !== "pending" && handoff.status !== "in_progress") ||
      Date.parse(handoff.expires_at) <= nowMs
    ) {
      throw new ApiError("conflict", "This handoff is no longer active.");
    }

    let sessions: Array<{
      id: string;
      handoff_id: string;
      customer_id: string;
      mode: "assisted_kiosk" | "remote_handoff";
      status: string;
      expires_at: string;
    }>;
    try {
      sessions = await this.client.json(
        `/rest/v1/browser_relay_sessions?${query({
          handoff_id: `eq.${handoffId}`,
          customer_id: `eq.${customer.customerId}`,
          status: "in.(pending,active)",
          select: "id,handoff_id,customer_id,mode,status,expires_at",
          order: "created_at.desc",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Relay session state is unavailable.");
    }
    const session = sessions[0];
    if (session === undefined) {
      throw new ApiError("conflict", "No active browser relay session is available.");
    }
    if (Date.parse(session.expires_at) <= nowMs) {
      await this.expireDue().catch(() => undefined);
      throw new ApiError("conflict", "The browser relay session has expired.");
    }

    const ticket = randomBytes(32).toString("base64url");
    const tokenHash = sha256Hex(ticket);
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/browser_relay_session_issue_ticket", {
        method: "POST",
        body: JSON.stringify({
          p_relay_session_id: session.id,
          p_token_hash: tokenHash,
          p_customer_auth_user_id: customer.userId,
          p_ttl_seconds: this.ticketTtlSeconds,
        }),
      });
    } catch {
      throw new ApiError("forbidden", "Relay access is not authorized for this customer.");
    }
    if (!isRecord(raw) || typeof raw.expires_at !== "string") {
      throw new ApiError("dependency_unavailable", "Relay ticket response was invalid.");
    }
    return {
      handoffId,
      sessionId: session.id,
      ticket,
      wsUrl: `${this.publicWsUrl}/v1/relay/${session.id}`,
      expiresAt: raw.expires_at,
      sessionExpiresAt: session.expires_at,
      mode: session.mode,
    };
  }

  async createSessionForWorker(input: {
    claims: JobTokenClaims;
    handoffId: unknown;
    ttlSeconds?: unknown;
  }): Promise<{
    sessionId: string;
    handoffId: string;
    status: string;
    mode: "assisted_kiosk" | "remote_handoff";
    expiresAt: string;
  }> {
    const { claims } = input;
    if (
      claims.scope !== "submission.execute" ||
      claims.worker_pool !== "browser" ||
      claims.job_type !== "submit"
    ) {
      throw new ApiError("forbidden", "Job token does not authorize browser relay sessions.");
    }
    if (typeof input.handoffId !== "string" || !isUuid(input.handoffId)) {
      throw new ApiError("validation_error", "Handoff ID must be a UUID.");
    }
    const ttlSeconds = input.ttlSeconds === undefined ? RELAY_TTL_MAX_SECONDS : input.ttlSeconds;
    if (
      typeof ttlSeconds !== "number" ||
      !Number.isInteger(ttlSeconds) ||
      ttlSeconds < 60 ||
      ttlSeconds > RELAY_TTL_MAX_SECONDS
    ) {
      throw new ApiError(
        "validation_error",
        "Relay session TTL must be between 60 and 900 seconds.",
      );
    }
    let handoffs: Array<{
      id: string;
      tenant_id: string;
      customer_id: string;
      job_id: string;
      status: string;
      expires_at: string;
    }>;
    try {
      handoffs = await this.client.json(
        `/rest/v1/human_handoff_sessions?${query({
          id: `eq.${input.handoffId}`,
          select: "id,tenant_id,customer_id,job_id,status,expires_at",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Handoff state is unavailable.");
    }
    const handoff = handoffs[0];
    if (
      handoff === undefined ||
      handoff.tenant_id !== claims.tenant_id ||
      handoff.customer_id !== claims.customer_id ||
      handoff.job_id !== claims.sub ||
      (handoff.status !== "pending" && handoff.status !== "in_progress") ||
      Date.parse(handoff.expires_at) <= this.now().getTime()
    ) {
      throw new ApiError("forbidden", "Handoff is not active for this authenticated job.");
    }

    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/browser_relay_session_create", {
        method: "POST",
        body: JSON.stringify({
          p_handoff_id: input.handoffId,
          p_worker_id: claims.worker_id,
          p_ttl_seconds: ttlSeconds,
        }),
      });
    } catch {
      throw new ApiError("conflict", "Relay session could not be created for this handoff.");
    }
    if (
      !isRecord(raw) ||
      typeof raw.id !== "string" ||
      raw.tenant_id !== claims.tenant_id ||
      raw.customer_id !== claims.customer_id ||
      raw.automation_job_id !== claims.sub ||
      raw.handoff_id !== input.handoffId ||
      typeof raw.expires_at !== "string" ||
      (raw.mode !== "assisted_kiosk" && raw.mode !== "remote_handoff") ||
      typeof raw.status !== "string"
    ) {
      throw new ApiError("forbidden", "Relay session does not match the authenticated job.");
    }
    return {
      sessionId: raw.id,
      handoffId: input.handoffId,
      status: raw.status,
      mode: raw.mode,
      expiresAt: raw.expires_at,
    };
  }

  async verifyTicketForGateway(input: {
    ticket: unknown;
    sessionId: unknown;
  }): Promise<RelayVerification> {
    if (
      typeof input.ticket !== "string" ||
      !TICKET_PATTERN.test(input.ticket) ||
      typeof input.sessionId !== "string" ||
      !isUuid(input.sessionId)
    ) {
      throw new ApiError("forbidden", "Relay ticket is invalid or expired.");
    }
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/browser_relay_ticket_verify", {
        method: "POST",
        body: JSON.stringify({
          p_ticket_hash: sha256Hex(input.ticket),
          p_relay_session_id: input.sessionId,
        }),
      });
    } catch {
      throw new ApiError("forbidden", "Relay ticket is invalid or expired.");
    }
    if (
      !isRecord(raw) ||
      raw.session_id !== input.sessionId ||
      typeof raw.handoff_id !== "string" ||
      typeof raw.tenant_id !== "string" ||
      typeof raw.customer_id !== "string" ||
      typeof raw.automation_job_id !== "string" ||
      typeof raw.expires_at !== "string" ||
      typeof raw.customer_auth_user_id !== "string" ||
      typeof raw.ticket_id !== "string" ||
      (raw.mode !== "assisted_kiosk" && raw.mode !== "remote_handoff")
    ) {
      throw new ApiError("forbidden", "Relay ticket is invalid or expired.");
    }
    return {
      sessionId: input.sessionId,
      handoffId: raw.handoff_id,
      tenantId: raw.tenant_id,
      customerId: raw.customer_id,
      automationJobId: raw.automation_job_id,
      mode: raw.mode,
      expiresAt: raw.expires_at,
      customerAuthUserId: raw.customer_auth_user_id,
      ticketId: raw.ticket_id,
    };
  }

  async revokeSession(
    sessionId: string,
    reason: string,
  ): Promise<{ sessionId: string; status: string }> {
    if (!isUuid(sessionId)) {
      throw new ApiError("validation_error", "Relay session ID must be a UUID.");
    }
    const safeReason = SAFE_REASON_PATTERN.test(reason) ? reason : "revoked";
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/browser_relay_session_revoke", {
        method: "POST",
        body: JSON.stringify({ p_relay_session_id: sessionId, p_reason: safeReason }),
      });
    } catch {
      throw new ApiError("conflict", "Relay session could not be revoked.");
    }
    if (!isRecord(raw) || raw.id !== sessionId || typeof raw.status !== "string") {
      throw new ApiError("dependency_unavailable", "Relay revocation response was invalid.");
    }
    return { sessionId, status: raw.status };
  }

  async getSessionStatus(
    sessionId: string,
  ): Promise<{ active: boolean; status: string; expiresAt: string | null }> {
    if (!isUuid(sessionId)) {
      throw new ApiError("validation_error", "Relay session ID must be a UUID.");
    }
    let sessions: Array<{
      id: string;
      status: string;
      expires_at: string;
      handoff_id: string;
    }>;
    try {
      sessions = await this.client.json(
        `/rest/v1/browser_relay_sessions?${query({
          id: `eq.${sessionId}`,
          select: "id,status,expires_at,handoff_id",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Relay session state is unavailable.");
    }
    const session = sessions[0];
    if (session === undefined) {
      return { active: false, status: "not_found", expiresAt: null };
    }
    if (session.status !== "pending" && session.status !== "active") {
      return { active: false, status: session.status, expiresAt: session.expires_at };
    }
    if (Date.parse(session.expires_at) <= this.now().getTime()) {
      return { active: false, status: "expired", expiresAt: session.expires_at };
    }
    let handoffs: Array<{ status: string; expires_at: string }>;
    try {
      handoffs = await this.client.json(
        `/rest/v1/human_handoff_sessions?${query({
          id: `eq.${session.handoff_id}`,
          select: "status,expires_at",
          limit: "1",
        })}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Relay handoff state is unavailable.");
    }
    const handoff = handoffs[0];
    if (
      handoff === undefined ||
      (handoff.status !== "pending" && handoff.status !== "in_progress") ||
      Date.parse(handoff.expires_at) <= this.now().getTime()
    ) {
      return { active: false, status: "handoff_inactive", expiresAt: session.expires_at };
    }
    return { active: true, status: session.status, expiresAt: session.expires_at };
  }

  async expireDue(): Promise<number> {
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/browser_relay_session_expire_due", {
        method: "POST",
        body: JSON.stringify({ p_now: this.now().toISOString() }),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Relay expiry cleanup is unavailable.");
    }
    return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : 0;
  }
}

export type BrowserRelayRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

export function loadBrowserRelayService(
  env: Record<string, string | undefined>,
  options: BrowserRelayRuntimeOptions = {},
): BrowserRelayService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const wsUrl = env.BROWSER_RELAY_PUBLIC_WS_URL?.trim() ?? "";
  if (url.length === 0 && serviceRoleKey.length === 0 && wsUrl.length === 0) {
    return undefined;
  }
  if (url.length === 0 || serviceRoleKey.length === 0 || wsUrl.length === 0) {
    throw new Error(
      "SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and BROWSER_RELAY_PUBLIC_WS_URL must be configured together.",
    );
  }
  const ticketTtlRaw = env.BROWSER_RELAY_TICKET_TTL_SECONDS?.trim();
  let ticketTtlSeconds = TICKET_TTL_DEFAULT_SECONDS;
  if (ticketTtlRaw !== undefined && ticketTtlRaw.length > 0) {
    const parsed = Number(ticketTtlRaw);
    if (!Number.isInteger(parsed) || parsed < 30 || parsed > 300) {
      throw new Error("BROWSER_RELAY_TICKET_TTL_SECONDS must be between 30 and 300.");
    }
    ticketTtlSeconds = parsed;
  }
  return new BrowserRelayService({
    supabase: {
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    },
    publicWsUrl: wsUrl,
    ticketTtlSeconds,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

// Re-exported for tests that validate hash-only storage behavior.
export function relayTicketHash(ticket: string): string {
  if (!TICKET_PATTERN.test(ticket)) throw new Error("Relay ticket format is invalid.");
  const hash = sha256Hex(ticket);
  if (!HASH_PATTERN.test(hash)) throw new Error("Relay ticket hash was invalid.");
  return hash;
}
