import { createHash } from "node:crypto";
import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import {
  loadSmsTransport,
  normalizePhoneNumber,
  SmsTransportError,
  type SmsTransport,
} from "./sms-transport.js";

export const SMS_WORKFLOW_PURPOSES = [
  "approval_otp",
  "security_alert",
  "consent_update",
  "application_status",
  "business_notification",
  "connect_otp",
] as const;
export type SmsWorkflowPurpose = (typeof SMS_WORKFLOW_PURPOSES)[number];

export type SmsWorkflowConfig = {
  liveDeliveryEnabled: boolean;
  from?: string;
};

export type SmsWorkflowDeliveryStatus = "sent" | "failed";

export type SmsWorkflowResult = {
  deliveryId: string;
  purpose: SmsWorkflowPurpose;
  status: SmsWorkflowDeliveryStatus;
  providerMessageId?: string;
  errorCode?: string;
};

export type DeliverSmsWorkflowInput = {
  purpose: SmsWorkflowPurpose;
  recipientPhone: string;
  organizationId?: string;
  templateKey?: string;
  data?: Record<string, string>;
};

export type SmsWorkflowLogger = {
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

/**
 * Default structured stderr logger for SMS provider failures (Render captures
 * stderr). Only safe fields are passed here: provider, purpose, attempt, error
 * code, HTTP status and a sanitized/truncated provider body snippet (no
 * credentials, phone numbers, OTPs or message text).
 */
export function createSmsConsoleLogger(): SmsWorkflowLogger {
  const write = (level: "warn" | "error", event: string, fields?: Record<string, unknown>) => {
    const line = JSON.stringify({
      level,
      time: new Date().toISOString(),
      service: "formpilot-api",
      event,
      ...(fields ?? {}),
    });
    process.stderr.write(`${line}\n`);
  };
  return {
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
  };
}

export type SmsWorkflowServiceOptions = {
  supabase: SupabaseServerConfig;
  config: SmsWorkflowConfig;
  transport?: SmsTransport;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  retryBaseMs?: number;
  logger?: SmsWorkflowLogger;
};

export class SmsWorkflowError extends Error {
  readonly code: "sms_delivery_disabled" | "invalid_sms_workflow_input";

  constructor(code: SmsWorkflowError["code"], message: string) {
    super(message);
    this.name = "SmsWorkflowError";
    this.code = code;
  }
}

const SAFE_TEMPLATE_KEY = /^[a-z][a-z0-9_]{1,63}$/;

const TEMPLATES: Record<SmsWorkflowPurpose, { templateKey: string; body: string }> = {
  approval_otp: {
    templateKey: "approval_otp",
    body: "FormPilot: {{code}} is your approval code for {{application_title}}. It expires in {{expires_minutes}} minutes. Do not share this code.",
  },
  security_alert: {
    templateKey: "security_alert",
    body: "FormPilot security alert: {{event_title}}. {{event_summary}}",
  },
  consent_update: {
    templateKey: "consent_update",
    body: "FormPilot consent update: {{consent_title}}. {{consent_summary}}",
  },
  application_status: {
    templateKey: "application_status",
    body: "FormPilot: {{application_title}} is now {{status}}. {{status_summary}}",
  },
  business_notification: {
    templateKey: "business_notification",
    body: "FormPilot business notice: {{notification_title}}. {{notification_summary}}",
  },
  connect_otp: {
    templateKey: "connect_otp",
    body: "FormPilot: {{code}} is your customer connection code. It expires in {{expires_minutes}} minutes. Do not share this code.",
  },
};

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

function validateData(data: Record<string, string> | undefined): Record<string, string> {
  if (data === undefined) return {};
  const keys = Object.keys(data);
  if (keys.length > 20) {
    throw new SmsWorkflowError("invalid_sms_workflow_input", "SMS template data is too large.");
  }
  const result: Record<string, string> = {};
  for (const key of keys) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)) {
      throw new SmsWorkflowError("invalid_sms_workflow_input", "SMS template data key is invalid.");
    }
    const value = data[key];
    if (
      typeof value !== "string" ||
      value.length > 500 ||
      value.includes("\u0000") ||
      hasControlCharacter(value)
    ) {
      throw new SmsWorkflowError(
        "invalid_sms_workflow_input",
        "SMS template data value is invalid.",
      );
    }
    result[key] = value;
  }
  return result;
}

function interpolate(template: string, data: Record<string, string>): string {
  return template.replace(/\{\{([A-Za-z][A-Za-z0-9_]{0,39})\}\}/g, (_match, key: string) => {
    const value = data[key];
    return value === undefined ? "" : value;
  });
}

export class SmsWorkflowService {
  private readonly client: SupabaseRestClient;
  private readonly transport: SmsTransport | undefined;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  private readonly retryBaseMs: number;
  private readonly logger: SmsWorkflowLogger;

  constructor(options: SmsWorkflowServiceOptions) {
    this.client = new SupabaseRestClient(options.supabase);
    this.transport = options.transport;
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxAttempts = options.maxAttempts ?? 3;
    this.retryBaseMs = options.retryBaseMs ?? 250;
    this.logger = options.logger ?? {
      warn: () => undefined,
      error: () => undefined,
    };
    if (!Number.isInteger(this.maxAttempts) || this.maxAttempts < 1 || this.maxAttempts > 5) {
      throw new Error("SMS workflow maxAttempts must be between 1 and 5.");
    }
  }

  get liveDeliveryEnabled(): boolean {
    return this.transport !== undefined && this.transport.config.enabled;
  }

  getDeliveryStatus(): {
    liveDeliveryEnabled: boolean;
    provider: string | null;
    providerConfigured: boolean;
    providerEnabled: boolean;
  } {
    return {
      liveDeliveryEnabled: this.liveDeliveryEnabled,
      provider: this.transport?.config.provider ?? null,
      providerConfigured: this.transport !== undefined,
      providerEnabled: this.transport?.config.enabled ?? false,
    };
  }

  async deliver(input: DeliverSmsWorkflowInput): Promise<SmsWorkflowResult> {
    if (!SMS_WORKFLOW_PURPOSES.includes(input.purpose)) {
      throw new SmsWorkflowError("invalid_sms_workflow_input", "SMS workflow purpose is invalid.");
    }
    if (!this.liveDeliveryEnabled) {
      throw new SmsWorkflowError("sms_delivery_disabled", "SMS delivery is not enabled.");
    }
    const template = TEMPLATES[input.purpose];
    const templateKey = input.templateKey ?? template.templateKey;
    if (!SAFE_TEMPLATE_KEY.test(templateKey)) {
      throw new SmsWorkflowError("invalid_sms_workflow_input", "SMS template key is invalid.");
    }
    let phone: string;
    try {
      phone = normalizePhoneNumber(input.recipientPhone);
    } catch {
      throw new SmsWorkflowError("invalid_sms_workflow_input", "SMS recipient phone is invalid.");
    }
    const data = validateData(input.data);
    const text = interpolate(template.body, data).trim().slice(0, 600);
    if (text.length === 0) {
      throw new SmsWorkflowError("invalid_sms_workflow_input", "SMS message body is empty.");
    }

    const phoneHash = sha256Hex(phone);
    const last4 = phone.slice(-4);
    const deliveryId = await this.createOutboxRow({
      organizationId: input.organizationId ?? null,
      purpose: input.purpose,
      templateKey,
      phoneHash,
      last4,
    });

    let lastErrorCode = "sms_provider_failed";
    let lastHttpStatus: number | undefined;
    let lastProviderSnippet: string | undefined;
    let attempts = 0;
    const provider = this.transport?.config.provider ?? "unknown";
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      attempts = attempt;
      try {
        const sent = await this.transport!.send({ to: phone, text });
        await this.updateOutboxRow(deliveryId, {
          status: "sent",
          attempt_count: attempts,
          provider: sent.provider,
          provider_message_id: sent.providerMessageId ?? null,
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
          ...(sent.providerMessageId === undefined
            ? {}
            : { providerMessageId: sent.providerMessageId }),
        };
      } catch (error) {
        if (error instanceof SmsTransportError) {
          lastErrorCode = error.code;
          lastHttpStatus = error.httpStatus;
          lastProviderSnippet = error.providerSnippet;
        } else {
          lastErrorCode = "sms_provider_failed";
        }
        this.logger.warn("sms.provider_error", {
          provider,
          purpose: input.purpose,
          attempt,
          errorCode: lastErrorCode,
          ...(lastHttpStatus === undefined ? {} : { httpStatus: lastHttpStatus }),
          ...(lastProviderSnippet === undefined ? {} : { providerSnippet: lastProviderSnippet }),
          ...(error instanceof SmsTransportError ? { retryable: error.retryable } : {}),
        });
        if (error instanceof SmsTransportError && error.retryable && attempt < this.maxAttempts) {
          await this.sleep(this.retryBaseMs * 2 ** (attempt - 1));
          continue;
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
      ...(lastHttpStatus === undefined ? {} : { provider_status: lastHttpStatus }),
      ...(lastProviderSnippet === undefined ? {} : { provider_body: lastProviderSnippet }),
    });
    this.logger.error("sms.delivery_failed", {
      deliveryId,
      provider,
      purpose: input.purpose,
      attempts,
      errorCode: lastErrorCode,
      ...(lastHttpStatus === undefined ? {} : { httpStatus: lastHttpStatus }),
      ...(lastProviderSnippet === undefined ? {} : { providerSnippet: lastProviderSnippet }),
    });
    return {
      deliveryId,
      purpose: input.purpose,
      status: "failed",
      errorCode: lastErrorCode,
    };
  }

  private async createOutboxRow(input: {
    organizationId: string | null;
    purpose: SmsWorkflowPurpose;
    templateKey: string;
    phoneHash: string;
    last4: string;
  }): Promise<string> {
    let rows: unknown;
    try {
      rows = await this.client.json<unknown>("/rest/v1/sms_delivery_outbox?select=id", {
        method: "POST",
        headers: {
          Prefer: "return=representation",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          organization_id: input.organizationId,
          purpose: input.purpose,
          template_key: input.templateKey,
          recipient_phone_hash: input.phoneHash,
          recipient_last4: input.last4,
          status: "queued",
          attempt_count: 0,
        }),
      });
    } catch {
      throw new Error("SMS delivery record could not be created.");
    }
    const first = Array.isArray(rows) ? rows[0] : undefined;
    if (
      typeof first !== "object" ||
      first === null ||
      typeof (first as { id?: unknown }).id !== "string"
    ) {
      throw new Error("SMS delivery record response was invalid.");
    }
    return (first as { id: string }).id;
  }

  private async updateOutboxRow(id: string, patch: Record<string, unknown>): Promise<void> {
    try {
      await this.client.request(`/rest/v1/sms_delivery_outbox?id=eq.${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
    } catch {
      throw new Error("SMS delivery status could not be recorded.");
    }
  }

  private async recordEvent(
    outboxId: string,
    event: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.client.request("/rest/v1/sms_delivery_events", {
        method: "POST",
        headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
        body: JSON.stringify({
          outbox_id: outboxId,
          event,
          metadata,
        }),
      });
    } catch {
      throw new Error("SMS delivery event could not be recorded.");
    }
  }
}

export type SmsWorkflowRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  logger?: SmsWorkflowLogger;
};

export function loadSmsWorkflowService(
  env: Record<string, string | undefined>,
  options: SmsWorkflowRuntimeOptions = {},
): SmsWorkflowService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (url.length === 0 && serviceRoleKey.length === 0) return undefined;
  if (url.length === 0 || serviceRoleKey.length === 0) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.");
  }
  const transport = loadSmsTransport(env, {
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  });
  if (transport === undefined) return undefined;
  return new SmsWorkflowService({
    supabase: {
      url,
      serviceRoleKey,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    },
    config: {
      liveDeliveryEnabled: transport.config.enabled,
      ...(transport.config.from === undefined ? {} : { from: transport.config.from }),
    },
    transport,
    logger: options.logger ?? createSmsConsoleLogger(),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  });
}
