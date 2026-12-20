import { describe, expect, it, vi } from "vitest";
import {
  createPortalRelayClient,
  mapCanvasPointToViewport,
  parseRelayServerMessage,
  type RelaySocketLike,
} from "./relay-client";

const sessionId = "11111111-1111-4111-8111-111111111111";
const ticket = "a".repeat(43);

class FakeSocket implements RelaySocketLike {
  readyState = 0;
  sent: string[] = [];
  closed: { code?: number | undefined; reason?: string | undefined } | null = null;
  private listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(public readonly url: string) {}

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
    this.emit("close", { code: code ?? 1000 });
  }
  emit(type: string, event: unknown): void {
    if (type === "open") this.readyState = 1;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  open(): void {
    this.emit("open", {});
  }
  message(payload: unknown): void {
    this.emit("message", { data: JSON.stringify(payload) });
  }
}

describe("portal relay client", () => {
  it("authenticates in the first message, renders only frames and sends allowlisted input", () => {
    const sockets: FakeSocket[] = [];
    class TrackedSocket extends FakeSocket {
      constructor(url: string) {
        super(url);
        sockets.push(this);
      }
    }
    const statuses: string[] = [];
    const frames: unknown[] = [];
    const errors: Array<[string, string]> = [];
    const client = createPortalRelayClient({
      wsUrl: `wss://relay.formpilot.test/v1/relay/${sessionId}`,
      sessionId,
      ticket,
      WebSocketImpl: TrackedSocket,
      onStatus: (status) => statuses.push(status),
      onFrame: (frame) => frames.push(frame),
      onError: (code, message) => errors.push([code, message]),
    });
    const socket = sockets[0]!;
    expect(socket.url).toBe(`wss://relay.formpilot.test/v1/relay/${sessionId}`);
    expect(socket.url).not.toContain(ticket);
    expect(client.sendInput({ type: "input.mouseMove", x: 1, y: 1 })).toBe(false);

    socket.open();
    expect(JSON.parse(socket.sent[0]!)).toEqual({ type: "auth", sessionId, ticket });
    socket.message({
      type: "auth_ok",
      sessionId,
      mode: "remote_handoff",
      expiresAt: "2026-12-20T10:15:00.000Z",
    });
    expect(statuses).toEqual(["connecting", "authenticated"]);
    expect(client.isAuthenticated()).toBe(true);

    socket.message({
      type: "frame",
      sessionId,
      mimeType: "image/jpeg",
      data: "aGVsbG8=",
      width: 1280,
      height: 800,
    });
    expect(frames).toEqual([
      expect.objectContaining({
        type: "frame",
        sessionId,
        data: "aGVsbG8=",
        width: 1280,
        height: 800,
      }),
    ]);

    expect(client.sendInput({ type: "input.mouseMove", x: 10, y: 20 })).toBe(true);
    expect(client.sendInput({ type: "input.mouseClick", x: 30, y: 40, button: "left" })).toBe(true);
    expect(client.sendInput({ type: "input.key", key: "Enter" })).toBe(true);
    expect(client.sendInput({ type: "input.text", text: "hello" })).toBe(true);
    expect(client.sendInput({ type: "input.key", key: "F5" })).toBe(false);
    expect(client.sendInput({ type: "input.text", text: "bad\ntext" })).toBe(false);
    expect(socket.sent.slice(1).map((item) => JSON.parse(item))).toEqual([
      { type: "input.mouseMove", x: 10, y: 20 },
      { type: "input.mouseClick", x: 30, y: 40, button: "left" },
      { type: "input.key", key: "Enter" },
      { type: "input.text", text: "hello" },
    ]);

    socket.message({ type: "error", code: "command_not_allowed", message: "No." });
    expect(errors).toEqual([["command_not_allowed", "No."]]);

    socket.close(4408, "expired");
    expect(client.isAuthenticated()).toBe(false);
    client.close();
  });

  it("maps server messages strictly and rejects unsafe URLs or payloads", () => {
    expect(parseRelayServerMessage("{}")).toBeNull();
    expect(parseRelayServerMessage(JSON.stringify({ type: "frame", data: "x" }))).toBeNull();
    expect(() =>
      createPortalRelayClient({
        wsUrl: "ws://relay.formpilot.test",
        sessionId,
        ticket,
        WebSocketImpl: FakeSocket,
        onStatus: vi.fn(),
        onFrame: vi.fn(),
        onError: vi.fn(),
      }),
    ).toThrow(/wss/);

    expect(
      mapCanvasPointToViewport({
        clientX: 150,
        clientY: 100,
        rectLeft: 100,
        rectTop: 50,
        rectWidth: 200,
        rectHeight: 100,
        viewportWidth: 1280,
        viewportHeight: 800,
      }),
    ).toEqual({ x: 320, y: 400 });
  });
});
