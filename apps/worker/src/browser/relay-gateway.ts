import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import {
  encodeRelayServerMessage,
  parseRelayClientMessage,
  RELAY_CLOSE_CODES,
  RELAY_MAX_MESSAGE_BYTES,
  RELAY_SESSION_ID_PATTERN,
  RelayProtocolError,
  type RelayServerMessage,
} from "./relay-protocol.js";

export type RelayInteractionSink = {
  mouseMove(x: number, y: number): Promise<void>;
  mouseClick(x: number, y: number, button: "left"): Promise<void>;
  pressKey(key: string): Promise<void>;
  typeText(text: string): Promise<void>;
};

export type RelayFrame = {
  data: string;
  width: number;
  height: number;
};

/**
 * Screencast source abstraction. The approved implementation wraps a
 * Playwright page with a private CDP session that only starts/stops
 * `Page.startScreencast` and acknowledges frames. Browser content is streamed
 * only in memory; nothing is recorded or written to disk.
 */
export type RelayScreencastSource = {
  readonly width: number;
  readonly height: number;
  start(onFrame: (frame: RelayFrame) => void): Promise<void>;
  stop(): Promise<void>;
  readonly interaction: RelayInteractionSink;
};

export type RelaySessionGrant = {
  sessionId: string;
  handoffId: string;
  tenantId: string;
  customerId: string;
  automationJobId: string;
  mode: "assisted_kiosk" | "remote_handoff";
  expiresAt: string;
  customerAuthUserId?: string;
  ticketId?: string;
};

export type RelayGatewayOptions = {
  host: string;
  port: number;
  pathPrefix?: string;
  verifyTicket(input: { ticket: string; sessionId: string }): Promise<RelaySessionGrant>;
  onRevoke?(input: { sessionId: string; handoffId: string; reason: string }): Promise<void>;
  checkSessionActive?(sessionId: string): Promise<{ active: boolean; status: string }>;
  getSource?(sessionId: string): RelayScreencastSource | undefined;
  now?: () => Date;
  authTimeoutMs?: number;
  maxPendingConnections?: number;
  sessionTtlMaxMs?: number;
  statusPollIntervalMs?: number;
  logger?: {
    info(event: string, fields?: Record<string, unknown>): void;
    warn(event: string, fields?: Record<string, unknown>): void;
  };
};

type ActiveConnection = {
  ws: WebSocket;
  grant: RelaySessionGrant;
  violations: number;
  started: boolean;
};

const DEFAULT_AUTH_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_PENDING = 50;
const MAX_SESSIONS = 100;

function normalizePrefix(value: string | undefined): string {
  const raw = value?.trim() || "/v1/relay";
  if (!raw.startsWith("/") || raw.includes("..") || raw.includes("//")) {
    throw new Error("Relay gateway path prefix is invalid.");
  }
  return raw.replace(/\/+$/, "");
}

function extractSessionId(pathname: string, prefix: string): string | undefined {
  const base = `${prefix}/`;
  if (!pathname.startsWith(base)) return undefined;
  const candidate = pathname.slice(base.length);
  if (candidate.includes("/") || !RELAY_SESSION_ID_PATTERN.test(candidate)) return undefined;
  return candidate;
}

function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
  try {
    socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  } catch {
    // Ignore socket write errors during rejected upgrades.
  }
  socket.destroy();
}

/**
 * Self-hosted WSS relay for Playwright CDP Screencast sessions.
 * Security properties enforced here:
 *  - ticket auth must complete as the first message within 5 seconds;
 *  - only one active viewer per session; tickets are verified by the trusted API;
 *  - messages are a small safe allowlist translated to Playwright input APIs,
 *    never raw CDP/eval/clipboard/file/recording commands;
 *  - sessions auto-expire at their hard expiry and revoke upstream.
 */
export class BrowserRelayGateway {
  private readonly options: RelayGatewayOptions;
  private readonly prefix: string;
  private readonly now: () => Date;
  private readonly authTimeoutMs: number;
  private readonly maxPending: number;
  private readonly ttlMaxMs: number;
  private readonly httpServer: HttpServer;
  private readonly wss: WebSocketServer;
  private readonly connections = new Map<string, ActiveConnection>();
  private readonly grants = new Map<string, RelaySessionGrant>();
  private readonly sources = new Map<string, RelayScreencastSource>();
  private readonly expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pollTimers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly revoked = new Set<string>();
  private readonly statusPollIntervalMs: number;
  private pendingCount = 0;
  private started = false;
  private stopped = false;

  constructor(options: RelayGatewayOptions) {
    this.options = options;
    this.prefix = normalizePrefix(options.pathPrefix);
    this.now = options.now ?? (() => new Date());
    this.authTimeoutMs = options.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;
    this.maxPending = options.maxPendingConnections ?? DEFAULT_MAX_PENDING;
    this.ttlMaxMs = options.sessionTtlMaxMs ?? 15 * 60 * 1000;
    this.statusPollIntervalMs = options.statusPollIntervalMs ?? 5_000;
    if (!Number.isInteger(this.authTimeoutMs) || this.authTimeoutMs < 500) {
      throw new Error("Relay auth timeout is invalid.");
    }
    if (!Number.isInteger(this.statusPollIntervalMs) || this.statusPollIntervalMs < 500) {
      throw new Error("Relay status poll interval is invalid.");
    }
    this.httpServer = createServer((_request, response) => {
      response.writeHead(404, { "content-type": "application/json" });
      response.end('{"error":"not_found"}');
    });
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: RELAY_MAX_MESSAGE_BYTES,
      perMessageDeflate: false,
    });
    this.wss.on("error", () => {
      this.options.logger?.warn("relay.gateway.wss_error");
    });
    this.httpServer.on("upgrade", (request, socket, head) => {
      this.handleUpgrade(request, socket, head);
    });
  }

  get listening(): boolean {
    return this.started && !this.stopped;
  }

  get port(): number {
    const address = this.httpServer.address();
    return typeof address === "object" && address !== null ? address.port : 0;
  }

  start(): Promise<{ host: string; port: number }> {
    if (this.started) {
      return Promise.resolve({ host: this.options.host, port: this.port });
    }
    this.stopped = false;
    return new Promise((resolve, reject) => {
      this.httpServer.once("error", reject);
      this.httpServer.listen(this.options.port, this.options.host, () => {
        this.httpServer.off("error", reject);
        this.started = true;
        resolve({ host: this.options.host, port: this.port });
      });
    });
  }

  async stop(): Promise<void> {
    if (this.stopped && !this.started) return;
    this.stopped = true;
    const sessionIds = [...this.expiryTimers.keys()];
    for (const sessionId of sessionIds) {
      await this.terminateSession(sessionId, "gateway_shutdown");
    }
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      this.httpServer.close(() => resolve());
    });
    this.started = false;
  }

  attachSessionSource(sessionId: string, source: RelayScreencastSource): boolean {
    if (!RELAY_SESSION_ID_PATTERN.test(sessionId) || this.stopped) return false;
    this.sources.set(sessionId, source);
    const connection = this.connections.get(sessionId);
    if (connection !== undefined && !connection.started) {
      void this.startScreencast(sessionId, connection);
    }
    return true;
  }

  detachSessionSource(sessionId: string): void {
    this.sources.delete(sessionId);
  }

  async terminateSession(sessionId: string, reason: string): Promise<void> {
    const timer = this.expiryTimers.get(sessionId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.expiryTimers.delete(sessionId);
    }
    const poll = this.pollTimers.get(sessionId);
    if (poll !== undefined) {
      clearInterval(poll);
      this.pollTimers.delete(sessionId);
    }
    const connection = this.connections.get(sessionId);
    const grant = this.grants.get(sessionId) ?? connection?.grant;
    if (connection !== undefined) {
      this.connections.delete(sessionId);
      this.send(connection.ws, {
        type: "session_ended",
        reason,
      });
      const code = reason === "expired" ? RELAY_CLOSE_CODES.EXPIRED : RELAY_CLOSE_CODES.FORBIDDEN;
      this.closeSocket(connection.ws, code, reason);
    }
    const source = this.sources.get(sessionId);
    this.sources.delete(sessionId);
    if (source !== undefined) {
      await source.stop().catch(() => undefined);
    }
    this.grants.delete(sessionId);
    if (grant !== undefined && !this.revoked.has(sessionId)) {
      this.revoked.add(sessionId);
      try {
        await this.options.onRevoke?.({
          sessionId,
          handoffId: grant.handoffId,
          reason,
        });
      } catch {
        this.options.logger?.warn("relay.gateway.revoke_failed", { sessionId });
      }
    }
  }

  private handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (this.stopped) {
      rejectUpgrade(socket, 503, "Service Unavailable");
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(request.url ?? "/", "http://relay.local");
    } catch {
      rejectUpgrade(socket, 400, "Bad Request");
      return;
    }
    const sessionId = extractSessionId(parsed.pathname, this.prefix);
    if (sessionId === undefined) {
      rejectUpgrade(socket, 404, "Not Found");
      return;
    }
    if (this.pendingCount >= this.maxPending || this.connections.size >= MAX_SESSIONS) {
      rejectUpgrade(socket, 503, "Service Unavailable");
      return;
    }
    if (this.connections.has(sessionId)) {
      rejectUpgrade(socket, 409, "Conflict");
      return;
    }
    this.pendingCount += 1;
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.handleConnection(ws, sessionId);
    });
  }

  private handleConnection(ws: WebSocket, sessionId: string): void {
    let authenticated = false;
    let authInProgress = false;
    let closed = false;
    const authTimer = setTimeout(() => {
      if (!authenticated) {
        this.closeSocket(ws, RELAY_CLOSE_CODES.UNAUTHORIZED, "auth_timeout");
      }
    }, this.authTimeoutMs);

    const cleanupPending = () => {
      if (!authenticated) {
        authenticated = true;
        clearTimeout(authTimer);
        this.pendingCount = Math.max(0, this.pendingCount - 1);
      }
    };

    ws.on("message", (data) => {
      if (closed) return;
      if (!authenticated && authInProgress) return;
      let message;
      try {
        message = parseRelayClientMessage(data as string | Buffer);
      } catch (error) {
        const protocolError =
          error instanceof RelayProtocolError
            ? error
            : new RelayProtocolError("invalid_message", "Relay message was invalid.");
        if (!authenticated) {
          cleanupPending();
          this.closeSocket(ws, RELAY_CLOSE_CODES.UNAUTHORIZED, "invalid_auth");
          return;
        }
        const connection = this.connections.get(sessionId);
        if (connection === undefined) {
          this.closeSocket(ws, RELAY_CLOSE_CODES.UNAUTHORIZED, "unauthenticated");
          return;
        }
        this.send(ws, {
          type: "error",
          code: protocolError.code,
          message: protocolError.message,
        });
        connection.violations += 1;
        if (protocolError.code === "forbidden_command" || connection.violations >= 3) {
          this.closeSocket(ws, RELAY_CLOSE_CODES.FORBIDDEN, protocolError.code);
        }
        return;
      }

      if (!authenticated) {
        if (message.type !== "auth" || message.sessionId !== sessionId) {
          cleanupPending();
          this.closeSocket(ws, RELAY_CLOSE_CODES.UNAUTHORIZED, "auth_required");
          return;
        }
        authInProgress = true;
        void this.authenticate(ws, sessionId, message.ticket, () => {
          authenticated = true;
          clearTimeout(authTimer);
          this.pendingCount = Math.max(0, this.pendingCount - 1);
        });
        return;
      }

      if (message.type === "auth") {
        this.send(ws, {
          type: "error",
          code: "invalid_message",
          message: "Already authenticated.",
        });
        return;
      }
      void this.applyInteraction(sessionId, message);
    });

    const onClose = () => {
      closed = true;
      clearTimeout(authTimer);
      cleanupPending();
      const connection = this.connections.get(sessionId);
      if (connection !== undefined && connection.ws === ws) {
        this.connections.delete(sessionId);
        const poll = this.pollTimers.get(sessionId);
        if (poll !== undefined) {
          clearInterval(poll);
          this.pollTimers.delete(sessionId);
        }
        const source = this.sources.get(sessionId);
        if (source !== undefined) {
          void source.stop().catch(() => undefined);
        }
      }
    };
    ws.on("close", onClose);
    ws.on("error", () => {
      // Close handler performs cleanup.
    });
  }

  private async authenticate(
    ws: WebSocket,
    sessionId: string,
    ticket: string,
    markAuthenticated: () => void,
  ): Promise<void> {
    if (this.connections.has(sessionId)) {
      markAuthenticated();
      this.closeSocket(ws, RELAY_CLOSE_CODES.FORBIDDEN, "session_in_use");
      return;
    }
    let grant: RelaySessionGrant;
    try {
      grant = await this.options.verifyTicket({ ticket, sessionId });
    } catch {
      markAuthenticated();
      this.closeSocket(ws, RELAY_CLOSE_CODES.UNAUTHORIZED, "ticket_invalid");
      return;
    }
    markAuthenticated();
    if (this.stopped || ws.readyState !== WebSocket.OPEN) {
      this.closeSocket(ws, RELAY_CLOSE_CODES.ERROR, "gateway_unavailable");
      return;
    }
    if (grant.sessionId !== sessionId) {
      this.closeSocket(ws, RELAY_CLOSE_CODES.UNAUTHORIZED, "ticket_invalid");
      return;
    }
    const expiresMs = Date.parse(grant.expiresAt);
    const nowMs = this.now().getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      this.closeSocket(ws, RELAY_CLOSE_CODES.EXPIRED, "session_expired");
      await this.revokeOnce(grant, "expired");
      return;
    }
    const remainingMs = Math.min(expiresMs - nowMs, this.ttlMaxMs);
    if (this.connections.has(sessionId)) {
      this.closeSocket(ws, RELAY_CLOSE_CODES.FORBIDDEN, "session_in_use");
      return;
    }
    const connection: ActiveConnection = { ws, grant, violations: 0, started: false };
    this.connections.set(sessionId, connection);
    this.grants.set(sessionId, grant);
    this.send(ws, {
      type: "auth_ok",
      sessionId,
      mode: grant.mode,
      expiresAt: grant.expiresAt,
    });
    if (!this.expiryTimers.has(sessionId)) {
      const timer = setTimeout(() => {
        void this.terminateSession(sessionId, "expired");
      }, remainingMs);
      timer.unref?.();
      this.expiryTimers.set(sessionId, timer);
    }
    if (this.options.checkSessionActive !== undefined && !this.pollTimers.has(sessionId)) {
      const poll = setInterval(() => {
        void this.options.checkSessionActive!(sessionId)
          .then((status) => {
            if (!status.active) {
              void this.terminateSession(
                sessionId,
                status.status === "expired" ? "expired" : "handoff_inactive",
              );
            }
          })
          .catch(() => undefined);
      }, this.statusPollIntervalMs);
      poll.unref?.();
      this.pollTimers.set(sessionId, poll);
    }
    const source = this.resolveSource(sessionId);
    if (source !== undefined) {
      await this.startScreencast(sessionId, connection);
    }
  }

  private async startScreencast(sessionId: string, connection: ActiveConnection): Promise<void> {
    const source = this.resolveSource(sessionId);
    if (source === undefined || connection.started) return;
    connection.started = true;
    try {
      await source.start((frame) => {
        if (connection.ws.readyState !== WebSocket.OPEN) return;
        if (
          typeof frame.data !== "string" ||
          frame.data.length === 0 ||
          frame.data.length > 8_000_000 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(frame.data)
        ) {
          return;
        }
        this.send(connection.ws, {
          type: "frame",
          sessionId,
          mimeType: "image/jpeg",
          data: frame.data,
          width: Math.max(1, Math.round(frame.width)),
          height: Math.max(1, Math.round(frame.height)),
        });
      });
    } catch {
      this.send(connection.ws, {
        type: "error",
        code: "relay_source_failed",
        message: "Browser relay source could not start.",
      });
      await this.terminateSession(sessionId, "source_failed");
    }
  }

  private async applyInteraction(
    sessionId: string,
    message: Exclude<Awaited<ReturnType<typeof parseRelayClientMessage>>, { type: "auth" }>,
  ): Promise<void> {
    const connection = this.connections.get(sessionId);
    const source = this.resolveSource(sessionId);
    if (connection === undefined || source === undefined) return;
    try {
      if (message.type === "input.mouseMove") {
        await source.interaction.mouseMove(
          Math.min(message.x, source.width),
          Math.min(message.y, source.height),
        );
      } else if (message.type === "input.mouseClick") {
        await source.interaction.mouseClick(
          Math.min(message.x, source.width),
          Math.min(message.y, source.height),
          "left",
        );
      } else if (message.type === "input.key") {
        await source.interaction.pressKey(message.key);
      } else if (message.type === "input.text") {
        await source.interaction.typeText(message.text);
      }
    } catch {
      this.send(connection.ws, {
        type: "error",
        code: "input_failed",
        message: "Relay input could not be applied.",
      });
    }
  }

  private resolveSource(sessionId: string): RelayScreencastSource | undefined {
    return this.sources.get(sessionId) ?? this.options.getSource?.(sessionId);
  }

  private async revokeOnce(grant: RelaySessionGrant, reason: string): Promise<void> {
    if (this.revoked.has(grant.sessionId)) return;
    this.revoked.add(grant.sessionId);
    try {
      await this.options.onRevoke?.({
        sessionId: grant.sessionId,
        handoffId: grant.handoffId,
        reason,
      });
    } catch {
      this.options.logger?.warn("relay.gateway.revoke_failed", { sessionId: grant.sessionId });
    }
  }

  private send(ws: WebSocket, message: RelayServerMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(encodeRelayServerMessage(message));
    } catch {
      // Socket errors are handled by close events.
    }
  }

  private closeSocket(ws: WebSocket, code: number, reason: string): void {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(code, reason.slice(0, 120));
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    } catch {
      // Ignore close errors.
    }
  }
}
