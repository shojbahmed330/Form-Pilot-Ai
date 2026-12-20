import { normalizeDate } from "./ai.js";

export const AUTOMATION_JOB_STATUSES = [
  "instruction_received",
  "planning",
  "awaiting_clarification",
  "site_discovery",
  "requirements_discovered",
  "gap_analysis",
  "awaiting_documents",
  "documents_uploading",
  "documents_validating",
  "documents_scan_pending",
  "documents_ready",
  "filling",
  "ai_processing",
  "awaiting_human_handoff",
  "ready_for_submission",
  "awaiting_approval",
  "submitting",
  "submitted",
  "needs_review",
  "failed",
  "paused",
  "cancelled",
] as const;
export type AutomationJobStatus = (typeof AUTOMATION_JOB_STATUSES)[number];

export const AUTOMATION_JOB_STAGE_NAMES = [
  "instruction",
  "planning",
  "site_discovery",
  "requirements",
  "gap_analysis",
  "document_request",
  "documents",
  "filling",
  "human_handoff",
  "snapshot",
  "approval",
  "submission",
  "evidence",
] as const;
export type AutomationJobStageName = (typeof AUTOMATION_JOB_STAGE_NAMES)[number];

export const AUTOMATION_TERMINAL_STATUSES = ["submitted", "failed", "cancelled"] as const;

export const AUTOMATION_WAITING_STATUSES = [
  "awaiting_clarification",
  "awaiting_documents",
  "ai_processing",
  "awaiting_human_handoff",
  "awaiting_approval",
  "needs_review",
  "paused",
] as const;

const WAITING_SET = new Set<string>(AUTOMATION_WAITING_STATUSES);
const TERMINAL_SET = new Set<string>(AUTOMATION_TERMINAL_STATUSES);

export const AUTOMATION_ACTIVE_STATUSES: readonly AutomationJobStatus[] =
  AUTOMATION_JOB_STATUSES.filter((status) => !WAITING_SET.has(status) && !TERMINAL_SET.has(status));

const AUTOMATION_TRANSITIONS: Record<AutomationJobStatus, readonly AutomationJobStatus[]> = {
  instruction_received: ["planning", "awaiting_clarification", "paused", "failed", "cancelled"],
  planning: ["site_discovery", "awaiting_clarification", "paused", "failed", "cancelled"],
  awaiting_clarification: ["planning", "paused", "failed", "cancelled"],
  site_discovery: [
    "requirements_discovered",
    "awaiting_human_handoff",
    "paused",
    "failed",
    "cancelled",
  ],
  requirements_discovered: ["gap_analysis", "paused", "failed", "cancelled"],
  gap_analysis: [
    "awaiting_documents",
    "documents_ready",
    "filling",
    "awaiting_clarification",
    "paused",
    "failed",
    "cancelled",
  ],
  awaiting_documents: ["documents_uploading", "documents_ready", "paused", "failed", "cancelled"],
  documents_uploading: ["documents_validating", "paused", "failed", "cancelled"],
  documents_validating: [
    "documents_scan_pending",
    "documents_ready",
    "paused",
    "failed",
    "cancelled",
  ],
  documents_scan_pending: ["documents_ready", "paused", "failed", "cancelled"],
  documents_ready: ["gap_analysis", "filling", "paused", "failed", "cancelled"],
  filling: [
    "ai_processing",
    "ready_for_submission",
    "awaiting_clarification",
    "awaiting_human_handoff",
    "paused",
    "failed",
    "cancelled",
  ],
  ai_processing: [
    "ready_for_submission",
    "awaiting_clarification",
    "filling",
    "paused",
    "failed",
    "cancelled",
  ],
  awaiting_human_handoff: ["filling", "ready_for_submission", "paused", "failed", "cancelled"],
  ready_for_submission: [
    "awaiting_approval",
    "submitting",
    "needs_review",
    "paused",
    "failed",
    "cancelled",
  ],
  awaiting_approval: ["submitting", "ready_for_submission", "failed", "cancelled"],
  submitting: ["submitted", "needs_review", "failed"],
  submitted: [],
  needs_review: ["planning", "submitting", "cancelled", "failed"],
  failed: ["planning", "cancelled"],
  paused: [
    "instruction_received",
    "planning",
    "awaiting_clarification",
    "site_discovery",
    "requirements_discovered",
    "gap_analysis",
    "awaiting_documents",
    "documents_uploading",
    "documents_validating",
    "documents_scan_pending",
    "documents_ready",
    "filling",
    "ai_processing",
    "awaiting_human_handoff",
    "ready_for_submission",
    "awaiting_approval",
  ],
  cancelled: [],
};

export function canTransitionAutomationJob(
  from: AutomationJobStatus,
  to: AutomationJobStatus,
): boolean {
  return AUTOMATION_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertAutomationJobTransition(
  from: AutomationJobStatus,
  to: AutomationJobStatus,
): void {
  if (!canTransitionAutomationJob(from, to)) {
    throw new Error(`Invalid automation job transition from ${from} to ${to}.`);
  }
}

export const AUTOMATION_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$/;

export function validateAutomationIdempotencyKey(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Automation idempotency key is required.");
  }

  const key = value.trim();

  if (!AUTOMATION_IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new Error(
      "Automation idempotency key must be 8-120 letters, digits, dots, colons, underscores, or hyphens.",
    );
  }

  return key;
}

export type OperatorInstructionDraft = {
  instructionText: string;
  customerName?: string;
  institutionName?: string;
  programName?: string;
  deadline?: string;
  siteUrl?: string;
  clarificationQuestions: string[];
  readyForPlanning: boolean;
};

function optionalString(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const SITE_URL_PATTERN = /\bhttps:\/\/[^\s"'<>]+/i;
const DEADLINE_PATTERN =
  /\b(?:by|before|deadline(?:\s+is|\s*:)?)\s+([A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{4}-\d{2}-\d{2})/i;

export function parseOperatorInstruction(input: unknown): OperatorInstructionDraft {
  if (typeof input !== "string") {
    throw new Error("Operator instruction is required.");
  }

  const instructionText = input.replace(/\s+/g, " ").trim();

  if (instructionText.length === 0 || instructionText.length > 2_000) {
    throw new Error("Operator instruction must be between 1 and 2000 characters.");
  }

  let siteUrl: string | undefined;

  const rawUrlMatch = SITE_URL_PATTERN.exec(instructionText);
  if (rawUrlMatch !== null) {
    const cleaned = (rawUrlMatch[0] ?? "").replace(/[.,;:!?)]+$/, "");

    try {
      const parsedUrl = new URL(cleaned);
      if (parsedUrl.protocol === "https:" && parsedUrl.hostname.length > 0) {
        siteUrl = parsedUrl.toString();
      }
    } catch {
      siteUrl = undefined;
    }
  }

  const withoutUrl =
    rawUrlMatch === null ? instructionText : instructionText.replace(rawUrlMatch[0], " ");

  const customerMatch =
    /\b(?:apply|submit|file)\s+for\s+([^,.;]+?)(?=\s+(?:to|at)\s+|[,.;]|$)/i.exec(withoutUrl);
  const customerName = optionalString(customerMatch?.[1]);

  const programInstitutionMatch =
    /\bto\s+(.+?)\s+at\s+(.+?)(?=\s+(?:by|before|for|with|deadline)\b|[,.;]|$)/i.exec(withoutUrl);
  const programName = optionalString(programInstitutionMatch?.[1]);
  const institutionName = optionalString(programInstitutionMatch?.[2]);

  let deadline: string | undefined;
  const deadlineMatch = DEADLINE_PATTERN.exec(withoutUrl);

  if (deadlineMatch?.[1] !== undefined) {
    const normalized = normalizeDate(deadlineMatch[1]);

    if (normalized.ok) {
      deadline = normalized.value;
    }
  }

  const clarificationQuestions: string[] = [];

  if (customerName === undefined) {
    clarificationQuestions.push("Who is the customer (customer name)?");
  }
  if (institutionName === undefined) {
    clarificationQuestions.push("Which institution or destination site is the application for?");
  }
  if (programName === undefined) {
    clarificationQuestions.push("Which program, position, or post should be applied for?");
  }
  if (deadline === undefined) {
    clarificationQuestions.push("What is the application deadline (YYYY-MM-DD)?");
  }

  const draft: OperatorInstructionDraft = {
    instructionText,
    clarificationQuestions,
    readyForPlanning: clarificationQuestions.length === 0,
  };

  if (customerName !== undefined) {
    draft.customerName = customerName;
  }
  if (institutionName !== undefined) {
    draft.institutionName = institutionName;
  }
  if (programName !== undefined) {
    draft.programName = programName;
  }
  if (deadline !== undefined) {
    draft.deadline = deadline;
  }
  if (siteUrl !== undefined) {
    draft.siteUrl = siteUrl;
  }

  return draft;
}
