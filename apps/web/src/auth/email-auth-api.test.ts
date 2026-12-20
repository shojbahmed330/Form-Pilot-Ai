import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetEmailAuthApiCache,
  resetPasswordViaEmailApi,
  signUpViaEmailApi,
} from "./email-auth-api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("email auth API adapter", () => {
  beforeEach(() => {
    resetEmailAuthApiCache();
    vi.stubEnv("VITE_API_BASE_URL", "https://api.formpilot.test");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetEmailAuthApiCache();
  });

  it("returns null so Supabase Auth remains usable when live email delivery is disabled", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return jsonResponse({
        liveDeliveryEnabled: false,
        domainVerified: false,
        provider: null,
        providerConfigured: false,
        providerEnabled: false,
        fromDomain: null,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      signUpViaEmailApi({
        email: "customer@example.test",
        password: "Synthetic-Password-123",
        fullName: "Synthetic Customer",
      }),
    ).resolves.toBeNull();
    await expect(resetPasswordViaEmailApi("customer@example.test")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestedUrls).toEqual(["https://api.formpilot.test/v1/notifications/email/status"]);
  });

  it("uses backend registration and password recovery when email delivery is live", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, ...(init === undefined ? {} : { init }) });
      if (url.endsWith("/v1/notifications/email/status")) {
        return jsonResponse({ liveDeliveryEnabled: true, domainVerified: true });
      }
      if (url.endsWith("/v1/auth/register")) {
        return jsonResponse({ ok: true, status: "sent" }, 201);
      }
      if (url.endsWith("/v1/auth/password-reset")) {
        return jsonResponse({ ok: true });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      signUpViaEmailApi({
        email: "customer@example.test",
        password: "Synthetic-Password-123",
        fullName: "Synthetic Customer",
      }),
    ).resolves.toEqual({
      message: "Check your inbox to confirm your email address, then sign in.",
      needsConfirmation: true,
    });
    await expect(resetPasswordViaEmailApi("customer@example.test")).resolves.toEqual({
      message:
        "If an account exists for this email, a password reset link has been sent. Please check your inbox.",
    });

    const registerCall = requests.find((call) => call.url.endsWith("/v1/auth/register"));
    expect(registerCall?.init).toMatchObject({ method: "POST" });
    expect(JSON.parse(String(registerCall?.init?.body))).toEqual({
      email: "customer@example.test",
      password: "Synthetic-Password-123",
      fullName: "Synthetic Customer",
    });
  });

  it("maps conflict and rate-limit responses to safe user messages", async () => {
    let registerStatus = 409;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/notifications/email/status")) {
        return jsonResponse({ liveDeliveryEnabled: true });
      }
      if (url.endsWith("/v1/auth/register")) {
        return jsonResponse({ ok: false }, registerStatus);
      }
      return jsonResponse({ ok: true }, 429);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      signUpViaEmailApi({
        email: "customer@example.test",
        password: "Synthetic-Password-123",
        fullName: "Synthetic Customer",
      }),
    ).resolves.toEqual({ error: "An account with this email already exists." });

    registerStatus = 429;
    await expect(
      signUpViaEmailApi({
        email: "customer@example.test",
        password: "Synthetic-Password-123",
        fullName: "Synthetic Customer",
      }),
    ).resolves.toEqual({ error: "Too many attempts. Please wait and try again." });
    await expect(resetPasswordViaEmailApi("customer@example.test")).resolves.toEqual({
      error: "Too many attempts. Please wait and try again.",
    });
  });
});
