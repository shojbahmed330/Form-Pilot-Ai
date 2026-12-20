import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: { getSession: mocks.getSession },
  },
}));

import { PortalDataError } from "./api";
import { requestRelayTicket as requestRelayTicketFromHandoffApi } from "./handoff-api";

const handoffId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";
const ticket = "a".repeat(43);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VITE_API_BASE_URL", "https://api.formpilot.test");
  mocks.getSession.mockResolvedValue({
    data: { session: { access_token: "synthetic-access-token" } },
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("customer relay ticket request", () => {
  it("requests a relay ticket through the authenticated API and parses it", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          handoffId,
          sessionId,
          ticket,
          wsUrl: `wss://relay.formpilot.test/v1/relay/${sessionId}`,
          expiresAt: "2026-12-20T10:02:00.000Z",
          sessionExpiresAt: "2026-12-20T10:15:00.000Z",
          mode: "remote_handoff",
        },
        201,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestRelayTicketFromHandoffApi(handoffId);

    expect(result).toMatchObject({ handoffId, sessionId, ticket, mode: "remote_handoff" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.formpilot.test/v1/handoffs/${handoffId}/relay-ticket`);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer synthetic-access-token",
    );
  });

  it("surfaces safe errors for inactive sessions and missing API config", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "conflict" } }, 409)),
    );
    await expect(requestRelayTicketFromHandoffApi(handoffId)).rejects.toThrow(
      /not active or has expired/i,
    );

    vi.stubEnv("VITE_API_BASE_URL", "");
    await expect(requestRelayTicketFromHandoffApi(handoffId)).rejects.toBeInstanceOf(
      PortalDataError,
    );
  });
});
