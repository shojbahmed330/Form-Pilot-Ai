export class InviteOnboardingError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "InviteOnboardingError";
    this.status = status;
  }
}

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
};

function readApiBaseUrl(): string {
  const raw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (raw.length === 0) {
    throw new InviteOnboardingError("Backend API is not configured for this environment.", 0);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new InviteOnboardingError("Backend API is not configured for this environment.", 0);
  }
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))
  ) {
    throw new InviteOnboardingError("Backend API is not configured for this environment.", 0);
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function postInviteApi(
  path: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const baseUrl = readApiBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new InviteOnboardingError(
      "We could not reach the invitation service. Check your connection and try again.",
      0,
    );
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const record =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  if (!response.ok) {
    const errorRecord =
      record !== null &&
      typeof record.error === "object" &&
      record.error !== null &&
      !Array.isArray(record.error)
        ? (record.error as Record<string, unknown>)
        : null;
    const message =
      typeof errorRecord?.message === "string" && errorRecord.message.trim().length > 0
        ? errorRecord.message
        : response.status === 409
          ? "This invitation can no longer be used with a new account."
          : "The invitation request could not be completed.";
    throw new InviteOnboardingError(message, response.status);
  }
  if (record === null) {
    throw new InviteOnboardingError("The invitation response was invalid.", response.status);
  }
  return record;
}

export async function inspectStaffInvitation(token: string): Promise<InvitationInspection> {
  const record = await postInviteApi("/v1/staff/invitations/inspect", { token });
  const invitation =
    typeof record.invitation === "object" &&
    record.invitation !== null &&
    !Array.isArray(record.invitation)
      ? (record.invitation as Record<string, unknown>)
      : null;
  if (
    invitation === null ||
    typeof invitation.email !== "string" ||
    typeof invitation.role !== "string" ||
    typeof invitation.organizationName !== "string" ||
    typeof invitation.expiresAt !== "string"
  ) {
    throw new InviteOnboardingError("The invitation response was invalid.", 200);
  }
  return {
    email: invitation.email,
    role: invitation.role,
    organizationName: invitation.organizationName,
    expiresAt: invitation.expiresAt,
  };
}

export async function acceptStaffInvitationWithNewAccount(input: {
  token: string;
  fullName: string;
  password: string;
}): Promise<AcceptedInvitation> {
  const record = await postInviteApi("/v1/staff/invitations/accept", input);
  if (
    record.ok !== true ||
    typeof record.email !== "string" ||
    typeof record.organizationId !== "string" ||
    typeof record.organizationName !== "string" ||
    typeof record.role !== "string"
  ) {
    throw new InviteOnboardingError("The invitation response was invalid.", 200);
  }
  return {
    email: record.email,
    organizationId: record.organizationId,
    organizationName: record.organizationName,
    role: record.role,
  };
}
