import { createHash, randomBytes } from "node:crypto";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import {
  createEmailTransport,
  EmailTransportError,
  parseEmailTransportEnv,
  type EmailTransport,
} from "./email-transport.js";
import { renderEmailHtml } from "./email-templates.js";

export const EMAIL_WORKFLOW_PURPOSES = [
  "staff_invitation",
  "customer_invitation",
  "email_verification",
  "password_reset",
  "security_alert",
  "consent_update",
  "application_status",
  "business_notification",
  "approval_otp",
  "connect_otp",
] as const;
export type EmailWorkflowPurpose = (typeof EMAIL_WORKFLOW_PURPOSES)[number];

const MANUAL_TOKEN_PURPOSES = new Set([
  "staff_invitation",
  "customer_invitation",
  "email_verification",
  "password_reset",
  "security_alert",
]);

export type EmailWorkflowConfig = {
  appBaseUrl?: string;
  domainVerified: boolean;
  liveDeliveryEnabled: boolean;
  manualTokenTtlSeconds: number;
  from?: string;
};

export type EmailWorkflowDeliveryStatus =
  | "sent"
  | "failed"
  | "manual_required"
  | "blocked_domain_unverified";

export type ManualDeliveryPayload = {
  subject: string;
  text: string;
  token?: string;
  actionUrl?: string;
  expiresAt?: string;
};

export type EmailWorkflowResult = {
  deliveryId: string;
  purpose: EmailWorkflowPurpose;
  status: EmailWorkflowDeliveryStatus;
  manualDelivery?: ManualDeliveryPayload;
  providerMessageId?: string;
  errorCode?: string;
};

export type DeliverEmailWorkflowInput = {
  purpose: EmailWorkflowPurpose;
  recipientEmail: string;
  recipientName?: string;
  organizationId?: string;
  organizationMemberId?: string;
  templateKey?: string;
  data?: Record<string, string>;
  actionPath?: string;
  actionUrl?: string;
  maxAttempts?: number;
};

export type IssueManualTokenInput = {
  purpose: EmailWorkflowPurpose;
  recipientEmail: string;
  organizationId?: string;
  organizationMemberId?: string;
  ttlSeconds?: number;
};

export type IssuedManualToken = {
  token: string;
  expiresAt: string;
  purpose: EmailWorkflowPurpose;
  tokenId: string;
};

export type EmailWorkflowServiceOptions = {
  supabase: SupabaseServerConfig;
  config: EmailWorkflowConfig;
  transport?: EmailTransport;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  randomBytesImpl?: (size: number) => Buffer;
  maxAttempts?: number;
  retryBaseMs?: number;
};

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const SAFE_TEMPLATE_KEY = /^[a-z][a-z0-9_]{1,63}$/;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeEmail(value: unknown): { email: string; hash: string; domain: string } {
  if (typeof value !== "string") throw new Error("Email recipient is invalid.");
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 320 || !EMAIL_PATTERN.test(email)) {
    throw new Error("Email recipient is invalid.");
  }
  return {
    email,
    hash: sha256Hex(email),
    domain: email.slice(email.indexOf("@") + 1),
  };
}

function validateBaseUrl(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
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
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error("APP_PUBLIC_URL must not contain credentials.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function validateData(data: Record<string, string> | undefined): Record<string, string> {
  if (data === undefined) return {};
  const keys = Object.keys(data);
  if (keys.length > 20) throw new Error("Email template data is too large.");
  const result: Record<string, string> = {};
  for (const key of keys) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)) {
      throw new Error("Email template data key is invalid.");
    }
    const value = data[key];
    if (
      typeof value !== "string" ||
      value.length > 500 ||
      value.includes("\u0000") ||
      hasControlCharacter(value)
    ) {
      throw new Error("Email template data value is invalid.");
    }
    result[key] = value;
  }
  return result;
}

function validateActionUrl(value: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 2000) {
    throw new Error("Email workflow action URL is invalid.");
  }
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Email workflow action URL is invalid.");
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
    throw new Error("Email workflow action URL must use HTTPS.");
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error("Email workflow action URL must not contain credentials.");
  }
  return parsed.toString();
}

function interpolate(template: string, data: Record<string, string>): string {
  return template.replace(/\{\{([A-Za-z][A-Za-z0-9_]{0,39})\}\}/g, (_match, key: string) => {
    const value = data[key];
    return value === undefined ? `[${key}]` : value;
  });
}

type EmailTemplate = {
  templateKey: string;
  subject: string;
  body: string[];
  requiresActionLink: boolean;
};

const TEMPLATES: Record<EmailWorkflowPurpose, EmailTemplate> = {
  staff_invitation: {
    templateKey: "staff_invitation",
    subject: "You are invited to join {{organization_name}} on FormPilot",
    body: [
      "Hello {{recipient_name}},",
      "{{inviter_name}} invited you to join {{organization_name}} on FormPilot as {{role}}.",
      "Open this single-use invitation link before it expires. If you do not have an account yet, you will create one with this link:",
      "{{action_url}}",
      "If you were not expecting this invitation, contact the business owner.",
    ],
    requiresActionLink: true,
  },
  customer_invitation: {
    templateKey: "customer_invitation",
    subject: "Your FormPilot customer portal invitation",
    body: [
      "Hello {{recipient_name}},",
      "{{inviter_name}} from {{organization_name}} invited you to access your customer portal on FormPilot.",
      "Open this single-use invitation link before it expires:",
      "{{action_url}}",
      "Only use this link if you recognize the business.",
    ],
    requiresActionLink: true,
  },
  email_verification: {
    templateKey: "email_verification",
    subject: "Verify your FormPilot email address",
    body: [
      "Hello {{recipient_name}},",
      "Confirm your email address using this single-use verification link:",
      "{{action_url}}",
      "If you did not create a FormPilot account, ignore this message.",
    ],
    requiresActionLink: true,
  },
  password_reset: {
    templateKey: "password_reset",
    subject: "Reset your FormPilot password",
    body: [
      "Hello {{recipient_name}},",
      "A password reset was requested. Use this single-use link before it expires:",
      "{{action_url}}",
      "If you did not request a reset, secure your account and contact support.",
    ],
    requiresActionLink: true,
  },
  security_alert: {
    templateKey: "security_alert",
    subject: "FormPilot security alert: {{event_title}}",
    body: [
      "Hello {{recipient_name}},",
      "Security event: {{event_title}}",
      "{{event_summary}}",
      "If you do not recognize this activity, change your password and contact support.",
    ],
    requiresActionLink: false,
  },
  consent_update: {
    templateKey: "consent_update",
    subject: "FormPilot consent update: {{consent_title}}",
    body: [
      "Hello {{recipient_name}},",
      "Your consent settings changed: {{consent_title}}",
      "{{consent_summary}}",
      "You can review or revoke consent in the customer portal Access & consent page.",
    ],
    requiresActionLink: false,
  },
  application_status: {
    templateKey: "application_status",
    subject: "Application update: {{application_title}}",
    body: [
      "Hello {{recipient_name}},",
      "Your application {{application_title}} is now: {{status}}.",
      "{{status_summary}}",
      "Sign in to the customer portal to review next steps.",
    ],
    requiresActionLink: false,
  },
  business_notification: {
    templateKey: "business_notification",
    subject: "{{business_name}} FormPilot notification: {{notification_title}}",
    body: [
      "Hello {{recipient_name}},",
      "{{notification_title}}",
      "{{notification_summary}}",
      "This message was sent to business staff based on notification settings.",
    ],
    requiresActionLink: false,
  },
  approval_otp: {
    templateKey: "approval_otp",
    subject: "Your FormPilot approval code",
    body: [
      "Hello {{recipient_name}},",
      "Use this one-time code to approve {{application_title}}:",
      "{{code}}",
      "This code expires in {{expires_minutes}} minutes. Do not share it with anyone.",
      "If you did not expect this request, contact the business that requested your approval.",
    ],
    requiresActionLink: false,
  },
  connect_otp: {
    templateKey: "connect_otp",
    subject: "Your FormPilot customer connection code",
    body: [
      "Hello {{recipient_name}},",
      "Use this one-time code to connect your customer account to {{organization_name}} for {{expires_minutes}} minutes:",
      "{{code}}",
      "Do not share this code. If you did not expect this request, contact the business.",
    ],
    requiresActionLink: false,
  },
};

export function parseEmailWorkflowConfig(
  env: Record<string, string | undefined>,
): EmailWorkflowConfig {
  const domainVerified = env.EMAIL_DOMAIN_VERIFIED?.trim().toLowerCase() === "true";
  const ttlRaw = env.EMAIL_MANUAL_TOKEN_TTL_SECONDS?.trim();
  let manualTokenTtlSeconds = 900;
  if (ttlRaw !== undefined && ttlRaw.length > 0) {
    const parsed = Number(ttlRaw);
    if (!Number.isInteger(parsed) || parsed < 300 || parsed > 604_800) {
      throw new Error("EMAIL_MANUAL_TOKEN_TTL_SECONDS must be between 300 and 604800.");
    }
    manualTokenTtlSeconds = parsed;
  }
  const appBaseUrl = validateBaseUrl(env.APP_PUBLIC_URL);
  return {
    ...(appBaseUrl === undefined ? {} : { appBaseUrl }),
    domainVerified,
    liveDeliveryEnabled: domainVerified && env.EMAIL_ENABLED?.trim().toLowerCase() === "true",
    manualTokenTtlSeconds,
  };
}

export class EmailWorkflowService {
  private readonly client: SupabaseRestClient;
  private readonly config: EmailWorkflowConfig;
  private readonly transport: EmailTransport | undefined;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly randomBytesImpl: (size: number) => Buffer;
  private readonly maxAttempts: number;
  private readonly retryBaseMs: number;

  constructor(options: EmailWorkflowServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.config = options.config;
    this.transport = options.transport;
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.randomBytesImpl = options.randomBytesImpl ?? ((size) => randomBytes(size));
    this.maxAttempts = options.maxAttempts ?? 3;
    this.retryBaseMs = options.retryBaseMs ?? 250;
    if (!Number.isInteger(this.maxAttempts) || this.maxAttempts < 1 || this.maxAttempts > 5) {
      throw new Error("Email workflow maxAttempts must be between 1 and 5.");
    }
  }

  get liveDeliveryEnabled(): boolean {
    return (
      this.config.domainVerified &&
      this.config.liveDeliveryEnabled &&
      this.transport !== undefined &&
      this.transport.config.enabled
    );
  }

  getDeliveryStatus(): {
    liveDeliveryEnabled: boolean;
    domainVerified: boolean;
    provider: string | null;
    providerConfigured: boolean;
    providerEnabled: boolean;
    fromDomain: string | null;
  } {
    const from = this.transport?.config.from ?? this.config.from ?? null;
    const address =
      from === null ? null : (/<([^<>@\s]+@[^<>@\s]+\.[^<>@\s]+)>$/.exec(from)?.[1] ?? from);
    return {
      liveDeliveryEnabled: this.liveDeliveryEnabled,
      domainVerified: this.config.domainVerified,
      provider: this.transport?.config.provider ?? null,
      providerConfigured: this.transport !== undefined,
      providerEnabled: this.transport?.config.enabled ?? false,
      fromDomain: address === null ? null : (address.split("@")[1]?.toLowerCase() ?? null),
    };
  }

  async deliver(input: DeliverEmailWorkflowInput): Promise<EmailWorkflowResult> {
    if (!EMAIL_WORKFLOW_PURPOSES.includes(input.purpose)) {
      throw new Error("Email workflow purpose is invalid.");
    }
    const template = TEMPLATES[input.purpose];
    const recipient = normalizeEmail(input.recipientEmail);
    const data = validateData(input.data);
    delete data.action_url;
    if (input.recipientName !== undefined) {
      if (
        typeof input.recipientName !== "string" ||
        input.recipientName.length > 200 ||
        hasControlCharacter(input.recipientName)
      ) {
        throw new Error("Email recipient name is invalid.");
      }
      data.recipient_name = data.recipient_name ?? input.recipientName.trim();
    }
    if (data.recipient_name === undefined) data.recipient_name = "there";
    const templateKey = input.templateKey ?? template.templateKey;
    if (!SAFE_TEMPLATE_KEY.test(templateKey)) {
      throw new Error("Email template key is invalid.");
    }
    const requiresManualToken = MANUAL_TOKEN_PURPOSES.has(input.purpose);
    const live = this.liveDeliveryEnabled;
    let issuedToken: IssuedManualToken | undefined;

    if (input.actionUrl !== undefined) {
      const normalizedActionUrl = validateActionUrl(input.actionUrl);
      data.action_url = normalizedActionUrl;
    }
    if (template.requiresActionLink && data.action_url === undefined) {
      if (input.actionPath === undefined || !input.actionPath.startsWith("/")) {
        throw new Error("Email workflow action path is required.");
      }
      if (this.config.appBaseUrl === undefined) {
        throw new Error("APP_PUBLIC_URL is required for action links.");
      }
      if (requiresManualToken && !live) {
        issuedToken = await this.issueManualActionToken({
          purpose: input.purpose,
          recipientEmail: input.recipientEmail,
          ...(input.organizationId === undefined ? {} : { organizationId: input.organizationId }),
          ...(input.organizationMemberId === undefined
            ? {}
            : { organizationMemberId: input.organizationMemberId }),
        });
        data.action_url = `${this.config.appBaseUrl}${input.actionPath}?token=${encodeURIComponent(
          issuedToken.token,
        )}`;
      } else {
        throw new Error("A valid action URL is required for live email delivery.");
      }
    } else if (input.actionPath !== undefined && data.action_url === undefined) {
      if (!input.actionPath.startsWith("/") || this.config.appBaseUrl === undefined) {
        throw new Error("APP_PUBLIC_URL and an absolute action path are required.");
      }
      data.action_url = `${this.config.appBaseUrl}${input.actionPath}`;
    }

    const subject = interpolate(template.subject, data).trim().slice(0, 200);
    const text = template.body
      .map((line) => interpolate(line, data))
      .join("\n")
      .slice(0, 20_000);
    const html = renderEmailHtml({
      purpose: input.purpose,
      subject,
      data,
      ...(data.action_url === undefined ? {} : { actionUrl: data.action_url }),
    });

    const manualDelivery: ManualDeliveryPayload = {
      subject,
      text,
      ...(data.action_url === undefined ? {} : { actionUrl: data.action_url }),
      ...(issuedToken === undefined
        ? {}
        : {
            token: issuedToken.token,
            expiresAt: issuedToken.expiresAt,
          }),
    };

    if (!live) {
      const status: EmailWorkflowDeliveryStatus =
        this.transport !== undefined && this.config.domainVerified === false
          ? "blocked_domain_unverified"
          : "manual_required";
      const deliveryId = await this.createOutboxRow({
        organizationId: input.organizationId ?? null,
        purpose: input.purpose,
        templateKey,
        recipientHash: recipient.hash,
        recipientDomain: recipient.domain,
        status,
        manualTokenRequired: requiresManualToken,
        attemptCount: 0,
      });
      await this.recordEvent(deliveryId, status, {
        provider: this.transport?.config.provider ?? null,
        live_delivery_enabled: false,
        domain_verified: this.config.domainVerified,
      });
      return {
        deliveryId,
        purpose: input.purpose,
        status,
        manualDelivery,
      };
    }

    const deliveryId = await this.createOutboxRow({
      organizationId: input.organizationId ?? null,
      purpose: input.purpose,
      templateKey,
      recipientHash: recipient.hash,
      recipientDomain: recipient.domain,
      status: "queued",
      manualTokenRequired: false,
      attemptCount: 0,
    });

    let lastErrorCode = "email_provider_failed";
    let attempts = 0;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      attempts = attempt;
      try {
        const sent = await this.transport!.send({
          to: recipient.email,
          subject,
          text,
          html,
        });
        await this.updateOutboxRow(deliveryId, {
          status: "sent",
          attempt_count: attempts,
          provider: sent.provider,
          provider_message_id: sent.providerMessageId,
          last_error_code: null,
          sent_at: this.now().toISOString(),
        });
        await this.recordEvent(deliveryId, "sent", {
          provider: sent.provider,
          attempt: attempts,
        });
        return {
          deliveryId,
          purpose: input.purpose,
          status: "sent",
          providerMessageId: sent.providerMessageId,
        };
      } catch (error) {
        if (error instanceof EmailTransportError) {
          lastErrorCode = error.code;
          if (error.retryable && attempt < this.maxAttempts) {
            await this.sleep(this.retryBaseMs * 2 ** (attempt - 1));
            continue;
          }
        } else {
          lastErrorCode = "email_provider_failed";
        }
        break;
      }
    }

    await this.updateOutboxRow(deliveryId, {
      status: "failed",
      attempt_count: attempts,
      last_error_code: lastErrorCode,
    });
    await this.recordEvent(deliveryId, "failed", {
      error_code: lastErrorCode,
      attempts,
    });
    return {
      deliveryId,
      purpose: input.purpose,
      status: "failed",
      errorCode: lastErrorCode,
    };
  }

  async issueManualActionToken(input: IssueManualTokenInput): Promise<IssuedManualToken> {
    if (!MANUAL_TOKEN_PURPOSES.has(input.purpose)) {
      throw new Error("Manual token purpose is invalid.");
    }
    const recipient = normalizeEmail(input.recipientEmail);
    const ttl = input.ttlSeconds ?? this.config.manualTokenTtlSeconds;
    if (!Number.isInteger(ttl) || ttl < 300 || ttl > 604_800) {
      throw new Error("Manual token TTL must be between 300 and 604800 seconds.");
    }
    const token = this.randomBytesImpl(32).toString("base64url");
    if (token.length !== 43 || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new Error("Manual token generator produced an invalid token.");
    }
    const expiresAt = new Date(this.now().getTime() + ttl * 1000).toISOString();
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/manual_action_token_register", {
        method: "POST",
        body: JSON.stringify({
          p_token_hash: sha256Hex(token),
          p_purpose: input.purpose,
          p_organization_id: input.organizationId ?? null,
          p_recipient_email_hash: recipient.hash,
          p_expires_at: expiresAt,
          p_max_uses: 1,
          p_created_by_member_id: input.organizationMemberId ?? null,
        }),
      });
    } catch {
      throw new Error("Manual action token registration failed.");
    }
    if (
      typeof raw !== "object" ||
      raw === null ||
      typeof (raw as { id?: unknown }).id !== "string"
    ) {
      throw new Error("Manual action token registration response was invalid.");
    }
    return {
      token,
      expiresAt,
      purpose: input.purpose,
      tokenId: (raw as { id: string }).id,
    };
  }

  async consumeManualActionToken(input: { token: string; purpose: EmailWorkflowPurpose }): Promise<{
    valid: true;
    id: string;
    purpose: string;
    organizationId: string | null;
    expiresAt: string;
    useCount: number;
    status: string;
  }> {
    if (typeof input.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(input.token)) {
      throw new Error("Manual action token is invalid.");
    }
    let raw: unknown;
    try {
      raw = await this.client.json<unknown>("/rest/v1/rpc/manual_action_token_consume", {
        method: "POST",
        body: JSON.stringify({
          p_token_hash: sha256Hex(input.token),
          p_purpose: input.purpose,
        }),
      });
    } catch {
      throw new Error("Manual action token is invalid or expired.");
    }
    if (
      typeof raw !== "object" ||
      raw === null ||
      (raw as { valid?: unknown }).valid !== true ||
      typeof (raw as { id?: unknown }).id !== "string"
    ) {
      throw new Error("Manual action token is invalid or expired.");
    }
    const record = raw as Record<string, unknown>;
    return {
      valid: true,
      id: record.id as string,
      purpose: String(record.purpose),
      organizationId: typeof record.organization_id === "string" ? record.organization_id : null,
      expiresAt: String(record.expires_at),
      useCount: Number(record.use_count ?? 1),
      status: String(record.status ?? "consumed"),
    };
  }

  async revokeManualActionToken(token: string): Promise<void> {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new Error("Manual action token is invalid.");
    }
    try {
      await this.client.json("/rest/v1/rpc/manual_action_token_revoke", {
        method: "POST",
        body: JSON.stringify({ p_token_hash: sha256Hex(token) }),
      });
    } catch {
      throw new Error("Manual action token could not be revoked.");
    }
  }

  private async createOutboxRow(input: {
    organizationId: string | null;
    purpose: EmailWorkflowPurpose;
    templateKey: string;
    recipientHash: string;
    recipientDomain: string;
    status: EmailWorkflowDeliveryStatus | "queued";
    manualTokenRequired: boolean;
    attemptCount: number;
  }): Promise<string> {
    let rows: unknown[];
    try {
      rows = await this.client.json<unknown[]>("/rest/v1/email_delivery_outbox?select=id", {
        method: "POST",
        headers: {
          Prefer: "return=representation",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          organization_id: input.organizationId,
          purpose: input.purpose,
          template_key: input.templateKey,
          recipient_email_hash: input.recipientHash,
          recipient_domain: input.recipientDomain,
          status: input.status,
          manual_token_required: input.manualTokenRequired,
          attempt_count: input.attemptCount,
        }),
      });
    } catch {
      throw new Error("Email delivery record could not be created.");
    }
    const first = Array.isArray(rows) ? rows[0] : undefined;
    if (
      typeof first !== "object" ||
      first === null ||
      typeof (first as { id?: unknown }).id !== "string"
    ) {
      throw new Error("Email delivery record response was invalid.");
    }
    return (first as { id: string }).id;
  }

  private async updateOutboxRow(id: string, patch: Record<string, unknown>): Promise<void> {
    try {
      await this.client.request(`/rest/v1/email_delivery_outbox?id=eq.${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
    } catch {
      throw new Error("Email delivery status could not be recorded.");
    }
  }

  private async recordEvent(
    outboxId: string,
    event: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.client.request("/rest/v1/email_delivery_events", {
        method: "POST",
        headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
        body: JSON.stringify({
          outbox_id: outboxId,
          event,
          metadata,
        }),
      });
    } catch {
      throw new Error("Email delivery event could not be recorded.");
    }
  }
}

export type EmailWorkflowRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
};

export function loadEmailWorkflowService(
  env: Record<string, string | undefined>,
  options: EmailWorkflowRuntimeOptions = {},
): EmailWorkflowService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (url.length === 0 && serviceRoleKey.length === 0) return undefined;
  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }
  const transportConfig = parseEmailTransportEnv(env);
  const transport =
    transportConfig === undefined
      ? undefined
      : createEmailTransport(transportConfig, {
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        });
  const config = parseEmailWorkflowConfig(env);
  return new EmailWorkflowService({
    supabase: {
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    },
    config: {
      ...config,
      liveDeliveryEnabled: config.liveDeliveryEnabled && transport !== undefined,
      ...(transport === undefined ? {} : { from: transport.config.from }),
    },
    ...(transport === undefined ? {} : { transport }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  });
}
