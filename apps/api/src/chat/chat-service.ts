import { createHmac, randomInt, randomUUID } from "node:crypto";
import { isUuid } from "@formpilot/shared/ids";
import { AUTOMATION_ACTIVE_STATUSES } from "@formpilot/shared/orchestrator";
import type { OpenRouterProvider } from "../ai/openrouter-provider.js";
import { requireStaff } from "../auth/guards.js";
import type { Principal, StaffPrincipal } from "../auth/principal.js";
import {
  normalizeSupabaseUrl,
  requireServiceRoleKey,
  SupabaseRestClient,
  type SupabaseServerConfig,
} from "../documents/supabase-rest.js";
import type { DocumentRequestService } from "../document-requests/service.js";
import { ApiError } from "../http/errors.js";
import type { AuthEmailWorkflowService } from "../notifications/auth-email-workflows.js";
import type { EmailWorkflowService } from "../notifications/email-workflows.js";
import { maskPhoneNumber, normalizePhoneNumber } from "../notifications/sms-transport.js";
import type { SmsWorkflowService } from "../notifications/sms-workflows.js";
import type { AutomationOrchestratorService } from "../orchestrator/engine.js";
import type { AutomationJob } from "../orchestrator/types.js";

export type StaffChatServiceOptions = {
  supabase: SupabaseServerConfig;
  emailWorkflows?: EmailWorkflowService;
  smsWorkflows?: SmsWorkflowService;
  orchestrator?: AutomationOrchestratorService;
  documentRequests?: DocumentRequestService;
  authEmails?: AuthEmailWorkflowService;
  aiProvider?: OpenRouterProvider;
  appBaseUrl?: string;
  codeSecret: string;
  now?: () => Date;
  randomIntImpl?: (min: number, max: number) => number;
  randomUuid?: () => string;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
};

export type ChatConversationContext = {
  challengeId?: string;
  sessionId?: string;
  jobId?: string;
};

export type ChatConversationSummary = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type ChatStoredMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  kind: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type ChatConversationDetail = {
  conversation: ChatConversationSummary;
  messages: ChatStoredMessage[];
  context: ChatConversationContext;
};

export type ChatReply = {
  reply: string;
  conversationId?: string;
  challengeCancelled?: boolean;
  sessionEnded?: boolean;
  kind: "info" | "otp_required" | "connected" | "job_created";
  challenge?: {
    id: string;
    channel: "email" | "sms";
    maskedDestination: string;
    expiresAt: string;
    expiresInSeconds: number;
  };
  session?: {
    id: string;
    customerId: string;
    displayName: string;
    email: string | null;
    phone: string | null;
    expiresAt: string;
    expiresInSeconds: number;
  };
  job?: {
    id: string;
    applicationId: string;
    title: string;
    status: string;
    instruction: string;
    canAdvance: boolean;
    canApprove: boolean;
    documentRequest?: {
      requestId: string;
      url: string;
      expiresAt: string;
    };
  };
};

type CustomerCandidate = {
  customer_id: string;
  display_name: string;
  email: string | null;
  phone: string | null;
};

type ChatSessionRow = {
  id: string;
  customer_id: string;
  status: string;
  expires_at: string;
};

const CHAT_LOGOUT_PURPOSES = [
  "profile.read",
  "profile.write",
  "documents.read",
  "documents.write",
  "applications.manage",
] as const;
const OTP_TTL_SECONDS = 600;
const OTP_MAX_ATTEMPTS = 5;
const SESSION_TTL_SECONDS = 1800;
const HELP_MESSAGE =
  "Here is what I can do:\n" +
  "? connect customer <email or phone> ? send OTP and connect for 30 minutes\n" +
  "? apply for <role> at https://... ? start an AI application (optional: by YYYY-MM-DD)\n" +
  "? status ? check the current job and get a QR/link for missing documents\n" +
  "? advance / approve ? advance the job or record approval and submit\n" +
  "? settings ? show organization, shops, staff, invitation and retention settings\n" +
  "? update settings in plain language: rename organization, change slug, enable/disable invitations, max expiry days, audit retention days\n" +
  "? staff ? list staff; invite <email> as <role>; change <name> to <role>; remove <name>\n" +
  "? create shop <name>; list shops; create workspace <name> ... (Platform Super Admin)\n" +
  "? site check / site request / site approve <url or domain>\n" +
  "You can write in English, Banglish or Bengali ? I will understand.\n\n" +
  "Type help anytime to see this list.";
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const URL_PATTERN = /https:\/\/[^\s<>"')]+/i;

function normalizeConversationTitle(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/\s+/g, " ").trim().slice(0, 200);
  return cleaned.length > 0 ? cleaned : fallback;
}

function parseConversationContext(value: unknown): ChatConversationContext {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const context: ChatConversationContext = {};
  if (typeof record.challengeId === "string" && isUuid(record.challengeId)) {
    context.challengeId = record.challengeId;
  }
  if (typeof record.sessionId === "string" && isUuid(record.sessionId)) {
    context.sessionId = record.sessionId;
  }
  if (typeof record.jobId === "string" && isUuid(record.jobId)) {
    context.jobId = record.jobId;
  }
  return context;
}

function nextConversationContext(
  previous: ChatConversationContext,
  reply: ChatReply,
): ChatConversationContext {
  if (reply.sessionEnded === true) {
    return {};
  }
  if (reply.challengeCancelled === true) {
    const next = { ...previous };
    delete next.challengeId;
    return next;
  }
  if (reply.session !== undefined) {
    return { sessionId: reply.session.id };
  }
  if (reply.challenge !== undefined) {
    return { ...previous, challengeId: reply.challenge.id };
  }
  if (reply.job !== undefined) {
    return { ...previous, jobId: reply.job.id };
  }
  return previous;
}

function parseLooseJson(output: unknown): Record<string, unknown> | null {
  if (typeof output === "object" && output !== null && !Array.isArray(output)) {
    return output as Record<string, unknown>;
  }
  if (typeof output !== "string") return null;
  let text = output.trim();
  if (text.startsWith("```")) {
    text = text
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```\s*$/i, "")
      .trim();
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractSiteTarget(message: string): { host: string; url?: string; raw: string } | null {
  const urlMatch = URL_PATTERN.exec(message);
  if (urlMatch !== null) {
    const raw = urlMatch[0].replace(/[.,;:!?)]+$/, "");
    try {
      const parsed = new URL(raw);
      return { host: parsed.hostname.toLowerCase(), url: raw, raw };
    } catch {
      return null;
    }
  }
  const domainMatch =
    /(?:^|\s)((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,})(?=\s|$|[,;:])/i.exec(message);
  if (domainMatch?.[1] === undefined) return null;
  const raw = domainMatch[1];
  return { host: raw.toLowerCase(), raw };
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 && codePoint !== 10 && codePoint !== 9) return true;
    if (codePoint === 127) return true;
  }
  return false;
}

function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

function parseErrorMessage(text: string): string {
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
    // ignore
  }
  return text.trim();
}

function localDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export class StaffChatService {
  private readonly client: SupabaseRestClient;
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly emailWorkflows: EmailWorkflowService | undefined;
  private readonly smsWorkflows: SmsWorkflowService | undefined;
  private readonly orchestrator: AutomationOrchestratorService | undefined;
  private readonly documentRequests: DocumentRequestService | undefined;
  private readonly authEmails: AuthEmailWorkflowService | undefined;
  private readonly aiProvider: OpenRouterProvider | undefined;
  private readonly appBaseUrl: string | undefined;
  private readonly codeSecret: string;
  private readonly now: () => Date;
  private readonly randomIntImpl: (min: number, max: number) => number;
  private readonly randomUuid: () => string;
  private readonly rateLimitMax: number;
  private readonly rateLimitWindowMs: number;
  private readonly rateEvents = new Map<string, number[]>();

  constructor(options: StaffChatServiceOptions) {
    if (options.codeSecret.trim().length < 16) {
      throw new Error("Chat OTP secret must be at least 16 characters.");
    }
    this.client = new SupabaseRestClient(options.supabase);
    this.baseUrl = normalizeSupabaseUrl(options.supabase.url);
    this.serviceRoleKey = requireServiceRoleKey(options.supabase.serviceRoleKey);
    this.fetchImpl = options.supabase.fetchImpl ?? fetch;
    this.emailWorkflows = options.emailWorkflows;
    this.smsWorkflows = options.smsWorkflows;
    this.orchestrator = options.orchestrator;
    this.documentRequests = options.documentRequests;
    this.authEmails = options.authEmails;
    this.aiProvider = options.aiProvider;
    this.appBaseUrl = options.appBaseUrl?.replace(/\/+$/, "");
    this.codeSecret = options.codeSecret;
    this.now = options.now ?? (() => new Date());
    this.randomIntImpl = options.randomIntImpl ?? ((min, max) => randomInt(min, max));
    this.randomUuid = options.randomUuid ?? (() => randomUUID());
    this.rateLimitMax = options.rateLimitMax ?? 30;
    this.rateLimitWindowMs = options.rateLimitWindowMs ?? 60_000;
    if (!Number.isInteger(this.rateLimitMax) || this.rateLimitMax < 1) {
      throw new Error("Chat rate limit must be positive.");
    }
  }

  private checkMessageRateLimit(key: string): void {
    const nowMs = this.now().getTime();
    const recent = (this.rateEvents.get(key) ?? []).filter(
      (timestamp) => nowMs - timestamp < this.rateLimitWindowMs,
    );
    if (recent.length >= this.rateLimitMax) {
      this.rateEvents.set(key, recent);
      throw new ApiError(
        "rate_limited",
        "Too many chat messages. Please wait a moment and try again.",
      );
    }
    recent.push(nowMs);
    this.rateEvents.set(key, recent);
    if (this.rateEvents.size > 2000) {
      const oldest = this.rateEvents.keys().next().value;
      if (oldest !== undefined) this.rateEvents.delete(oldest);
    }
  }

  async handleMessage(
    principal: Principal | null,
    accessToken: string,
    input: {
      message: unknown;
      challengeId?: unknown;
      sessionId?: unknown;
      jobId?: unknown;
      conversationId?: unknown;
    },
  ): Promise<ChatReply> {
    const staff = requireChatStaff(principal);
    const memberId = requireMemberId(staff);
    if (typeof input.message !== "string") {
      throw new ApiError("validation_error", "Message is required.");
    }
    const message = input.message.trim();
    if (message.length === 0 || message.length > 2000 || hasControlCharacter(message)) {
      throw new ApiError("validation_error", "Message must be between 1 and 2000 characters.");
    }
    this.checkMessageRateLimit(`${staff.tenantId}:${memberId}`);

    let conversationId: string | undefined;
    let storedContext: ChatConversationContext = {};
    if (typeof input.conversationId === "string" && isUuid(input.conversationId)) {
      const loaded = await this.tryLoadConversation(staff, memberId, input.conversationId);
      if (loaded === null) {
        throw new ApiError("not_found", "Conversation was not found.");
      }
      conversationId = loaded.id;
      storedContext = loaded.context;
    }
    const context: ChatConversationContext = {
      ...(typeof input.challengeId === "string"
        ? { challengeId: input.challengeId }
        : storedContext.challengeId === undefined
          ? {}
          : { challengeId: storedContext.challengeId }),
      ...(typeof input.sessionId === "string"
        ? { sessionId: input.sessionId }
        : storedContext.sessionId === undefined
          ? {}
          : { sessionId: storedContext.sessionId }),
      ...(typeof input.jobId === "string"
        ? { jobId: input.jobId }
        : storedContext.jobId === undefined
          ? {}
          : { jobId: storedContext.jobId }),
    };
    if (conversationId === undefined) {
      const created = await this.tryCreateConversation(
        staff,
        memberId,
        message.replace(/\s+/g, " ").slice(0, 60) || "New chat",
      );
      if (created !== null) conversationId = created.id;
    }
    if (conversationId !== undefined) {
      await this.tryAppendMessage(staff, memberId, conversationId, {
        role: "user",
        content: message,
      });
    }

    const history =
      conversationId === undefined
        ? []
        : await this.tryLoadRecentMessages(staff, memberId, conversationId);
    let reply: ChatReply;
    try {
      reply = await this.processMessage(staff, memberId, accessToken, message, context, history);
    } catch (error) {
      const errorMessage =
        error instanceof ApiError ? error.message : "Something went wrong. Please try again.";
      if (conversationId !== undefined) {
        await this.tryAppendMessage(staff, memberId, conversationId, {
          role: "assistant",
          content: errorMessage,
          kind: "error",
        });
      }
      throw error;
    }

    if (conversationId === undefined) return reply;
    const nextContext = nextConversationContext(context, reply);
    await this.tryAppendMessage(staff, memberId, conversationId, {
      role: "assistant",
      content: reply.reply,
      kind: reply.kind,
      metadata: {
        ...(reply.challenge === undefined ? {} : { challenge: reply.challenge }),
        ...(reply.session === undefined ? {} : { session: reply.session }),
        ...(reply.job === undefined ? {} : { job: reply.job }),
        ...(reply.challengeCancelled === true ? { challengeCancelled: true } : {}),
        ...(reply.sessionEnded === true ? { sessionEnded: true } : {}),
      },
    });
    await this.tryUpdateConversationContext(staff, memberId, conversationId, nextContext);
    return { ...reply, conversationId };
  }

  private async processMessage(
    staff: StaffPrincipal,
    memberId: string,
    accessToken: string,
    message: string,
    context: ChatConversationContext,
    history: Array<{ role: string; content: string }>,
  ): Promise<ChatReply> {
    const { challengeId, sessionId, jobId } = context;
    if (challengeId !== undefined && /^\d{6}$/.test(message)) {
      return await this.handleOtpVerification(staff, memberId, accessToken, challengeId, message);
    }

    if (/^help$/i.test(message)) {
      return { kind: "info", reply: HELP_MESSAGE };
    }
    if (/^(status|job status|check status)$/i.test(message)) {
      return await this.handleJobStatus(staff, memberId, sessionId, jobId);
    }
    if (/^(settings|show settings|setting)$/i.test(message)) {
      return await this.handleShowSettings(staff);
    }
    if (/^(cancel otp|cancel code)$/i.test(message)) {
      return await this.handleCancelOtp(staff, memberId, challengeId);
    }
    if (/^(disconnect|cancel connection|end session)$/i.test(message)) {
      return await this.handleDisconnect(staff, memberId, sessionId);
    }
    if (/^(site check|check site|verify site)\b/i.test(message)) {
      return await this.handleSiteCheck(message);
    }
    if (/^(site request|request site)\b/i.test(message)) {
      return await this.handleSiteRequest(accessToken, message);
    }
    if (/^(site approve|approve site)\b/i.test(message)) {
      return await this.handleSiteApprove(accessToken, message);
    }
    if (/^(advance|approve|approve & submit|approve and submit)$/i.test(message)) {
      return await this.handleJobAction(
        staff,
        accessToken,
        memberId,
        sessionId,
        jobId,
        message.toLowerCase(),
      );
    }
    const inviteMatch = /^invite\s+(\S+@\S+)\s+as\s+(owner|admin|operator|reviewer)$/i.exec(
      message,
    );
    if (inviteMatch !== null) {
      return await this.handleInviteStaff(
        staff,
        accessToken,
        inviteMatch[1]!,
        inviteMatch[2]!.toLowerCase(),
      );
    }
    const createShopMatch = /^(?:create|new)\s+shop\s+(.+)$/i.exec(message);
    if (createShopMatch !== null) {
      return await this.handleCreateShop(staff, accessToken, createShopMatch[1]!);
    }

    const emailMatch = EMAIL_PATTERN.exec(message);
    const phoneDigits = message.replace(/\D/g, "");
    const looksLikeConnectPhone =
      /\b(connect|link|customer)\b/i.test(message) && /^\+?[0-9]{10,15}$/.test(phoneDigits);
    if (emailMatch !== null || looksLikeConnectPhone) {
      const identifier = emailMatch !== null ? emailMatch[0].toLowerCase() : phoneDigits;
      return await this.handleConnectRequest(staff, memberId, accessToken, identifier);
    }

    if (/\bapply\b/i.test(message)) {
      return await this.handleApplyCommand(staff, memberId, sessionId, message);
    }

    if (this.aiProvider !== undefined && this.aiProvider.config.enabled) {
      const natural = await this.handleNaturalLanguage(
        staff,
        accessToken,
        memberId,
        message,
        sessionId,
        jobId,
        history,
        challengeId,
      );
      if (natural !== undefined) return natural;
    }

    return {
      kind: "info",
      reply: HELP_MESSAGE,
    };
  }

  private async handleJobStatus(
    staff: StaffPrincipal,
    memberId: string,
    sessionIdInput: unknown,
    jobIdInput: unknown,
  ): Promise<ChatReply> {
    if (typeof sessionIdInput !== "string" || !isUuid(sessionIdInput)) {
      return { kind: "info", reply: "Connect a customer first, then start an application." };
    }
    const session = await this.requireActiveSession(staff, memberId, sessionIdInput);
    if (typeof jobIdInput !== "string" || !isUuid(jobIdInput)) {
      return {
        kind: "info",
        reply: "No application job yet. Type `apply for <role> at https://...` to start one.",
      };
    }
    if (this.orchestrator === undefined) {
      throw new ApiError("dependency_unavailable", "Autopilot service is not configured.");
    }
    let timeline;
    try {
      timeline = await this.orchestrator.getJob(staff, jobIdInput);
    } catch {
      return { kind: "info", reply: "That application job was not found." };
    }
    if (timeline.job.customerId !== session.customer_id) {
      return { kind: "info", reply: "That application job belongs to a different customer." };
    }
    const contact = await this.resolveCustomerContact(session.customer_id);
    const programMatch = /to\s+(.+?)\s+at\s+/i.exec(timeline.job.instructionText);
    const title = programMatch?.[1] ? `Apply for ${programMatch[1].trim()}` : "Application job";
    return await this.buildJobReply(staff, timeline.job, title, contact.name, false);
  }

  private async handleJobAction(
    staff: StaffPrincipal,
    accessToken: string,
    memberId: string,
    sessionIdInput: unknown,
    jobIdInput: unknown,
    action: string,
  ): Promise<ChatReply> {
    if (typeof sessionIdInput !== "string" || !isUuid(sessionIdInput)) {
      return { kind: "info", reply: "Connect a customer first, then start an application." };
    }
    const session = await this.requireActiveSession(staff, memberId, sessionIdInput);
    if (typeof jobIdInput !== "string" || !isUuid(jobIdInput)) {
      return {
        kind: "info",
        reply: "No application job yet. Type `apply for <role> at https://...` to start one.",
      };
    }
    if (this.orchestrator === undefined) {
      throw new ApiError("dependency_unavailable", "Autopilot service is not configured.");
    }
    let timeline;
    try {
      timeline = await this.orchestrator.getJob(staff, jobIdInput);
    } catch {
      return { kind: "info", reply: "That application job was not found." };
    }
    if (timeline.job.customerId !== session.customer_id) {
      return { kind: "info", reply: "That application job belongs to a different customer." };
    }
    const isApprove = action.startsWith("approve");
    if (isApprove && timeline.job.status !== "awaiting_approval") {
      return {
        kind: "info",
        reply: `Job is currently "${timeline.job.status.replace(/_/g, " ")}". ${timeline.job.status === "ready_for_submission" ? "Type `advance` first, then approve when it asks for approval." : "Approval is available only when the job status is awaiting approval."}`,
      };
    }
    if (isApprove) {
      try {
        await this.postRpcWithUserToken(
          "staff_record_assisted_customer_approval",
          {
            p_application_id: timeline.job.applicationId,
            p_note: "Customer approved (operator-attested via chat)",
          },
          accessToken,
        );
      } catch {
        // The application may already have an approval; approveJob remains authoritative.
      }
    }
    let updated;
    try {
      updated = isApprove
        ? await this.orchestrator.approveJob(staff, jobIdInput)
        : await this.orchestrator.advanceJob(staff, jobIdInput);
    } catch {
      throw new ApiError(
        "conflict",
        isApprove ? "Job cannot be approved right now." : "Job cannot be advanced right now.",
      );
    }
    const contact = await this.resolveCustomerContact(session.customer_id);
    const programMatch = /to\s+(.+?)\s+at\s+/i.exec(updated.instructionText);
    const title = programMatch?.[1] ? `Apply for ${programMatch[1].trim()}` : "Application job";
    const base = await this.buildJobReply(staff, updated, title, contact.name, false);
    if (isApprove) {
      base.reply = `Customer approval recorded (operator-attested via chat). ${base.reply}`;
    }
    return base;
  }

  async listConversations(principal: Principal | null): Promise<ChatConversationSummary[]> {
    const staff = requireChatStaff(principal);
    const memberId = requireMemberId(staff);
    try {
      const rows = await this.client.json<
        Array<{ id?: unknown; title?: unknown; created_at?: unknown; updated_at?: unknown }>
      >(
        `/rest/v1/chat_conversations?${new URLSearchParams({
          organization_id: `eq.${staff.tenantId}`,
          member_id: `eq.${memberId}`,
          select: "id,title,created_at,updated_at",
          order: "updated_at.desc",
          limit: "40",
        }).toString()}`,
      );
      return rows.flatMap((row) =>
        typeof row.id === "string"
          ? [
              {
                id: row.id,
                title: typeof row.title === "string" ? row.title : "New chat",
                createdAt: typeof row.created_at === "string" ? row.created_at : "",
                updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
              },
            ]
          : [],
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Chat history is unavailable.");
    }
  }

  async createConversation(
    principal: Principal | null,
    titleInput?: unknown,
  ): Promise<ChatConversationSummary> {
    const staff = requireChatStaff(principal);
    const memberId = requireMemberId(staff);
    const title = normalizeConversationTitle(titleInput, "New chat");
    try {
      const rows = await this.client.json<
        Array<{ id?: unknown; title?: unknown; created_at?: unknown; updated_at?: unknown }>
      >("/rest/v1/chat_conversations?select=id,title,created_at,updated_at", {
        method: "POST",
        headers: { Prefer: "return=representation", "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_id: staff.tenantId,
          member_id: memberId,
          title,
          context: {},
        }),
      });
      const row = rows[0];
      if (row === undefined || typeof row.id !== "string") {
        throw new Error("invalid response");
      }
      return {
        id: row.id,
        title: typeof row.title === "string" ? row.title : title,
        createdAt: typeof row.created_at === "string" ? row.created_at : "",
        updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
      };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("dependency_unavailable", "Conversation could not be created.");
    }
  }

  async getConversation(
    principal: Principal | null,
    conversationIdInput: unknown,
  ): Promise<ChatConversationDetail> {
    const staff = requireChatStaff(principal);
    const memberId = requireMemberId(staff);
    if (typeof conversationIdInput !== "string" || !isUuid(conversationIdInput)) {
      throw new ApiError("validation_error", "Conversation ID is invalid.");
    }
    let conversationRows: Array<{
      id?: unknown;
      title?: unknown;
      context?: unknown;
      created_at?: unknown;
      updated_at?: unknown;
    }>;
    try {
      conversationRows = await this.client.json(
        `/rest/v1/chat_conversations?${new URLSearchParams({
          id: `eq.${conversationIdInput}`,
          organization_id: `eq.${staff.tenantId}`,
          member_id: `eq.${memberId}`,
          select: "id,title,context,created_at,updated_at",
          limit: "1",
        }).toString()}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Conversation is unavailable.");
    }
    const conversation = conversationRows[0];
    if (conversation === undefined || typeof conversation.id !== "string") {
      throw new ApiError("not_found", "Conversation was not found.");
    }
    let messageRows: Array<{
      id?: unknown;
      role?: unknown;
      content?: unknown;
      kind?: unknown;
      metadata?: unknown;
      created_at?: unknown;
    }>;
    try {
      messageRows = await this.client.json(
        `/rest/v1/chat_messages?${new URLSearchParams({
          conversation_id: `eq.${conversation.id}`,
          organization_id: `eq.${staff.tenantId}`,
          member_id: `eq.${memberId}`,
          select: "id,role,content,kind,metadata,created_at",
          order: "created_at.asc",
          limit: "200",
        }).toString()}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Conversation messages are unavailable.");
    }
    const messages: ChatStoredMessage[] = messageRows.flatMap((row) => {
      if (
        typeof row.id !== "string" ||
        (row.role !== "user" && row.role !== "assistant") ||
        typeof row.content !== "string"
      ) {
        return [];
      }
      return [
        {
          id: row.id,
          role: row.role,
          content: row.content,
          kind: typeof row.kind === "string" ? row.kind : null,
          metadata:
            typeof row.metadata === "object" &&
            row.metadata !== null &&
            !Array.isArray(row.metadata)
              ? (row.metadata as Record<string, unknown>)
              : {},
          createdAt: typeof row.created_at === "string" ? row.created_at : "",
        },
      ];
    });
    const context = parseConversationContext(conversation.context);
    return {
      conversation: {
        id: conversation.id,
        title: typeof conversation.title === "string" ? conversation.title : "New chat",
        createdAt: typeof conversation.created_at === "string" ? conversation.created_at : "",
        updatedAt: typeof conversation.updated_at === "string" ? conversation.updated_at : "",
      },
      messages,
      context,
    };
  }

  async renameConversation(
    principal: Principal | null,
    conversationIdInput: unknown,
    titleInput: unknown,
  ): Promise<ChatConversationSummary> {
    const staff = requireChatStaff(principal);
    const memberId = requireMemberId(staff);
    if (typeof conversationIdInput !== "string" || !isUuid(conversationIdInput)) {
      throw new ApiError("validation_error", "Conversation ID is invalid.");
    }
    const title = normalizeConversationTitle(titleInput, "");
    if (title.length === 0) {
      throw new ApiError(
        "validation_error",
        "Conversation title is required (max 200 characters).",
      );
    }
    try {
      const rows = await this.client.json<
        Array<{ id?: unknown; title?: unknown; created_at?: unknown; updated_at?: unknown }>
      >(
        `/rest/v1/chat_conversations?id=eq.${encodeURIComponent(
          conversationIdInput,
        )}&organization_id=eq.${encodeURIComponent(staff.tenantId)}&member_id=eq.${encodeURIComponent(
          memberId,
        )}&select=id,title,created_at,updated_at`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation", "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
        },
      );
      const row = rows[0];
      if (row === undefined || typeof row.id !== "string") {
        throw new ApiError("not_found", "Conversation was not found.");
      }
      return {
        id: row.id,
        title: typeof row.title === "string" ? row.title : title,
        createdAt: typeof row.created_at === "string" ? row.created_at : "",
        updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
      };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("dependency_unavailable", "Conversation could not be renamed.");
    }
  }

  async deleteConversation(
    principal: Principal | null,
    conversationIdInput: unknown,
  ): Promise<{ deleted: true }> {
    const staff = requireChatStaff(principal);
    const memberId = requireMemberId(staff);
    if (typeof conversationIdInput !== "string" || !isUuid(conversationIdInput)) {
      throw new ApiError("validation_error", "Conversation ID is invalid.");
    }
    try {
      const response = await this.client.request(
        `/rest/v1/chat_conversations?id=eq.${encodeURIComponent(
          conversationIdInput,
        )}&organization_id=eq.${encodeURIComponent(staff.tenantId)}&member_id=eq.${encodeURIComponent(
          memberId,
        )}`,
        {
          method: "DELETE",
          headers: { Prefer: "return=representation", Accept: "application/json" },
        },
      );
      const text = await response.text();
      const rows = text.trim().length === 0 ? [] : (JSON.parse(text) as unknown[]);
      if (!Array.isArray(rows) || rows.length === 0) {
        throw new ApiError("not_found", "Conversation was not found.");
      }
      return { deleted: true };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("dependency_unavailable", "Conversation could not be deleted.");
    }
  }

  private async tryLoadConversation(
    staff: StaffPrincipal,
    memberId: string,
    conversationId: string,
  ): Promise<{ id: string; context: ChatConversationContext } | null> {
    try {
      const rows = await this.client.json<Array<{ id?: unknown; context?: unknown }>>(
        `/rest/v1/chat_conversations?${new URLSearchParams({
          id: `eq.${conversationId}`,
          organization_id: `eq.${staff.tenantId}`,
          member_id: `eq.${memberId}`,
          select: "id,context",
          limit: "1",
        }).toString()}`,
      );
      const row = rows[0];
      if (row === undefined || typeof row.id !== "string") return null;
      return { id: row.id, context: parseConversationContext(row.context) };
    } catch {
      return null;
    }
  }

  private async tryCreateConversation(
    staff: StaffPrincipal,
    memberId: string,
    title: string,
  ): Promise<{ id: string } | null> {
    try {
      const rows = await this.client.json<Array<{ id?: unknown }>>(
        "/rest/v1/chat_conversations?select=id",
        {
          method: "POST",
          headers: { Prefer: "return=representation", "Content-Type": "application/json" },
          body: JSON.stringify({
            organization_id: staff.tenantId,
            member_id: memberId,
            title: title.slice(0, 200) || "New chat",
            context: {},
          }),
        },
      );
      const id = rows[0]?.id;
      return typeof id === "string" ? { id } : null;
    } catch {
      return null;
    }
  }

  private async tryAppendMessage(
    staff: StaffPrincipal,
    memberId: string,
    conversationId: string,
    message: {
      role: "user" | "assistant";
      content: string;
      kind?: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    try {
      await this.client.request("/rest/v1/chat_messages", {
        method: "POST",
        headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
        body: JSON.stringify({
          conversation_id: conversationId,
          organization_id: staff.tenantId,
          member_id: memberId,
          role: message.role,
          content: message.content.slice(0, 8000) || ".",
          kind: message.kind === undefined ? null : message.kind.slice(0, 40),
          metadata: message.metadata ?? {},
        }),
      });
    } catch {
      // Persistence is best effort so a chat action reply is never lost.
    }
  }

  private async tryLoadRecentMessages(
    staff: StaffPrincipal,
    memberId: string,
    conversationId: string,
  ): Promise<Array<{ role: string; content: string }>> {
    try {
      const rows = await this.client.json<Array<{ role?: unknown; content?: unknown }>>(
        `/rest/v1/chat_messages?${new URLSearchParams({
          conversation_id: `eq.${conversationId}`,
          organization_id: `eq.${staff.tenantId}`,
          member_id: `eq.${memberId}`,
          select: "role,content",
          order: "created_at.desc",
          limit: "8",
        }).toString()}`,
      );
      return rows
        .filter(
          (row) =>
            (row.role === "user" || row.role === "assistant") && typeof row.content === "string",
        )
        .map((row) => ({ role: String(row.role), content: String(row.content) }))
        .reverse();
    } catch {
      return [];
    }
  }

  private async tryUpdateConversationContext(
    staff: StaffPrincipal,
    memberId: string,
    conversationId: string,
    context: ChatConversationContext,
  ): Promise<void> {
    try {
      await this.client.request(
        `/rest/v1/chat_conversations?id=eq.${encodeURIComponent(
          conversationId,
        )}&organization_id=eq.${encodeURIComponent(staff.tenantId)}&member_id=eq.${encodeURIComponent(
          memberId,
        )}`,
        {
          method: "PATCH",
          headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
          body: JSON.stringify({ context }),
        },
      );
    } catch {
      // Best effort only.
    }
  }

  private async handleCancelOtp(
    staff: StaffPrincipal,
    memberId: string,
    challengeId: string | undefined,
  ): Promise<ChatReply> {
    if (challengeId === undefined || !isUuid(challengeId)) {
      return { kind: "info", reply: "There is no pending OTP to cancel." };
    }
    try {
      await this.client.request(
        `/rest/v1/chat_connect_challenges?id=eq.${encodeURIComponent(
          challengeId,
        )}&organization_id=eq.${encodeURIComponent(
          staff.tenantId,
        )}&operator_member_id=eq.${encodeURIComponent(memberId)}&status=eq.active`,
        {
          method: "PATCH",
          headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
          body: JSON.stringify({ status: "cancelled" }),
        },
      );
    } catch {
      // Best effort; the context is still cleared below.
    }
    return {
      kind: "info",
      reply: "OTP request cancelled. You can start again with `connect customer <email/phone>`.",
      challengeCancelled: true,
    };
  }

  private async handleDisconnect(
    staff: StaffPrincipal,
    memberId: string,
    sessionId: string | undefined,
  ): Promise<ChatReply> {
    if (sessionId === undefined || !isUuid(sessionId)) {
      return { kind: "info", reply: "There is no active customer connection to end." };
    }
    try {
      await this.client.request(
        `/rest/v1/operator_customer_sessions?id=eq.${encodeURIComponent(
          sessionId,
        )}&organization_id=eq.${encodeURIComponent(
          staff.tenantId,
        )}&operator_member_id=eq.${encodeURIComponent(memberId)}&status=eq.active`,
        {
          method: "PATCH",
          headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
          body: JSON.stringify({ status: "revoked", ended_at: this.now().toISOString() }),
        },
      );
    } catch {
      // Best effort; clear the conversation context regardless.
    }
    return {
      kind: "info",
      reply:
        "Customer disconnected. The 30-minute session has ended; connect again with OTP when needed.",
      sessionEnded: true,
    };
  }

  private async handleShowSettings(staff: StaffPrincipal): Promise<ChatReply> {
    const [org, settings, shops, members] = await Promise.all([
      this.getOrganization(staff.tenantId),
      this.getOrganizationSettings(staff.tenantId),
      this.listShops(staff.tenantId),
      this.listMembers(staff.tenantId),
    ]);
    const lines = [
      `⚙️ Settings for ${org.name ?? "this workspace"}${org.slug ? ` (${org.slug})` : ""}`,
      `• Your role: ${staff.role}`,
      `• Staff invitations: ${settings.invitationsEnabled ? "enabled" : "disabled"}`,
      `• Max invitation expiry: ${settings.maxExpiryDays} days`,
      `• Audit retention preference: ${settings.auditRetentionDays} days`,
      `• Shops (${shops.length}): ${shops.length === 0 ? "none" : shops.map((shop) => `${shop.name} [${shop.status}]`).join(", ")}`,
      `• Staff (${members.length}): ${members.length === 0 ? "none" : members.map((m) => `${m.displayName ?? "Unnamed"} (${m.role})`).join(", ")}`,
      "",
      "Tell me what to change in plain language, e.g. `rename organization to Unique Store`, `disable staff invitations`, `set max invitation expiry to 14 days`, `change Rahim to operator`, `create shop Uttara Branch`.",
    ];
    return { kind: "info", reply: lines.join("\n") };
  }

  private async getOrganization(organizationId: string): Promise<{ name?: string; slug?: string }> {
    try {
      const rows = await this.client.json<Array<{ name?: unknown; slug?: unknown }>>(
        `/rest/v1/organizations?id=eq.${encodeURIComponent(
          organizationId,
        )}&select=name,slug&limit=1`,
      );
      const row = rows[0];
      return {
        ...(typeof row?.name === "string" ? { name: row.name } : {}),
        ...(typeof row?.slug === "string" ? { slug: row.slug } : {}),
      };
    } catch {
      return {};
    }
  }

  private async getOrganizationSettings(organizationId: string): Promise<{
    invitationsEnabled: boolean;
    maxExpiryDays: number;
    auditRetentionDays: number;
  }> {
    try {
      const rows = await this.client.json<
        Array<{
          invitations_enabled?: unknown;
          invitation_max_expiry_days?: unknown;
          audit_retention_days?: unknown;
        }>
      >(
        `/rest/v1/organization_settings?organization_id=eq.${encodeURIComponent(
          organizationId,
        )}&select=invitations_enabled,invitation_max_expiry_days,audit_retention_days&limit=1`,
      );
      const row = rows[0];
      return {
        invitationsEnabled: row?.invitations_enabled !== false,
        maxExpiryDays:
          typeof row?.invitation_max_expiry_days === "number" ? row.invitation_max_expiry_days : 30,
        auditRetentionDays:
          typeof row?.audit_retention_days === "number" ? row.audit_retention_days : 365,
      };
    } catch {
      return { invitationsEnabled: true, maxExpiryDays: 30, auditRetentionDays: 365 };
    }
  }

  private async listShops(
    organizationId: string,
  ): Promise<Array<{ id: string; name: string; status: string }>> {
    try {
      const rows = await this.client.json<
        Array<{ id?: unknown; name?: unknown; status?: unknown }>
      >(
        `/rest/v1/shops?organization_id=eq.${encodeURIComponent(
          organizationId,
        )}&select=id,name,status&order=created_at.asc`,
      );
      return rows.flatMap((row) =>
        typeof row.id === "string" && typeof row.name === "string"
          ? [
              {
                id: row.id,
                name: row.name,
                status: typeof row.status === "string" ? row.status : "active",
              },
            ]
          : [],
      );
    } catch {
      return [];
    }
  }

  private async listMembers(organizationId: string): Promise<
    Array<{
      id: string;
      displayName: string | null;
      role: string;
      status: string;
      authUserId: string | null;
    }>
  > {
    try {
      const rows = await this.client.json<
        Array<{
          id?: unknown;
          display_name?: unknown;
          role?: unknown;
          status?: unknown;
          auth_user_id?: unknown;
        }>
      >(
        `/rest/v1/organization_members?organization_id=eq.${encodeURIComponent(
          organizationId,
        )}&select=id,display_name,role,status,auth_user_id&order=created_at.asc`,
      );
      return rows.flatMap((row) =>
        typeof row.id === "string"
          ? [
              {
                id: row.id,
                displayName: typeof row.display_name === "string" ? row.display_name : null,
                role: typeof row.role === "string" ? row.role : "operator",
                status: typeof row.status === "string" ? row.status : "active",
                authUserId: typeof row.auth_user_id === "string" ? row.auth_user_id : null,
              },
            ]
          : [],
      );
    } catch {
      return [];
    }
  }

  private async resolveMember(
    organizationId: string,
    query: string,
  ): Promise<{ id: string; displayName: string | null; role: string; email?: string } | null> {
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return null;
    const members = await this.listMembers(organizationId);
    const direct = members.find(
      (member) =>
        member.id.toLowerCase() === needle ||
        (member.displayName !== null && member.displayName.toLowerCase() === needle) ||
        (member.displayName !== null && member.displayName.toLowerCase().includes(needle)),
    );
    if (direct !== undefined) {
      return { id: direct.id, displayName: direct.displayName, role: direct.role };
    }
    for (const member of members) {
      if (member.authUserId === null || !isUuid(member.authUserId)) continue;
      try {
        const raw = await this.client.json<unknown>(
          `/auth/v1/admin/users/${encodeURIComponent(member.authUserId)}`,
        );
        if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
          const email = (raw as Record<string, unknown>).email;
          if (typeof email === "string" && email.trim().toLowerCase() === needle) {
            return {
              id: member.id,
              displayName: member.displayName,
              role: member.role,
              email: email.trim().toLowerCase(),
            };
          }
        }
      } catch {
        // Skip members whose auth email cannot be resolved.
      }
    }
    return null;
  }

  private async handleUpdateOrg(
    staff: StaffPrincipal,
    accessToken: string,
    nameInput: string | undefined,
    slugInput: string | undefined,
  ): Promise<ChatReply> {
    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can update organization settings.");
    }
    const current = await this.getOrganization(staff.tenantId);
    const name = (nameInput?.trim() || current.name || "").trim();
    let slug = (slugInput?.trim() || current.slug || "").trim().toLowerCase();
    if (slug.length === 0 && name.length > 0) {
      slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 63);
    }
    if (name.length === 0 || name.length > 120) {
      throw new ApiError(
        "validation_error",
        "Organization name must be between 1 and 120 characters.",
      );
    }
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)) {
      throw new ApiError(
        "validation_error",
        "Organization slug must be 2–63 lowercase letters, numbers, or hyphens.",
      );
    }
    try {
      await this.postRpcWithUserToken(
        "staff_update_organization",
        { p_name: name, p_slug: slug },
        accessToken,
      );
    } catch {
      throw new ApiError(
        "conflict",
        "Organization could not be updated. Check name/slug and permissions.",
      );
    }
    return {
      kind: "info",
      reply: `✅ Organization updated: name "${name}", slug "${slug}".`,
    };
  }

  private async handleUpdateSecurity(
    staff: StaffPrincipal,
    accessToken: string,
    updates: {
      invitationsEnabled?: boolean | undefined;
      maxExpiryDays?: number | undefined;
      auditRetentionDays?: number | undefined;
    },
  ): Promise<ChatReply> {
    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can update security settings.");
    }
    const current = await this.getOrganizationSettings(staff.tenantId);
    const invitationsEnabled = updates.invitationsEnabled ?? current.invitationsEnabled;
    const maxExpiryDays = updates.maxExpiryDays ?? current.maxExpiryDays;
    const auditRetentionDays = updates.auditRetentionDays ?? current.auditRetentionDays;
    if (!Number.isInteger(maxExpiryDays) || maxExpiryDays < 1 || maxExpiryDays > 30) {
      throw new ApiError(
        "validation_error",
        "Max invitation expiry must be between 1 and 30 days.",
      );
    }
    if (
      !Number.isInteger(auditRetentionDays) ||
      auditRetentionDays < 30 ||
      auditRetentionDays > 3650
    ) {
      throw new ApiError("validation_error", "Audit retention must be between 30 and 3650 days.");
    }
    try {
      await this.postRpcWithUserToken(
        "staff_update_organization_settings",
        {
          p_invitations_enabled: invitationsEnabled,
          p_invitation_max_expiry_days: maxExpiryDays,
          p_audit_retention_days: auditRetentionDays,
        },
        accessToken,
      );
    } catch {
      throw new ApiError("conflict", "Security settings could not be updated.");
    }
    return {
      kind: "info",
      reply: `✅ Security settings updated: invitations ${invitationsEnabled ? "enabled" : "disabled"}, max invitation expiry ${maxExpiryDays} days, audit retention ${auditRetentionDays} days.`,
    };
  }

  private async handleListShops(staff: StaffPrincipal): Promise<ChatReply> {
    const shops = await this.listShops(staff.tenantId);
    return {
      kind: "info",
      reply:
        shops.length === 0
          ? "No shops exist yet. Say `create shop <name>` to add one."
          : `Shops (${shops.length}):\n${shops.map((shop) => `• ${shop.name} — ${shop.status}`).join("\n")}`,
    };
  }

  private async handleListStaff(staff: StaffPrincipal): Promise<ChatReply> {
    const members = await this.listMembers(staff.tenantId);
    return {
      kind: "info",
      reply:
        members.length === 0
          ? "No staff members found."
          : `Staff (${members.length}):\n${members.map((member) => `• ${member.displayName ?? "Unnamed"} — ${member.role} (${member.status})`).join("\n")}`,
    };
  }

  private async handleChangeRole(
    staff: StaffPrincipal,
    accessToken: string,
    memberQuery: string,
    roleInput: string,
  ): Promise<ChatReply> {
    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can change staff roles.");
    }
    if (!["owner", "admin", "operator", "reviewer"].includes(roleInput)) {
      throw new ApiError("validation_error", "Role must be owner, admin, operator, or reviewer.");
    }
    const member = await this.resolveMember(staff.tenantId, memberQuery);
    if (member === null) {
      return { kind: "info", reply: `No staff member matched "${memberQuery}".` };
    }
    try {
      await this.postRpcWithUserToken(
        "staff_update_member_role",
        { p_member_id: member.id, p_role: roleInput },
        accessToken,
      );
    } catch {
      throw new ApiError(
        "conflict",
        "Role could not be changed (check permissions/last owner rule).",
      );
    }
    return {
      kind: "info",
      reply: `✅ ${member.displayName ?? memberQuery} is now ${roleInput}.`,
    };
  }

  private async handleRemoveStaff(
    staff: StaffPrincipal,
    accessToken: string,
    memberQuery: string,
  ): Promise<ChatReply> {
    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can remove staff.");
    }
    const member = await this.resolveMember(staff.tenantId, memberQuery);
    if (member === null) {
      return { kind: "info", reply: `No staff member matched "${memberQuery}".` };
    }
    try {
      await this.postRpcWithUserToken(
        "staff_remove_member",
        { p_member_id: member.id },
        accessToken,
      );
    } catch {
      throw new ApiError(
        "conflict",
        "Staff member could not be removed (check permissions/last owner rule).",
      );
    }
    return {
      kind: "info",
      reply: `✅ Removed ${member.displayName ?? memberQuery} from the workspace.`,
    };
  }

  private async handleCreateWorkspace(
    staff: StaffPrincipal,
    accessToken: string,
    name: string,
    slug: string,
    shopName: string,
  ): Promise<ChatReply> {
    void staff;
    let superAdmin = false;
    try {
      superAdmin =
        (await this.postRpcWithUserToken("platform_current_super_admin", {}, accessToken)) === true;
    } catch {
      superAdmin = false;
    }
    if (!superAdmin) {
      throw new ApiError(
        "forbidden",
        "Only the Platform Super Admin can create a business workspace.",
      );
    }
    const cleanName = name.trim();
    const cleanSlug = slug.trim().toLowerCase();
    const cleanShop = shopName.trim();
    if (cleanName.length === 0 || cleanName.length > 120) {
      throw new ApiError("validation_error", "Organization name is required (max 120 characters).");
    }
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(cleanSlug)) {
      throw new ApiError(
        "validation_error",
        "Slug must be 2–63 lowercase letters, numbers, or hyphens.",
      );
    }
    if (cleanShop.length === 0 || cleanShop.length > 120) {
      throw new ApiError("validation_error", "Shop name is required (max 120 characters).");
    }
    try {
      await this.postRpcWithUserToken(
        "platform_create_organization_with_shop",
        { p_name: cleanName, p_slug: cleanSlug, p_shop_name: cleanShop },
        accessToken,
      );
    } catch {
      throw new ApiError(
        "conflict",
        "Business workspace could not be created (slug may already exist).",
      );
    }
    return {
      kind: "info",
      reply: `✅ Business workspace "${cleanName}" (${cleanSlug}) created with first shop "${cleanShop}". It is now your active workspace — refresh or switch if needed.`,
    };
  }

  private async handleNaturalLanguage(
    staff: StaffPrincipal,
    accessToken: string,
    memberId: string,
    message: string,
    sessionIdInput: unknown,
    jobIdInput: unknown,
    history: Array<{ role: string; content: string }>,
    challengeIdInput: string | undefined,
  ): Promise<ChatReply | undefined> {
    if (this.aiProvider === undefined) return undefined;
    const org = await this.getOrganization(staff.tenantId);
    const historyText = history
      .slice(-6)
      .map(
        (item) => `${item.role === "user" ? "User" : "Assistant"}: ${item.content.slice(0, 300)}`,
      )
      .join("\n");
    const prompt = [
      "You are an intent router for the FormPilot staff chat. Interpret the user's message (English, Banglish, or Bengali) and return ONLY one JSON object, no markdown.",
      'JSON shape: {"intent":"...","confidence":0.0,"reply":"","clarification":"","name":"","slug":"","shopName":"","invitationsEnabled":null,"maxExpiryDays":null,"auditRetentionDays":null,"member":"","email":"","role":"","query":"","reason":"","identifier":"","instruction":""}',
      "Allowed intents: help, show_settings, update_org (name, slug), update_security (invitationsEnabled boolean, maxExpiryDays 1-30, auditRetentionDays 30-3650), list_shops, create_shop (name), list_staff, invite_staff (email, role), change_role (member, role), remove_staff (member), create_workspace (name, slug, shopName), connect_customer (identifier email/phone), apply (instruction incl https URL), status, advance, approve, site_check (query), site_request (query, reason), site_approve (query, reason), disconnect, cancel_otp, unknown (reply).",
      "Rules: extract exact values from the user's message; never invent an email, URL, role, or setting value. Set confidence 0..1 for how sure you are. If the request is ambiguous, incomplete, or could mean multiple actions, use intent=unknown with confidence low and put a short clarifying question in reply/clarification in the same language. Never claim an action was performed. Approval commands must map to site_approve/approve only if explicitly requested; permissions are enforced server-side. Use recent conversation context to resolve follow-ups (e.g. 'set it to 14' after discussing invitation expiry).",
      historyText.length === 0
        ? "Recent conversation: (none)"
        : `Recent conversation:\n${historyText}`,
      `Context: staff role=${staff.role}; organization=${org.name ?? "unknown"}; slug=${org.slug ?? "unknown"}.`,
      `User message: ${message}`,
    ].join("\n");
    let output: unknown;
    let attempt = 0;
    while (attempt < 2) {
      attempt += 1;
      try {
        const result = await this.aiProvider.invoke({
          operation: "suggest_requirements",
          prompt,
        });
        output = result.output;
        break;
      } catch {
        if (attempt >= 2) return undefined;
      }
    }
    const parsed = parseLooseJson(output);
    if (parsed === null || typeof parsed.intent !== "string") return undefined;
    const intent = parsed.intent.trim();
    const confidence =
      typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
        ? parsed.confidence
        : 0.9;
    const clarification = (): string =>
      typeof parsed.reply === "string" && parsed.reply.trim().length > 0
        ? parsed.reply.trim()
        : typeof parsed.clarification === "string" && parsed.clarification.trim().length > 0
          ? parsed.clarification.trim()
          : "I'm not sure what you'd like to do. Could you rephrase or give one more detail?";
    if (
      confidence < 0.55 &&
      !["help", "show_settings", "list_shops", "list_staff", "status"].includes(intent)
    ) {
      return { kind: "info", reply: clarification() };
    }
    const str = (key: string): string | undefined => {
      const value = parsed[key];
      return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
    };
    const bool = (key: string): boolean | undefined => {
      const value = parsed[key];
      return typeof value === "boolean" ? value : undefined;
    };
    const int = (key: string): number | undefined => {
      const value = parsed[key];
      if (typeof value === "number" && Number.isInteger(value)) return value;
      if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
      return undefined;
    };
    switch (intent) {
      case "help":
        return { kind: "info", reply: HELP_MESSAGE };
      case "show_settings":
        return this.handleShowSettings(staff);
      case "update_org":
        return this.handleUpdateOrg(staff, accessToken, str("name"), str("slug"));
      case "update_security":
        return this.handleUpdateSecurity(staff, accessToken, {
          invitationsEnabled: bool("invitationsEnabled"),
          maxExpiryDays: int("maxExpiryDays"),
          auditRetentionDays: int("auditRetentionDays"),
        });
      case "list_shops":
        return this.handleListShops(staff);
      case "create_shop": {
        const name = str("name") ?? str("shopName");
        if (name === undefined)
          return { kind: "info", reply: "What should the new shop be called?" };
        return this.handleCreateShop(staff, accessToken, name);
      }
      case "list_staff":
        return this.handleListStaff(staff);
      case "invite_staff": {
        const email = str("email");
        const role = str("role")?.toLowerCase();
        if (email === undefined || role === undefined) {
          return {
            kind: "info",
            reply: "Give the email and role: `invite person@example.com as operator`.",
          };
        }
        return this.handleInviteStaff(staff, accessToken, email, role);
      }
      case "change_role": {
        const member = str("member");
        const role = str("role")?.toLowerCase();
        if (member === undefined || role === undefined) {
          return {
            kind: "info",
            reply: "Who should get which role? e.g. `change Rahim to operator`.",
          };
        }
        return this.handleChangeRole(staff, accessToken, member, role);
      }
      case "remove_staff": {
        const member = str("member");
        if (member === undefined)
          return { kind: "info", reply: "Which staff member should be removed?" };
        return this.handleRemoveStaff(staff, accessToken, member);
      }
      case "create_workspace": {
        const name = str("name");
        const slug = str("slug");
        const shopName = str("shopName");
        if (name === undefined || slug === undefined || shopName === undefined) {
          return {
            kind: "info",
            reply:
              "Give workspace name, slug and first shop name, e.g. `create workspace Unique Store, slug unique-store, shop Main Branch`.",
          };
        }
        return this.handleCreateWorkspace(staff, accessToken, name, slug, shopName);
      }
      case "connect_customer": {
        const identifier = str("identifier");
        if (identifier === undefined)
          return { kind: "info", reply: "Which customer email or phone should I connect?" };
        return this.handleConnectRequest(staff, memberId, accessToken, identifier);
      }
      case "apply": {
        const instruction = str("instruction") ?? message;
        return this.handleApplyCommand(staff, memberId, sessionIdInput, instruction);
      }
      case "status":
        return this.handleJobStatus(staff, memberId, sessionIdInput, jobIdInput);
      case "advance":
        return this.handleJobAction(
          staff,
          accessToken,
          memberId,
          sessionIdInput,
          jobIdInput,
          "advance",
        );
      case "approve":
        return this.handleJobAction(
          staff,
          accessToken,
          memberId,
          sessionIdInput,
          jobIdInput,
          "approve",
        );
      case "disconnect": {
        const sessionId =
          typeof sessionIdInput === "string" && isUuid(sessionIdInput) ? sessionIdInput : undefined;
        return this.handleDisconnect(staff, memberId, sessionId);
      }
      case "cancel_otp":
        return this.handleCancelOtp(staff, memberId, challengeIdInput);
      case "site_check": {
        const query = str("query");
        if (query === undefined)
          return { kind: "info", reply: "Which site URL or domain should I check?" };
        return this.handleSiteCheck(`site check ${query}`);
      }
      case "site_request": {
        const query = str("query");
        if (query === undefined)
          return { kind: "info", reply: "Which site URL or domain should I request?" };
        const reason = str("reason");
        return this.handleSiteRequest(
          accessToken,
          `site request ${query}${reason === undefined ? "" : ` ${reason}`}`,
        );
      }
      case "site_approve": {
        const query = str("query");
        if (query === undefined)
          return { kind: "info", reply: "Which site URL or domain should I approve?" };
        const reason = str("reason");
        return this.handleSiteApprove(
          accessToken,
          `site approve ${query}${reason === undefined ? "" : ` ${reason}`}`,
        );
      }
      case "unknown":
      default: {
        const reply = str("reply");
        return { kind: "info", reply: reply ?? HELP_MESSAGE };
      }
    }
  }

  private async handleSiteCheck(message: string): Promise<ChatReply> {
    const target = extractSiteTarget(message);
    if (target === null) {
      return {
        kind: "info",
        reply:
          "Send a site URL or domain, e.g. `site check https://example.com/apply` or `site check example.com`.",
      };
    }
    const host = target.host;
    const fallbackHost = host.startsWith("www.") ? host.slice(4) : host;
    let hostnameRow:
      | { entry_id?: unknown; hostname?: unknown; status?: unknown; https_verified?: unknown }
      | undefined;
    try {
      const rows = await this.client.json<
        Array<{
          entry_id?: unknown;
          hostname?: unknown;
          status?: unknown;
          https_verified?: unknown;
        }>
      >(
        `/rest/v1/website_registry_hostnames?hostname=eq.${encodeURIComponent(
          host,
        )}&select=entry_id,hostname,status,https_verified&limit=1`,
      );
      hostnameRow = rows[0];
    } catch {
      hostnameRow = undefined;
    }
    let entry:
      | {
          id?: unknown;
          canonical_domain?: unknown;
          display_name?: unknown;
          status?: unknown;
          ownership_verified?: unknown;
          https_verified?: unknown;
          tos_status?: unknown;
          risk_tier?: unknown;
          official_url?: unknown;
        }
      | undefined;
    try {
      if (typeof hostnameRow?.entry_id === "string") {
        const rows = await this.client.json<
          Array<{
            id?: unknown;
            canonical_domain?: unknown;
            display_name?: unknown;
            status?: unknown;
            ownership_verified?: unknown;
            https_verified?: unknown;
            tos_status?: unknown;
            risk_tier?: unknown;
            official_url?: unknown;
          }>
        >(
          `/rest/v1/website_registry_entries?id=eq.${encodeURIComponent(
            hostnameRow.entry_id,
          )}&select=id,canonical_domain,display_name,status,ownership_verified,https_verified,tos_status,risk_tier,official_url&limit=1`,
        );
        entry = rows[0];
      } else {
        for (const candidate of [host, fallbackHost]) {
          const rows = await this.client.json<
            Array<{
              id?: unknown;
              canonical_domain?: unknown;
              display_name?: unknown;
              status?: unknown;
              ownership_verified?: unknown;
              https_verified?: unknown;
              tos_status?: unknown;
              risk_tier?: unknown;
              official_url?: unknown;
            }>
          >(
            `/rest/v1/website_registry_entries?canonical_domain=eq.${encodeURIComponent(
              candidate,
            )}&select=id,canonical_domain,display_name,status,ownership_verified,https_verified,tos_status,risk_tier,official_url&limit=1`,
          );
          if (rows[0] !== undefined) {
            entry = rows[0];
            break;
          }
        }
      }
    } catch {
      entry = undefined;
    }
    if (entry === undefined) {
      return {
        kind: "info",
        reply: `❌ ${host} is not in the Global Website Registry. I cannot approve sites from chat; an Owner/Admin can send \`site request ${host}\` and the Platform Super Admin must verify ownership, HTTPS, ToS/robots and approve exact hostnames.`,
      };
    }
    const entryApproved =
      entry.status === "approved" &&
      entry.ownership_verified === true &&
      entry.https_verified === true &&
      entry.tos_status === "approved";
    const hostnameApproved =
      hostnameRow !== undefined &&
      hostnameRow.status === "approved" &&
      hostnameRow.https_verified === true;
    const allowed = entryApproved && hostnameApproved;
    const lines = [
      `${allowed ? "✅" : "❌"} Website Registry check for ${host}`,
      `• Registry entry: ${String(entry.canonical_domain ?? host)} — ${String(entry.status ?? "unknown")}`,
      `• Ownership verified: ${entry.ownership_verified === true ? "yes" : "no"}`,
      `• HTTPS verified: ${entry.https_verified === true ? "yes" : "no"}`,
      `• ToS/robots: ${String(entry.tos_status ?? "unreviewed")}`,
      `• Hostname ${host}: ${hostnameRow === undefined ? "not listed (needs exact hostname approval)" : `${String(hostnameRow.status ?? "unknown")}${hostnameRow.https_verified === true ? ", HTTPS verified" : ", HTTPS unverified"}`}`,
      `• Risk tier: ${String(entry.risk_tier ?? "standard")}`,
      allowed
        ? "Automation is allowed from the registry side. CAPTCHA/OTP/login/payment are still human handoff."
        : "Automation is NOT allowed yet. Only Platform Super Admin can approve after verifying ownership, HTTPS, ToS/robots and exact hostnames.",
    ];
    return { kind: "info", reply: lines.join("\n") };
  }

  private async handleSiteRequest(accessToken: string, message: string): Promise<ChatReply> {
    const target = extractSiteTarget(message);
    if (target === null) {
      return {
        kind: "info",
        reply:
          "Send a site URL or domain, e.g. `site request https://example.com/apply because we need job applications`.",
      };
    }
    const afterTarget = target.raw === undefined ? message : (message.split(target.raw)[1] ?? "");
    const reasonText = afterTarget.replace(/^[\s,:-]+/, "").trim();
    const reason = (reasonText.length > 0 ? reasonText : "Requested from staff chat").slice(
      0,
      1000,
    );
    let response: unknown;
    try {
      response = await this.postRpcWithUserToken(
        "staff_website_registry_request",
        {
          p_domain: target.host,
          p_url: target.url ?? null,
          p_category_key: null,
          p_country_code: null,
          p_reason: reason,
        },
        accessToken,
      );
    } catch {
      throw new ApiError("conflict", "Website request could not be submitted.");
    }
    const record =
      typeof response === "object" && response !== null && !Array.isArray(response)
        ? (response as Record<string, unknown>)
        : null;
    if (record?.ok !== true) {
      const reasonCode = typeof record?.reason === "string" ? record.reason : "";
      if (reasonCode.includes("website_business_permission_required")) {
        throw new ApiError(
          "forbidden",
          "Owner or delegated website.request permission is required to request a new site.",
        );
      }
      throw new ApiError("validation_error", "Website request was rejected. Check the URL/domain.");
    }
    return {
      kind: "info",
      reply: `Website review request submitted for ${target.host} (status: pending). This does not enable automation — the Platform Super Admin must verify ownership, HTTPS, ToS/robots and approve exact hostnames.`,
    };
  }

  private async handleSiteApprove(accessToken: string, message: string): Promise<ChatReply> {
    let isSuperAdmin = false;
    try {
      const raw = await this.postRpcWithUserToken("platform_current_super_admin", {}, accessToken);
      isSuperAdmin = raw === true;
    } catch {
      isSuperAdmin = false;
    }
    if (!isSuperAdmin) {
      throw new ApiError(
        "forbidden",
        "Only the Platform Super Admin can approve websites from chat.",
      );
    }
    const target = extractSiteTarget(message);
    if (target === null) {
      return {
        kind: "info",
        reply: "Send a site URL or domain, e.g. `site approve https://example.com/apply`.",
      };
    }
    const host = target.host;
    const fallbackHost = host.startsWith("www.") ? host.slice(4) : host;
    let hostnameRow:
      | { id?: unknown; entry_id?: unknown; status?: unknown; https_verified?: unknown }
      | undefined;
    try {
      const rows = await this.client.json<
        Array<{ id?: unknown; entry_id?: unknown; status?: unknown; https_verified?: unknown }>
      >(
        `/rest/v1/website_registry_hostnames?hostname=eq.${encodeURIComponent(
          host,
        )}&select=id,entry_id,status,https_verified&limit=1`,
      );
      hostnameRow = rows[0];
    } catch {
      hostnameRow = undefined;
    }
    let entry:
      | {
          id?: unknown;
          canonical_domain?: unknown;
          status?: unknown;
          ownership_verified?: unknown;
          https_verified?: unknown;
          tos_status?: unknown;
        }
      | undefined;
    try {
      if (typeof hostnameRow?.entry_id === "string") {
        const rows = await this.client.json<
          Array<{
            id?: unknown;
            canonical_domain?: unknown;
            status?: unknown;
            ownership_verified?: unknown;
            https_verified?: unknown;
            tos_status?: unknown;
          }>
        >(
          `/rest/v1/website_registry_entries?id=eq.${encodeURIComponent(
            hostnameRow.entry_id,
          )}&select=id,canonical_domain,status,ownership_verified,https_verified,tos_status&limit=1`,
        );
        entry = rows[0];
      } else {
        for (const candidate of [host, fallbackHost]) {
          const rows = await this.client.json<
            Array<{
              id?: unknown;
              canonical_domain?: unknown;
              status?: unknown;
              ownership_verified?: unknown;
              https_verified?: unknown;
              tos_status?: unknown;
            }>
          >(
            `/rest/v1/website_registry_entries?canonical_domain=eq.${encodeURIComponent(
              candidate,
            )}&select=id,canonical_domain,status,ownership_verified,https_verified,tos_status&limit=1`,
          );
          if (rows[0] !== undefined) {
            entry = rows[0];
            break;
          }
        }
      }
    } catch {
      entry = undefined;
    }
    if (entry === undefined || typeof entry.id !== "string") {
      return {
        kind: "info",
        reply: `❌ ${host} is not in the Website Registry yet. Add/verify the entry in More tools → Website registry first (or send site request ${host}), then run site approve again.`,
      };
    }
    if (hostnameRow === undefined && typeof entry.id === "string") {
      try {
        const rows = await this.client.json<
          Array<{ id?: unknown; hostname?: unknown; status?: unknown; https_verified?: unknown }>
        >(
          `/rest/v1/website_registry_hostnames?entry_id=eq.${encodeURIComponent(
            entry.id,
          )}&select=id,hostname,status,https_verified&is_primary=eq.true&limit=1`,
        );
        hostnameRow = rows[0];
      } catch {
        hostnameRow = undefined;
      }
    }
    const missing: string[] = [];
    if (entry.ownership_verified !== true) missing.push("ownership verification");
    if (entry.https_verified !== true) missing.push("entry HTTPS verification");
    if (entry.tos_status !== "approved") missing.push("ToS/robots approval");
    if (hostnameRow === undefined || typeof hostnameRow.id !== "string") {
      missing.push("exact hostname entry");
    } else if (hostnameRow.https_verified !== true) {
      missing.push("hostname HTTPS verification");
    }
    if (missing.length > 0) {
      return {
        kind: "info",
        reply: `⚠️ Cannot approve ${host} yet. Missing: ${missing.join(", ")}. Complete verification in More tools → Website registry first (legal/ToS and ownership must be verified before approval); then run \`site approve ${host}\` again.`,
      };
    }
    const hostnameApproved = hostnameRow?.status === "approved";
    const entryApproved = entry.status === "approved";
    if (hostnameApproved && entryApproved) {
      return { kind: "info", reply: `✅ ${host} is already approved in the Website Registry.` };
    }
    const afterHost = message.split(host).slice(1).join(host).trim();
    const reason = (
      afterHost.length > 0 ? afterHost : "Approved via chat after verification checks"
    ).slice(0, 500);
    try {
      if (!hostnameApproved && hostnameRow !== undefined && typeof hostnameRow.id === "string") {
        await this.postRpcWithUserToken(
          "staff_website_registry_set_hostname_status_reasoned",
          { p_hostname_id: hostnameRow.id, p_status: "approved", p_reason: reason },
          accessToken,
        );
      }
      if (!entryApproved && typeof entry.id === "string") {
        await this.postRpcWithUserToken(
          "staff_website_registry_set_entry_status_reasoned",
          { p_entry_id: entry.id, p_status: "approved", p_reason: reason },
          accessToken,
        );
      }
    } catch {
      throw new ApiError(
        "conflict",
        "Website could not be approved. Verify all checks in Website registry and try again.",
      );
    }
    const domain = typeof entry.canonical_domain === "string" ? entry.canonical_domain : host;
    return {
      kind: "info",
      reply: `✅ Approved ${domain} / ${host} in the Global Website Registry. Global auto-enable will apply to all active and future businesses; audit log recorded.`,
    };
  }

  private async handleInviteStaff(
    staff: StaffPrincipal,
    accessToken: string,
    email: string,
    role: string,
  ): Promise<ChatReply> {
    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can invite staff.");
    }
    let createdRaw: unknown;
    try {
      createdRaw = await this.postRpcWithUserToken(
        "staff_create_invitation",
        { p_email: email.trim().toLowerCase(), p_role: role, p_expires_days: 7 },
        accessToken,
      );
    } catch {
      throw new ApiError("conflict", "Invitation could not be created. Check the email and role.");
    }
    if (typeof createdRaw !== "object" || createdRaw === null || Array.isArray(createdRaw)) {
      throw new ApiError("dependency_unavailable", "Invitation response was invalid.");
    }
    const created = createdRaw as Record<string, unknown>;
    const token = typeof created.token === "string" ? created.token : "";
    if (token.length === 0) {
      throw new ApiError("dependency_unavailable", "Invitation response was invalid.");
    }
    const expiresAt = typeof created.expires_at === "string" ? created.expires_at : undefined;
    let sent = false;
    let actionUrl: string | undefined;
    if (this.authEmails !== undefined) {
      try {
        const delivered = await this.authEmails.sendStaffInvitationEmail(staff, {
          email,
          role,
          token,
          ...(expiresAt === undefined ? {} : { expiresAt }),
        });
        sent = delivered.status === "sent";
        actionUrl = delivered.manualDelivery?.actionUrl;
      } catch {
        sent = false;
      }
    }
    if (!sent && actionUrl === undefined && this.appBaseUrl !== undefined) {
      actionUrl = `${this.appBaseUrl}/portal/accept-invite?token=${encodeURIComponent(token)}`;
    }
    return {
      kind: "info",
      reply: sent
        ? `Invitation emailed to ${email} as ${role}.`
        : actionUrl !== undefined
          ? `Invitation created for ${email} as ${role}. Email delivery is not configured; share this link:\n${actionUrl}`
          : `Invitation created for ${email} as ${role}, but email could not be sent. Open More tools → Staff to share the token.`,
    };
  }

  private async handleCreateShop(
    staff: StaffPrincipal,
    accessToken: string,
    rawName: string,
  ): Promise<ChatReply> {
    if (staff.role !== "owner" && staff.role !== "admin") {
      throw new ApiError("forbidden", "Only Owners and Admins can create shops.");
    }
    const name = rawName.trim();
    if (name.length === 0 || name.length > 120) {
      throw new ApiError("validation_error", "Shop name must be between 1 and 120 characters.");
    }
    try {
      await this.postRpcWithUserToken("staff_create_shop", { p_name: name }, accessToken);
    } catch {
      throw new ApiError("conflict", "Shop could not be created. Check the name and permissions.");
    }
    return { kind: "info", reply: `Shop "${name}" created.` };
  }

  private async handleConnectRequest(
    staff: StaffPrincipal,
    memberId: string,
    accessToken: string,
    identifier: string,
  ): Promise<ChatReply> {
    let candidates: CustomerCandidate[];
    try {
      const raw = await this.postRpcWithUserToken(
        "staff_chat_find_customer",
        { p_query: identifier },
        accessToken,
      );
      candidates = Array.isArray(raw) ? (raw as CustomerCandidate[]) : [];
    } catch {
      throw new ApiError("dependency_unavailable", "Customer lookup failed. Please try again.");
    }
    if (candidates.length === 0) {
      return {
        kind: "info",
        reply: `No customer account was found for "${identifier}". Make sure the customer has a portal account with this email/phone.`,
      };
    }
    if (candidates.length > 1) {
      return {
        kind: "info",
        reply:
          "Multiple customers matched that phone number. Please connect using the customer's login email instead.",
      };
    }
    const candidate = candidates[0]!;
    const email =
      typeof candidate.email === "string" && candidate.email.includes("@")
        ? candidate.email.trim().toLowerCase()
        : undefined;
    let phone: string | undefined;
    if (typeof candidate.phone === "string" && candidate.phone.trim().length > 0) {
      try {
        phone = normalizePhoneNumber(candidate.phone);
      } catch {
        phone = undefined;
      }
    }

    const emailLive = this.emailWorkflows?.liveDeliveryEnabled === true;
    const smsLive = this.smsWorkflows?.liveDeliveryEnabled === true;
    let channel: "email" | "sms" | undefined;
    const prefersSms = !identifier.includes("@");
    if (prefersSms && phone !== undefined && smsLive) {
      channel = "sms";
    } else if (email !== undefined && emailLive) {
      channel = "email";
    } else if (phone !== undefined && smsLive) {
      channel = "sms";
    }
    if (channel === undefined) {
      if (emailLive === false && smsLive === false) {
        throw new ApiError(
          "dependency_unavailable",
          "Email/SMS delivery is not configured yet. Add Resend and SMS Bangladesh credentials to send OTP codes.",
        );
      }
      throw new ApiError(
        "dependency_unavailable",
        "This customer has no usable contact for the configured delivery channel.",
      );
    }

    const shop = await this.findActiveShop(staff.tenantId);
    if (shop === undefined) {
      throw new ApiError(
        "conflict",
        "No active shop exists in this workspace. Ask the Owner/Admin to create a shop first.",
      );
    }

    const challengeId = this.randomUuid();
    const code = String(this.randomIntImpl(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(this.now().getTime() + OTP_TTL_SECONDS * 1000).toISOString();
    const codeHash = this.hashCode(challengeId, code);
    const destinationMasked =
      channel === "email" && email !== undefined ? maskEmail(email) : maskPhoneNumber(phone ?? "");

    try {
      await this.callRpc("chat_connect_challenge_register", {
        p_challenge_id: challengeId,
        p_organization_id: staff.tenantId,
        p_operator_member_id: memberId,
        p_customer_id: candidate.customer_id,
        p_channel: channel,
        p_destination_masked: destinationMasked,
        p_code_hash: codeHash,
        p_expires_at: expiresAt,
        p_max_attempts: OTP_MAX_ATTEMPTS,
      });
    } catch (error) {
      throw this.mapRpcError(error);
    }

    const organizationName = await this.resolveOrganizationName(staff.tenantId);
    let delivered = false;
    try {
      if (channel === "email" && email !== undefined) {
        const result = await this.emailWorkflows!.deliver({
          purpose: "connect_otp",
          recipientEmail: email,
          recipientName: candidate.display_name,
          organizationId: staff.tenantId,
          organizationMemberId: memberId,
          templateKey: "connect_otp",
          data: {
            code,
            organization_name: organizationName.slice(0, 120),
            expires_minutes: String(Math.round(OTP_TTL_SECONDS / 60)),
          },
        });
        delivered = result.status === "sent";
      } else if (channel === "sms" && phone !== undefined) {
        const result = await this.smsWorkflows!.deliver({
          purpose: "connect_otp",
          recipientPhone: phone,
          organizationId: staff.tenantId,
          templateKey: "connect_otp",
          data: { code, expires_minutes: String(Math.round(OTP_TTL_SECONDS / 60)) },
        });
        delivered = result.status === "sent";
      }
    } catch {
      delivered = false;
    }
    if (!delivered) {
      throw new ApiError(
        "dependency_unavailable",
        "OTP could not be delivered. Check email/SMS provider configuration and try again.",
      );
    }

    return {
      kind: "otp_required",
      reply: `OTP sent to ${candidate.display_name} via ${channel} (${destinationMasked}). Ask the customer for the 6-digit code and send it here.`,
      challenge: {
        id: challengeId,
        channel,
        maskedDestination: destinationMasked,
        expiresAt,
        expiresInSeconds: OTP_TTL_SECONDS,
      },
    };
  }

  private async handleOtpVerification(
    staff: StaffPrincipal,
    memberId: string,
    accessToken: string,
    challengeId: string,
    code: string,
  ): Promise<ChatReply> {
    const codeHash = this.hashCode(challengeId, code);
    let result: unknown;
    try {
      result = await this.callRpc("chat_connect_challenge_verify", {
        p_challenge_id: challengeId,
        p_operator_member_id: memberId,
        p_code_hash: codeHash,
      });
    } catch (error) {
      throw this.mapRpcError(error);
    }
    if (typeof result !== "object" || result === null || Array.isArray(result)) {
      throw new ApiError("dependency_unavailable", "OTP verification response was invalid.");
    }
    const record = result as Record<string, unknown>;
    if (record.ok === false && typeof record.error === "string") {
      throw this.mapRpcError(new ChatRpcError(record.error));
    }
    const sessionId = record.session_id;
    const customerId = record.customer_id;
    const expiresAt = record.expires_at;
    if (
      record.ok !== true ||
      typeof sessionId !== "string" ||
      !isUuid(sessionId) ||
      typeof customerId !== "string" ||
      !isUuid(customerId) ||
      typeof expiresAt !== "string"
    ) {
      throw new ApiError("dependency_unavailable", "OTP verification response was invalid.");
    }

    const contact = await this.resolveCustomerContact(customerId);
    let linkWarning = "";
    const shop = await this.findActiveShop(staff.tenantId);
    if (shop === undefined) {
      linkWarning = " No active shop was found, so the customer was not linked yet.";
    } else if (contact.email === undefined) {
      linkWarning = " Customer has no login email on file, so linking was skipped.";
    } else {
      try {
        await this.postRpcWithUserToken(
          "staff_link_customer_by_email",
          {
            p_email: contact.email,
            p_shop_id: shop.id,
            p_purposes: [...CHAT_LOGOUT_PURPOSES],
            p_local_customer_number: null,
          },
          accessToken,
        );
      } catch {
        linkWarning =
          " Customer access grant could not be refreshed automatically; check Customers page.";
      }
    }

    const expiresMs = Date.parse(expiresAt);
    const expiresInSeconds = Number.isFinite(expiresMs)
      ? Math.max(0, Math.round((expiresMs - this.now().getTime()) / 1000))
      : SESSION_TTL_SECONDS;
    return {
      kind: "connected",
      reply: `${contact.name} is connected for ${Math.round(expiresInSeconds / 60)} minutes. You can now type e.g. "apply for Computer Operator at https://example.com/apply".${linkWarning}`,
      session: {
        id: sessionId,
        customerId,
        displayName: contact.name,
        email: contact.email ?? null,
        phone: contact.phone ?? null,
        expiresAt,
        expiresInSeconds,
      },
    };
  }

  private async handleApplyCommand(
    staff: StaffPrincipal,
    memberId: string,
    sessionIdInput: unknown,
    message: string,
  ): Promise<ChatReply> {
    if (typeof sessionIdInput !== "string" || !isUuid(sessionIdInput)) {
      return {
        kind: "info",
        reply:
          "Connect a customer first: type `connect customer <email or phone>` and verify the OTP. Then send your apply command.",
      };
    }
    const session = await this.requireActiveSession(staff, memberId, sessionIdInput);
    const urlMatch = URL_PATTERN.exec(message);
    if (urlMatch === null) {
      return {
        kind: "info",
        reply: "Please include the application page URL starting with https://",
      };
    }
    const url = urlMatch[0].replace(/[.,;:!?)]+$/, "");
    const beforeUrl = message
      .slice(0, urlMatch.index)
      .replace(/\s+at\s*$/i, "")
      .trim();
    const programMatch = /apply\s+for\s+(.+)$/i.exec(beforeUrl);
    const program = programMatch?.[1]?.trim();
    if (program === undefined || program.length === 0) {
      return {
        kind: "info",
        reply: "Tell me the role/program: e.g. `apply for Computer Operator at https://...`",
      };
    }
    const deadlineMatch = /\bby\s+(\d{4}-\d{2}-\d{2})\b/i.exec(message);
    const deadline =
      deadlineMatch?.[1] ?? localDate(new Date(this.now().getTime() + 14 * 86_400_000));
    const contact = await this.resolveCustomerContact(session.customer_id);
    let hostname = "Application Site";
    try {
      hostname = new URL(url).hostname;
    } catch {
      // URL_PATTERN already restricts to https://; fall through to default label.
    }
    const instruction =
      `Apply for ${contact.name} to ${program.replace(/\s+/g, " ")} at ${hostname} by ${deadline} ${url}`.slice(
        0,
        2000,
      );
    if (this.orchestrator === undefined) {
      throw new ApiError("dependency_unavailable", "Autopilot service is not configured.");
    }
    let created;
    try {
      created = await this.orchestrator.createJob(staff, {
        customerId: session.customer_id,
        instruction,
        idempotencyKey: `chat-${this.randomUuid()}`,
        maxAttempts: 5,
        costBudgetCents: 500,
      });
    } catch {
      throw new ApiError(
        "conflict",
        "Autopilot could not create the job. Check that the customer is linked, assigned and has granted consents.",
      );
    }
    let job = created.job;
    try {
      const advanced = await this.orchestrator.advanceJob(staff, job.id);
      job = advanced;
    } catch {
      // Job still exists in its current state; operator can open Autopilot to continue.
    }
    const title = `Apply for ${program}`;
    return await this.buildJobReply(staff, job, title, contact.name, true);
  }

  private async buildJobReply(
    staff: StaffPrincipal,
    job: AutomationJob,
    title: string,
    customerName: string,
    justCreated: boolean,
  ): Promise<ChatReply> {
    let documentRequest: NonNullable<NonNullable<ChatReply["job"]>["documentRequest"]> | undefined;
    if (
      job.status === "awaiting_documents" &&
      job.documentRequestId !== null &&
      this.documentRequests !== undefined
    ) {
      try {
        const issued = await this.documentRequests.issueUploadToken(staff, job.documentRequestId, {
          ttlSeconds: 1800,
          maxUses: 5,
        });
        documentRequest = {
          requestId: issued.requestId,
          url: issued.url,
          expiresAt: issued.expiresAt,
        };
      } catch {
        documentRequest = undefined;
      }
    }
    const statusLabel = job.status.replace(/_/g, " ");
    const reply = justCreated
      ? `Started application for ${customerName}: ${title.replace(/^Apply for /, "")}. Job status: ${statusLabel}.${documentRequest === undefined ? "" : " The customer must upload the missing document using the QR/link below; type 'status' after upload."}`
      : documentRequest === undefined
        ? `Job status: ${statusLabel}.${job.status === "awaiting_documents" ? " Waiting for the customer to upload the requested document." : ""}`
        : `Job status: ${statusLabel}. Missing document — share the QR/link below with the customer, then type \`status\` again.`;
    return {
      kind: "job_created",
      reply,
      job: {
        id: job.id,
        applicationId: job.applicationId,
        title,
        status: job.status,
        instruction: job.instructionText,
        canAdvance:
          (AUTOMATION_ACTIVE_STATUSES as readonly string[]).includes(job.status) ||
          job.status === "awaiting_clarification",
        canApprove: job.status === "awaiting_approval",
        ...(documentRequest === undefined ? {} : { documentRequest }),
      },
    };
  }

  private async requireActiveSession(
    staff: StaffPrincipal,
    memberId: string,
    sessionId: string,
  ): Promise<ChatSessionRow> {
    let rows: ChatSessionRow[];
    try {
      rows = await this.client.json<ChatSessionRow[]>(
        `/rest/v1/operator_customer_sessions?${new URLSearchParams({
          id: `eq.${sessionId}`,
          organization_id: `eq.${staff.tenantId}`,
          operator_member_id: `eq.${memberId}`,
          select: "id,customer_id,status,expires_at",
          limit: "1",
        }).toString()}`,
      );
    } catch {
      throw new ApiError("dependency_unavailable", "Customer session lookup failed.");
    }
    const row = rows[0];
    if (
      row === undefined ||
      row.status !== "active" ||
      Date.parse(row.expires_at) <= this.now().getTime()
    ) {
      if (row !== undefined && row.status === "active") {
        try {
          await this.client.request(
            `/rest/v1/operator_customer_sessions?id=eq.${encodeURIComponent(row.id)}`,
            {
              method: "PATCH",
              headers: { Prefer: "return=minimal", "Content-Type": "application/json" },
              body: JSON.stringify({ status: "expired", ended_at: this.now().toISOString() }),
            },
          );
        } catch {
          // best effort
        }
      }
      throw new ApiError(
        "conflict",
        "Your 30-minute customer connection has expired. Connect the customer again with OTP.",
      );
    }
    return row;
  }

  private async findActiveShop(organizationId: string): Promise<{ id: string } | undefined> {
    try {
      const rows = await this.client.json<Array<{ id?: unknown }>>(
        `/rest/v1/shops?organization_id=eq.${encodeURIComponent(
          organizationId,
        )}&status=eq.active&select=id&order=created_at.asc&limit=1`,
      );
      const id = rows[0]?.id;
      return typeof id === "string" && isUuid(id) ? { id } : undefined;
    } catch {
      return undefined;
    }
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
      // ignore
    }
    return "your organization";
  }

  private async resolveCustomerContact(customerId: string): Promise<{
    name: string;
    email?: string;
    phone?: string;
  }> {
    let email: string | undefined;
    let metadataName: string | undefined;
    try {
      const identities = await this.client.json<Array<{ auth_user_id?: unknown }>>(
        `/rest/v1/customer_auth_identities?customer_id=eq.${encodeURIComponent(
          customerId,
        )}&select=auth_user_id&limit=1`,
      );
      const authUserId = identities[0]?.auth_user_id;
      if (typeof authUserId === "string" && isUuid(authUserId)) {
        try {
          const raw = await this.client.json<unknown>(
            `/auth/v1/admin/users/${encodeURIComponent(authUserId)}`,
          );
          if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
            const record = raw as Record<string, unknown>;
            if (typeof record.email === "string" && record.email.trim().length > 0) {
              email = record.email.trim().toLowerCase();
            }
            const meta = record.user_metadata;
            if (typeof meta === "object" && meta !== null && !Array.isArray(meta)) {
              const name = (meta as Record<string, unknown>).full_name;
              if (typeof name === "string" && name.trim().length > 0) metadataName = name.trim();
            }
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }

    let profileName: string | undefined;
    let phone: string | undefined;
    try {
      const versions = await this.client.json<Array<{ id?: unknown }>>(
        `/rest/v1/customer_profile_versions?customer_id=eq.${encodeURIComponent(
          customerId,
        )}&select=id&order=version.desc&limit=1`,
      );
      const versionId = versions[0]?.id;
      if (typeof versionId === "string") {
        const fields = await this.client.json<
          Array<{ field_name?: unknown; field_value?: unknown; status?: unknown }>
        >(
          `/rest/v1/customer_profile_fields?profile_version_id=eq.${encodeURIComponent(
            versionId,
          )}&select=field_name,field_value,status&order=created_at.desc`,
        );
        for (const field of fields) {
          if (field.status === "rejected" || field.status === "superseded") continue;
          if (typeof field.field_value !== "string") continue;
          const value = field.field_value.trim();
          if (value.length === 0) continue;
          if (field.field_name === "phone" && phone === undefined) phone = value;
          if (
            profileName === undefined &&
            typeof field.field_name === "string" &&
            ["full_name", "legal_name", "display_name"].includes(field.field_name)
          ) {
            profileName = value;
          }
        }
      }
    } catch {
      // ignore
    }
    if (phone !== undefined) {
      try {
        phone = normalizePhoneNumber(phone);
      } catch {
        phone = undefined;
      }
    }
    return {
      name: profileName ?? metadataName ?? "Customer",
      ...(email === undefined ? {} : { email }),
      ...(phone === undefined ? {} : { phone }),
    };
  }

  private hashCode(challengeId: string, code: string): string {
    return createHmac("sha256", this.codeSecret)
      .update(`chat_connect:${challengeId}:${code}`)
      .digest("hex");
  }

  private mapRpcError(error: unknown): ApiError {
    if (error instanceof ApiError) return error;
    const code = error instanceof ChatRpcError ? error.code.toLowerCase() : "";
    if (code.includes("otp_resend_too_soon")) {
      return new ApiError("rate_limited", "Please wait a moment before sending another OTP.");
    }
    if (code.includes("otp_rate_limited")) {
      return new ApiError("rate_limited", "Too many OTP requests. Try again later.");
    }
    if (code.includes("otp_expired")) {
      return new ApiError("validation_error", "The OTP has expired. Connect the customer again.");
    }
    if (code.includes("otp_locked")) {
      return new ApiError("rate_limited", "Too many incorrect attempts. Send a new OTP.");
    }
    if (code.includes("otp_already_used")) {
      return new ApiError("conflict", "This OTP was already used. Send a new OTP.");
    }
    if (code.includes("otp_invalid")) {
      return new ApiError(
        "validation_error",
        "The OTP is incorrect. Check the 6-digit code and try again.",
      );
    }
    if (code.includes("chat_operator_not_permitted")) {
      return new ApiError("forbidden", "Only Owners, Admins and Operators can use this chat.");
    }
    if (code.includes("customer_not_found")) {
      return new ApiError("not_found", "Customer account was not found.");
    }
    if (code.includes("customer_not_active") || code.includes("customer_deletion_pending")) {
      return new ApiError("conflict", "Customer account is not active.");
    }
    return new ApiError("dependency_unavailable", "Chat service is unavailable. Please try again.");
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
      throw new ChatRpcError("dependency_unavailable");
    }
    const text = await response.text();
    if (!response.ok) {
      throw new ChatRpcError(parseErrorMessage(text));
    }
    if (text.trim().length === 0) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ChatRpcError("invalid_response");
    }
  }

  private async postRpcWithUserToken(
    path: string,
    body: Record<string, unknown>,
    accessToken: string,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/rest/v1/rpc/${path}`, {
        method: "POST",
        headers: {
          apikey: this.serviceRoleKey,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ApiError("dependency_unavailable", "Chat service is unavailable.");
    }
    const text = await response.text();
    if (!response.ok) {
      throw new ApiError("dependency_unavailable", parseErrorMessage(text));
    }
    if (text.trim().length === 0) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ApiError("dependency_unavailable", "Chat service response was invalid.");
    }
  }
}

class ChatRpcError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "ChatRpcError";
    this.code = code;
  }
}

function requireChatStaff(principal: Principal | null): StaffPrincipal {
  const staff = requireStaff(principal);
  if (staff.role !== "owner" && staff.role !== "admin" && staff.role !== "operator") {
    throw new ApiError("forbidden", "Only Owners, Admins and Operators can use staff chat.");
  }
  return staff;
}

function requireMemberId(staff: StaffPrincipal): string {
  if (staff.memberId === undefined || !isUuid(staff.memberId)) {
    throw new ApiError("forbidden", "Staff member context is missing.");
  }
  return staff.memberId;
}

export function loadStaffChatService(
  env: Record<string, string | undefined>,
  deps: {
    emailWorkflows?: EmailWorkflowService;
    smsWorkflows?: SmsWorkflowService;
    orchestrator?: AutomationOrchestratorService;
    documentRequests?: DocumentRequestService;
    authEmails?: AuthEmailWorkflowService;
    aiProvider?: OpenRouterProvider;
  },
): StaffChatService | undefined {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (url.length === 0 || serviceRoleKey.length === 0) return undefined;
  const appBaseUrl = env.APP_PUBLIC_URL?.trim();
  const rateMaxRaw = env.CHAT_RATE_LIMIT_MAX?.trim();
  const rateMax = rateMaxRaw === undefined || rateMaxRaw.length === 0 ? 30 : Number(rateMaxRaw);
  if (!Number.isInteger(rateMax) || rateMax < 1 || rateMax > 500) {
    throw new Error("CHAT_RATE_LIMIT_MAX must be an integer between 1 and 500.");
  }
  const rateWindowRaw = env.CHAT_RATE_LIMIT_WINDOW_SECONDS?.trim();
  const rateWindowSeconds =
    rateWindowRaw === undefined || rateWindowRaw.length === 0 ? 60 : Number(rateWindowRaw);
  if (!Number.isInteger(rateWindowSeconds) || rateWindowSeconds < 10 || rateWindowSeconds > 3600) {
    throw new Error("CHAT_RATE_LIMIT_WINDOW_SECONDS must be an integer between 10 and 3600.");
  }
  return new StaffChatService({
    supabase: {
      url,
      serviceRoleKey,
    },
    ...(deps.emailWorkflows === undefined ? {} : { emailWorkflows: deps.emailWorkflows }),
    ...(deps.smsWorkflows === undefined ? {} : { smsWorkflows: deps.smsWorkflows }),
    ...(deps.orchestrator === undefined ? {} : { orchestrator: deps.orchestrator }),
    ...(deps.documentRequests === undefined ? {} : { documentRequests: deps.documentRequests }),
    ...(deps.authEmails === undefined ? {} : { authEmails: deps.authEmails }),
    ...(deps.aiProvider === undefined ? {} : { aiProvider: deps.aiProvider }),
    ...(appBaseUrl === undefined || appBaseUrl.length === 0 ? {} : { appBaseUrl }),
    codeSecret: env.OTP_HASH_SECRET?.trim() || serviceRoleKey,
    rateLimitMax: rateMax,
    rateLimitWindowMs: rateWindowSeconds * 1000,
  });
}
