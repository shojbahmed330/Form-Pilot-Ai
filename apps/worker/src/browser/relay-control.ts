import type { RelaySessionGrant } from "./relay-gateway.js";

export type RelayControlClientOptions = {
  baseUrl: string;
  workerApiToken: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export type CreatedRelaySession = {
  sessionId: string;
  handoffId: string;
  status: string;
  mode: "assisted_kiosk" | "remote_handoff";
  expiresAt: string;
};

export type RelayControlClient = {
  createSession(input: {
    jobId: string;
    jobToken: string;
    handoffId: string;
    ttlSeconds?: number;
  }): Promise<CreatedRelaySession>;
  verifyTicket(input: { sessionId: string; ticket: string }): Promise<RelaySessionGrant>;
  revokeSession(sessionId: string, reason: string): Promise<void>;
  sessionStatus(sessionId: string): Promise<{ active: boolean; status: string }>;
  expireDue(): Promise<number>;
};

export class RelayControlError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message = "Relay control request failed.") {
    super(message);
    this.name = "RelayControlError";
    this.code = code;
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createHttpRelayControlClient(
  options: RelayControlClientOptions,
): RelayControlClient {
  if (options.workerApiToken.length < 32 || /\s/.test(options.workerApiToken)) {
    throw new Error("Worker API token is invalid.");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  const request = async (
    path: string,
    init: RequestInit = {},
    jobToken?: string,
  ): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${options.workerApiToken}`);
    headers.set("accept", "application/json");
    if (init.body !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    if (jobToken !== undefined) headers.set("x-worker-job-token", jobToken);
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new RelayControlError("relay_api_unavailable", 0, "Relay API is unavailable.");
    }
    if (!response.ok) {
      throw new RelayControlError(
        `relay_api_http_${response.status}`,
        response.status,
        "Relay API rejected the request.",
      );
    }
    return response;
  };

  const requestJson = async <T>(
    path: string,
    init: RequestInit = {},
    jobToken?: string,
  ): Promise<T> => {
    const response = await request(path, init, jobToken);
    try {
      return (await response.json()) as T;
    } catch {
      throw new RelayControlError(
        "relay_api_invalid_response",
        0,
        "Relay API returned invalid JSON.",
      );
    }
  };

  return {
    async createSession(input) {
      const response = await requestJson<{ session: unknown }>(
        "/internal/v1/workers/relay/sessions",
        {
          method: "POST",
          body: JSON.stringify({
            jobId: input.jobId,
            handoffId: input.handoffId,
            ...(input.ttlSeconds === undefined ? {} : { ttlSeconds: input.ttlSeconds }),
          }),
        },
        input.jobToken,
      );
      const session = response.session;
      if (
        !isRecord(session) ||
        typeof session.sessionId !== "string" ||
        typeof session.handoffId !== "string" ||
        typeof session.status !== "string" ||
        typeof session.expiresAt !== "string" ||
        (session.mode !== "assisted_kiosk" && session.mode !== "remote_handoff")
      ) {
        throw new RelayControlError(
          "relay_api_invalid_response",
          0,
          "Relay session response was invalid.",
        );
      }
      return {
        sessionId: session.sessionId,
        handoffId: session.handoffId,
        status: session.status,
        mode: session.mode,
        expiresAt: session.expiresAt,
      };
    },
    async verifyTicket(input) {
      const response = await requestJson<{ session: unknown }>(
        "/internal/v1/workers/relay/tickets/verify",
        { method: "POST", body: JSON.stringify(input) },
      );
      const session = response.session;
      if (
        !isRecord(session) ||
        typeof session.sessionId !== "string" ||
        typeof session.handoffId !== "string" ||
        typeof session.tenantId !== "string" ||
        typeof session.customerId !== "string" ||
        typeof session.automationJobId !== "string" ||
        typeof session.expiresAt !== "string" ||
        (session.mode !== "assisted_kiosk" && session.mode !== "remote_handoff")
      ) {
        throw new RelayControlError(
          "relay_api_invalid_response",
          0,
          "Relay ticket verification response was invalid.",
        );
      }
      return {
        sessionId: session.sessionId,
        handoffId: session.handoffId,
        tenantId: session.tenantId,
        customerId: session.customerId,
        automationJobId: session.automationJobId,
        mode: session.mode,
        expiresAt: session.expiresAt,
        ...(typeof session.customerAuthUserId === "string"
          ? { customerAuthUserId: session.customerAuthUserId }
          : {}),
        ...(typeof session.ticketId === "string" ? { ticketId: session.ticketId } : {}),
      };
    },
    async revokeSession(sessionId, reason) {
      await request(`/internal/v1/workers/relay/sessions/${encodeURIComponent(sessionId)}/revoke`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
    },
    async sessionStatus(sessionId) {
      const response = await requestJson<{ status: unknown }>(
        `/internal/v1/workers/relay/sessions/${encodeURIComponent(sessionId)}/status`,
      );
      const status = response.status;
      if (
        !isRecord(status) ||
        typeof status.active !== "boolean" ||
        typeof status.status !== "string"
      ) {
        throw new RelayControlError(
          "relay_api_invalid_response",
          0,
          "Relay status response was invalid.",
        );
      }
      return { active: status.active, status: status.status };
    },
    async expireDue() {
      const response = await requestJson<{ expired: unknown }>(
        "/internal/v1/workers/relay/expire",
        { method: "POST", body: JSON.stringify({}) },
      );
      return typeof response.expired === "number" && Number.isInteger(response.expired)
        ? response.expired
        : 0;
    },
  };
}
