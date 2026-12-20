export const RELAY_SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const RELAY_TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type RelayClientStatus =
  | "connecting"
  | "authenticated"
  | "closed"
  | "expired"
  | "forbidden"
  | "error";

export type RelayServerMessage =
  | {
      type: "auth_ok";
      sessionId: string;
      mode: "assisted_kiosk" | "remote_handoff";
      expiresAt: string;
    }
  | {
      type: "frame";
      sessionId: string;
      mimeType: "image/jpeg";
      data: string;
      width: number;
      height: number;
    }
  | { type: "error"; code: string; message: string }
  | { type: "session_ended"; reason: string };

export type RelayClientInputMessage =
  | { type: "input.mouseMove"; x: number; y: number }
  | { type: "input.mouseClick"; x: number; y: number; button: "left" }
  | { type: "input.key"; key: string }
  | { type: "input.text"; text: string };

export type RelaySocketLike = {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
};

export type PortalRelayClientOptions = {
  wsUrl: string;
  sessionId: string;
  ticket: string;
  WebSocketImpl?: new (url: string) => RelaySocketLike;
  onStatus(status: RelayClientStatus): void;
  onFrame(frame: Extract<RelayServerMessage, { type: "frame" }>): void;
  onError(code: string, message: string): void;
};

export type PortalRelayClient = {
  sendInput(message: RelayClientInputMessage): boolean;
  close(): void;
  isAuthenticated(): boolean;
};

const ALLOWED_KEYS = new Set([
  "Enter",
  "Tab",
  "Backspace",
  "Delete",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  " ",
]);
const OPEN_READY_STATE = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
}

export function validateRelayWsUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Relay URL is invalid.");
  }
  const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "wss:" && !(parsed.protocol === "ws:" && localHost)) {
    throw new Error("Relay URL must use wss.");
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error("Relay URL is invalid.");
  }
  return parsed.toString();
}

export function parseRelayServerMessage(raw: string): RelayServerMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.type !== "string") return null;
  if (parsed.type === "auth_ok") {
    if (
      typeof parsed.sessionId !== "string" ||
      !RELAY_SESSION_ID_PATTERN.test(parsed.sessionId) ||
      (parsed.mode !== "assisted_kiosk" && parsed.mode !== "remote_handoff") ||
      typeof parsed.expiresAt !== "string"
    ) {
      return null;
    }
    return {
      type: "auth_ok",
      sessionId: parsed.sessionId,
      mode: parsed.mode,
      expiresAt: parsed.expiresAt,
    };
  }
  if (parsed.type === "frame") {
    if (
      typeof parsed.sessionId !== "string" ||
      !RELAY_SESSION_ID_PATTERN.test(parsed.sessionId) ||
      parsed.mimeType !== "image/jpeg" ||
      typeof parsed.data !== "string" ||
      parsed.data.length === 0 ||
      parsed.data.length > 8_000_000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(parsed.data) ||
      typeof parsed.width !== "number" ||
      typeof parsed.height !== "number" ||
      !Number.isFinite(parsed.width) ||
      !Number.isFinite(parsed.height) ||
      parsed.width <= 0 ||
      parsed.height <= 0
    ) {
      return null;
    }
    return {
      type: "frame",
      sessionId: parsed.sessionId,
      mimeType: "image/jpeg",
      data: parsed.data,
      width: parsed.width,
      height: parsed.height,
    };
  }
  if (parsed.type === "error") {
    if (typeof parsed.code !== "string" || typeof parsed.message !== "string") return null;
    return { type: "error", code: parsed.code.slice(0, 64), message: parsed.message.slice(0, 200) };
  }
  if (parsed.type === "session_ended") {
    if (typeof parsed.reason !== "string") return null;
    return { type: "session_ended", reason: parsed.reason.slice(0, 64) };
  }
  return null;
}

export function encodeRelayInputMessage(message: RelayClientInputMessage): string | null {
  if (message.type === "input.mouseMove" || message.type === "input.mouseClick") {
    if (
      !Number.isFinite(message.x) ||
      !Number.isFinite(message.y) ||
      message.x < 0 ||
      message.y < 0 ||
      message.x > 10_000 ||
      message.y > 10_000
    ) {
      return null;
    }
    if (message.type === "input.mouseClick") {
      return JSON.stringify({ type: message.type, x: message.x, y: message.y, button: "left" });
    }
    return JSON.stringify({ type: message.type, x: message.x, y: message.y });
  }
  if (message.type === "input.key") {
    if (
      typeof message.key !== "string" ||
      (message.key.length === 1
        ? !/^[A-Za-z0-9 ]$/.test(message.key)
        : !ALLOWED_KEYS.has(message.key))
    ) {
      return null;
    }
    return JSON.stringify({ type: "input.key", key: message.key });
  }
  if (message.type === "input.text") {
    if (
      typeof message.text !== "string" ||
      message.text.length === 0 ||
      message.text.length > 200 ||
      hasForbiddenControlCharacter(message.text)
    ) {
      return null;
    }
    return JSON.stringify({ type: "input.text", text: message.text });
  }
  return null;
}

export function mapCanvasPointToViewport(input: {
  clientX: number;
  clientY: number;
  rectLeft: number;
  rectTop: number;
  rectWidth: number;
  rectHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}): { x: number; y: number } {
  if (input.rectWidth <= 0 || input.rectHeight <= 0) return { x: 0, y: 0 };
  const relativeX = Math.min(Math.max(input.clientX - input.rectLeft, 0), input.rectWidth);
  const relativeY = Math.min(Math.max(input.clientY - input.rectTop, 0), input.rectHeight);
  return {
    x: Math.round((relativeX / input.rectWidth) * input.viewportWidth),
    y: Math.round((relativeY / input.rectHeight) * input.viewportHeight),
  };
}

/**
 * Portal-side relay WebSocket client. Sends the single-use ticket only inside
 * the first auth message (never in the URL), accepts only JPEG screencast
 * frames and allowlisted input messages, and never reconnects automatically.
 */
export function createPortalRelayClient(options: PortalRelayClientOptions): PortalRelayClient {
  const wsUrl = validateRelayWsUrl(options.wsUrl);
  if (!RELAY_SESSION_ID_PATTERN.test(options.sessionId)) {
    throw new Error("Relay session ID is invalid.");
  }
  if (!RELAY_TICKET_PATTERN.test(options.ticket)) {
    throw new Error("Relay ticket is invalid.");
  }
  const SocketImpl =
    options.WebSocketImpl ??
    (globalThis.WebSocket as unknown as new (url: string) => RelaySocketLike);
  if (typeof SocketImpl !== "function") {
    throw new Error("WebSocket is not available in this browser.");
  }
  const socket = new SocketImpl(wsUrl);
  let authenticated = false;
  let closed = false;

  options.onStatus("connecting");

  socket.addEventListener("open", () => {
    if (closed) return;
    socket.send(
      JSON.stringify({ type: "auth", sessionId: options.sessionId, ticket: options.ticket }),
    );
  });

  socket.addEventListener("message", (event) => {
    if (closed) return;
    const raw =
      typeof event === "object" &&
      event !== null &&
      "data" in event &&
      typeof (event as { data?: unknown }).data === "string"
        ? (event as { data: string }).data
        : null;
    if (raw === null) return;
    const message = parseRelayServerMessage(raw);
    if (message === null) {
      options.onError("invalid_message", "Relay sent an invalid message.");
      return;
    }
    if (message.type === "auth_ok") {
      if (message.sessionId !== options.sessionId) {
        options.onError("relay_session_mismatch", "Relay session did not match.");
        socket.close(4403, "session_mismatch");
        return;
      }
      authenticated = true;
      options.onStatus("authenticated");
      return;
    }
    if (!authenticated) return;
    if (message.type === "frame") {
      if (message.sessionId === options.sessionId) options.onFrame(message);
      return;
    }
    if (message.type === "error") {
      options.onError(message.code, message.message);
      return;
    }
    options.onStatus("closed");
  });

  socket.addEventListener("error", () => {
    if (closed) return;
    options.onError("relay_connection_error", "Relay connection failed.");
  });

  socket.addEventListener("close", (event) => {
    if (closed) return;
    closed = true;
    authenticated = false;
    const code =
      typeof event === "object" &&
      event !== null &&
      "code" in event &&
      typeof (event as { code?: unknown }).code === "number"
        ? (event as { code: number }).code
        : 1000;
    if (code === 4408) options.onStatus("expired");
    else if (code === 4401 || code === 4403 || code === 4409) options.onStatus("forbidden");
    else options.onStatus("closed");
  });

  return {
    sendInput(message) {
      if (closed || !authenticated || socket.readyState !== OPEN_READY_STATE) return false;
      const encoded = encodeRelayInputMessage(message);
      if (encoded === null) return false;
      try {
        socket.send(encoded);
        return true;
      } catch {
        return false;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      authenticated = false;
      try {
        socket.close(1000, "viewer_closed");
      } catch {
        // Ignore close errors.
      }
    },
    isAuthenticated() {
      return authenticated && !closed;
    },
  };
}
