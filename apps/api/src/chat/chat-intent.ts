export type ChatIntentHistoryItem = { role: string; content: string };

export type ChatIntentPromptInput = {
  staffRole: string;
  organizationName?: string;
  organizationSlug?: string;
  history: ChatIntentHistoryItem[];
  message: string;
};

export type ParsedChatIntent = {
  intent: string;
  confidence: number;
  parsed: Record<string, unknown>;
};

export function buildChatIntentPrompt(input: ChatIntentPromptInput): string {
  const historyText = input.history
    .slice(-6)
    .map((item) => `${item.role === "user" ? "User" : "Assistant"}: ${item.content.slice(0, 300)}`)
    .join("\n");
  return [
    "You are an intent router for the FormPilot staff chat. Interpret the user's message (English, Banglish, or Bengali) and return ONLY one JSON object, no markdown.",
    'JSON shape: {"intent":"...","confidence":0.0,"reply":"","clarification":"","name":"","slug":"","shopName":"","invitationsEnabled":null,"maxExpiryDays":null,"auditRetentionDays":null,"member":"","email":"","role":"","query":"","reason":"","identifier":"","instruction":""}',
    "Allowed intents: help, show_settings, update_org (name, slug), update_security (invitationsEnabled boolean, maxExpiryDays 1-30, auditRetentionDays 30-3650), list_shops, create_shop (name), list_staff, invite_staff (email, role owner|admin|operator), change_role (member, role owner|admin|operator), remove_staff (member), create_workspace (name, slug, shopName), connect_customer (identifier email/phone), apply (instruction with the application URL; role/program optional), status, advance, approve, site_check (query), site_request (query, reason), site_approve (query, reason), disconnect, cancel_otp, unknown (reply).",
    "Site approval rules: when a Platform Super Admin says something like 'Please approve this site for apply www.example.com', 'ei site approve koro example.com' or 'approve this website <url>', use intent=site_approve with query set to the exact URL/domain the user gave. Approving a site covers all paths under that hostname. Never invent a URL/domain.",
    "Rules: extract exact values from the user's message; never invent an email, URL, role, or setting value. Set confidence 0..1 for how sure you are. If the request is ambiguous, incomplete, or could mean multiple actions, use intent=unknown with confidence low and put a short clarifying question in reply/clarification in the same language. Never claim an action was performed. Approval commands must map to site_approve only when a website is mentioned; explicit job submission requests (approve/submit the application, advance the job, disconnect the customer) map to approve/advance/disconnect even if context is not included — the server checks whether a job/session exists. Permissions are enforced server-side. Use recent conversation context to resolve follow-ups (e.g. 'set it to 14' after discussing invitation expiry).",
    historyText.length === 0
      ? "Recent conversation: (none)"
      : `Recent conversation:\n${historyText}`,
    `Context: staff role=${input.staffRole}; organization=${input.organizationName ?? "unknown"}; slug=${input.organizationSlug ?? "unknown"}.`,
    `User message: ${input.message}`,
  ].join("\n");
}

export function parseLooseJson(output: unknown): Record<string, unknown> | null {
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

export function parseChatIntentOutput(output: unknown): ParsedChatIntent | null {
  const parsed = parseLooseJson(output);
  if (parsed === null || typeof parsed.intent !== "string") return null;
  const intent = parsed.intent.trim();
  if (intent.length === 0) return null;
  const confidence =
    typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
      ? parsed.confidence
      : 0.9;
  return { intent, confidence, parsed };
}
