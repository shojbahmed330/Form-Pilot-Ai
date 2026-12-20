import type { AuthResult } from "./context";

type ApiBaseStatus = {
  baseUrl: string;
  liveDeliveryEnabled: boolean;
};

let cachedStatus: Promise<ApiBaseStatus | null> | null = null;

export function resetEmailAuthApiCache(): void {
  cachedStatus = null;
}

function readApiBaseUrl(): string | null {
  const raw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (raw.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))
  ) {
    return null;
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function loadEmailApiStatus(): Promise<ApiBaseStatus | null> {
  const baseUrl = readApiBaseUrl();
  if (baseUrl === null) return null;
  if (cachedStatus === null) {
    cachedStatus = (async () => {
      try {
        const response = await fetch(`${baseUrl}/v1/notifications/email/status`, {
          method: "GET",
          headers: { Accept: "application/json" },
        });
        if (!response.ok) return null;
        const body = (await response.json()) as Record<string, unknown> | null;
        if (body === null || body.liveDeliveryEnabled !== true) return null;
        return { baseUrl, liveDeliveryEnabled: true };
      } catch {
        return null;
      }
    })();
  }
  return cachedStatus;
}

async function postJson(
  url: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { status: 0, body: null };
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  return {
    status: response.status,
    body:
      typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null,
  };
}

/**
 * Uses the backend Resend-backed registration workflow only when the API
 * reports live email delivery configured and domain-verified. Otherwise
 * returns null so AuthProvider keeps the existing Supabase Auth flow.
 */
export async function signUpViaEmailApi(input: {
  email: string;
  password: string;
  fullName: string;
}): Promise<AuthResult | null> {
  const status = await loadEmailApiStatus();
  if (status === null) return null;
  const result = await postJson(`${status.baseUrl}/v1/auth/register`, input);
  if (result.status === 201 && result.body?.ok === true) {
    return {
      message: "Check your inbox to confirm your email address, then sign in.",
      needsConfirmation: true,
    };
  }
  if (result.status === 409) {
    return { error: "An account with this email already exists." };
  }
  if (result.status === 429) {
    return { error: "Too many attempts. Please wait and try again." };
  }
  if (result.status === 400) {
    return { error: "Check your registration details and try again." };
  }
  return { error: "We couldn't create your account right now. Please try again." };
}

export async function resetPasswordViaEmailApi(email: string): Promise<AuthResult | null> {
  const status = await loadEmailApiStatus();
  if (status === null) return null;
  const result = await postJson(`${status.baseUrl}/v1/auth/password-reset`, { email });
  if (result.status === 200 && result.body?.ok === true) {
    return {
      message:
        "If an account exists for this email, a password reset link has been sent. Please check your inbox.",
    };
  }
  if (result.status === 429) {
    return { error: "Too many attempts. Please wait and try again." };
  }
  return { error: "We couldn't request a password reset right now. Please try again." };
}
