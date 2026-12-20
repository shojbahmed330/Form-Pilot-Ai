export const RELAY_SESSION_MAX_TTL_MS = 15 * 60 * 1000;
export const RELAY_TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const RELAY_SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const RELAY_MAX_MESSAGE_BYTES = 4_096;

export const RELAY_CLOSE_CODES = {
  UNAUTHORIZED: 4401,
  FORBIDDEN: 4403,
  EXPIRED: 4408,
  REPLACED: 4409,
  ERROR: 1011,
} as const;

export type RelayClientMessage =
  | { type: "auth"; sessionId: string; ticket: string }
  | { type: "input.mouseMove"; x: number; y: number }
  | { type: "input.mouseClick"; x: number; y: number; button: "left" }
  | { type: "input.key"; key: string }
  | { type: "input.text"; text: string };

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

export type RelayProtocolErrorCode =
  | "invalid_message"
  | "command_not_allowed"
  | "forbidden_command";

export class RelayProtocolError extends Error {
  readonly code: RelayProtocolErrorCode;

  constructor(code: RelayProtocolErrorCode, message: string) {
    super(message);
    this.name = "RelayProtocolError";
    this.code = code;
  }
}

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

// Explicitly rejected dangerous classes of client commands. Never allow raw
// CDP, clipboard/paste, file transfer, recording, or browser navigation.
const FORBIDDEN_MESSAGE_TYPES = new Set([
  "cdp",
  "raw_cdp",
  "evaluate",
  "eval",
  "script",
  "navigate",
  "clipboard",
  "paste",
  "copy",
  "cut",
  "file",
  "file_upload",
  "upload",
  "download",
  "drag_drop",
  "record",
  "recording",
  "screenshot",
  "devtools",
  "protocol",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenControl(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) return true;
  }
  return false;
}

function requireFiniteCoordinate(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 10_000) {
    throw new RelayProtocolError("invalid_message", `Relay ${name} coordinate is invalid.`);
  }
  return value;
}

export function parseRelayClientMessage(raw: string | Buffer): RelayClientMessage {
  const text = typeof raw === "string" ? raw : raw.toString("utf8");
  if (Buffer.byteLength(text, "utf8") > RELAY_MAX_MESSAGE_BYTES) {
    throw new RelayProtocolError("invalid_message", "Relay message is too large.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RelayProtocolError("invalid_message", "Relay message must be valid JSON.");
  }
  if (!isRecord(parsed) || typeof parsed.type !== "string") {
    throw new RelayProtocolError("invalid_message", "Relay message type is required.");
  }
  const type = parsed.type;
  const normalized = type.toLowerCase();
  if (
    FORBIDDEN_MESSAGE_TYPES.has(normalized) ||
    normalized.includes("cdp") ||
    normalized.includes("devtools") ||
    normalized.includes("navigate") ||
    normalized.includes("clipboard") ||
    normalized.includes("paste") ||
    normalized.includes("file") ||
    normalized.includes("eval") ||
    normalized.includes("record") ||
    normalized.includes("protocol")
  ) {
    throw new RelayProtocolError("forbidden_command", "This relay command is not allowed.");
  }
  if (type === "auth") {
    if (
      typeof parsed.sessionId !== "string" ||
      !RELAY_SESSION_ID_PATTERN.test(parsed.sessionId) ||
      typeof parsed.ticket !== "string" ||
      !RELAY_TICKET_PATTERN.test(parsed.ticket)
    ) {
      throw new RelayProtocolError("invalid_message", "Relay authentication message is invalid.");
    }
    return { type: "auth", sessionId: parsed.sessionId, ticket: parsed.ticket };
  }
  if (type === "input.mouseMove") {
    return {
      type,
      x: requireFiniteCoordinate(parsed.x, "x"),
      y: requireFiniteCoordinate(parsed.y, "y"),
    };
  }
  if (type === "input.mouseClick") {
    if (parsed.button !== undefined && parsed.button !== "left") {
      throw new RelayProtocolError("forbidden_command", "Only left click is allowed.");
    }
    return {
      type,
      x: requireFiniteCoordinate(parsed.x, "x"),
      y: requireFiniteCoordinate(parsed.y, "y"),
      button: "left",
    };
  }
  if (type === "input.key") {
    if (
      typeof parsed.key !== "string" ||
      (parsed.key.length === 1 ? !/^[A-Za-z0-9 ]$/.test(parsed.key) : !ALLOWED_KEYS.has(parsed.key))
    ) {
      throw new RelayProtocolError("forbidden_command", "Relay key is not allowed.");
    }
    return { type, key: parsed.key };
  }
  if (type === "input.text") {
    if (
      typeof parsed.text !== "string" ||
      parsed.text.length === 0 ||
      parsed.text.length > 200 ||
      hasForbiddenControl(parsed.text)
    ) {
      throw new RelayProtocolError("invalid_message", "Relay text input is invalid.");
    }
    return { type, text: parsed.text };
  }
  throw new RelayProtocolError("command_not_allowed", "Relay message type is not allowed.");
}

export function encodeRelayServerMessage(message: RelayServerMessage): string {
  return JSON.stringify(message);
}
