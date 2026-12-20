import { describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import {
  BrowserRelayGateway,
  type RelayFrame,
  type RelayScreencastSource,
  type RelaySessionGrant,
} from "./relay-gateway.js";
import { RELAY_CLOSE_CODES } from "./relay-protocol.js";

const sessionId = "11111111-1111-4111-8111-111111111111";
const ticket = "b".repeat(43);

function waitFor<T>(fn: () => T | undefined, timeoutMs = 2000): Promise<T> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const value = fn();
      if (value !== undefined) {
        resolve(value);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error("waitFor timed out"));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

function createSource() {
  let emit: ((frame: RelayFrame) => void) | undefined;
  const interaction = {
    mouseMove: vi.fn(async () => undefined),
    mouseClick: vi.fn(async () => undefined),
    pressKey: vi.fn(async () => undefined),
    typeText: vi.fn(async () => undefined),
  };
  const source: RelayScreencastSource = {
    width: 1280,
    height: 800,
    interaction,
    async start(onFrame) {
      emit = onFrame;
    },
    async stop() {
      stopped += 1;
    },
  };
  let stopped = 0;
  return {
    source,
    interaction,
    emit: (frame: RelayFrame) => emit?.(frame),
    started: () => emit !== undefined,
    stopCount: () => stopped,
  };
}

function grant(expiresAtMs = Date.now() + 60_000): RelaySessionGrant {
  return {
    sessionId,
    handoffId: "22222222-2222-4222-8222-222222222222",
    tenantId: "33333333-3333-4333-8333-333333333333",
    customerId: "44444444-4444-4444-8444-444444444444",
    automationJobId: "55555555-5555-4555-8555-555555555555",
    mode: "remote_handoff",
    expiresAt: new Date(expiresAtMs).toISOString(),
    customerAuthUserId: "66666666-6666-4666-8666-666666666666",
  };
}

function connect(port: number): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${port}/v1/relay/${sessionId}`);
}

describe("browser relay gateway", () => {
  it("requires first-message ticket auth, forwards frames and safe input only", async () => {
    const source = createSource();
    const revoke = vi.fn(async () => undefined);
    const gateway = new BrowserRelayGateway({
      host: "127.0.0.1",
      port: 0,
      verifyTicket: async ({ ticket: presented }) => {
        if (presented !== ticket) throw new Error("invalid");
        return grant();
      },
      onRevoke: revoke,
    });
    const { port } = await gateway.start();

    // Unauthenticated input command closes as unauthorized.
    const bad = connect(port);
    await new Promise<void>((resolve) => bad.once("open", resolve));
    const closed = new Promise<number>((resolve) => bad.once("close", (code) => resolve(code)));
    bad.send(JSON.stringify({ type: "input.mouseMove", x: 1, y: 1 }));
    expect(await closed).toBe(RELAY_CLOSE_CODES.UNAUTHORIZED);

    await gateway.attachSessionSource(sessionId, source.source);
    const ws = connect(port);
    const messages: Array<Record<string, unknown>> = [];
    ws.on("message", (data) =>
      messages.push(JSON.parse(data.toString()) as Record<string, unknown>),
    );
    await new Promise<void>((resolve) => ws.once("open", resolve));
    ws.send(JSON.stringify({ type: "auth", sessionId, ticket }));

    await waitFor(() => messages.find((message) => message.type === "auth_ok"));
    expect(messages[0]).toMatchObject({ type: "auth_ok", sessionId, mode: "remote_handoff" });
    await waitFor(() => (source.started() ? true : undefined));

    source.emit({ data: "aGVsbG8=", width: 1280, height: 800 });
    await waitFor(() => messages.find((message) => message.type === "frame"));
    expect(messages.find((message) => message.type === "frame")).toMatchObject({
      type: "frame",
      sessionId,
      mimeType: "image/jpeg",
      data: "aGVsbG8=",
      width: 1280,
      height: 800,
    });

    ws.send(JSON.stringify({ type: "input.mouseMove", x: 50, y: 60 }));
    ws.send(JSON.stringify({ type: "input.mouseClick", x: 70, y: 80, button: "left" }));
    ws.send(JSON.stringify({ type: "input.key", key: "Enter" }));
    ws.send(JSON.stringify({ type: "input.text", text: "hello" }));
    await waitFor(() => (source.interaction.typeText.mock.calls.length > 0 ? true : undefined));
    expect(source.interaction.mouseMove).toHaveBeenCalledWith(50, 60);
    expect(source.interaction.mouseClick).toHaveBeenCalledWith(70, 80, "left");
    expect(source.interaction.pressKey).toHaveBeenCalledWith("Enter");
    expect(source.interaction.typeText).toHaveBeenCalledWith("hello");

    // Forbidden capability closes the socket immediately.
    const closedForbidden = new Promise<number>((resolve) =>
      ws.once("close", (code) => resolve(code)),
    );
    ws.send(JSON.stringify({ type: "cdp.send", method: "Runtime.evaluate" }));
    expect(await closedForbidden).toBe(RELAY_CLOSE_CODES.FORBIDDEN);
    await waitFor(() => (source.stopCount() > 0 ? true : undefined));

    await gateway.stop();
    expect(revoke).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId, reason: "gateway_shutdown" }),
    );
  });

  it("rejects invalid/expired tickets and auto-revokes on expiry and handoff inactivity", async () => {
    const revoke = vi.fn(async () => undefined);
    const gateway = new BrowserRelayGateway({
      host: "127.0.0.1",
      port: 0,
      verifyTicket: async ({ ticket: presented }) => {
        if (presented === "c".repeat(43)) return grant(Date.now() + 250);
        throw new Error("invalid");
      },
      onRevoke: revoke,
      checkSessionActive: async () => ({ active: false, status: "handoff_inactive" }),
      statusPollIntervalMs: 500,
    });
    const { port } = await gateway.start();

    const invalid = connect(port);
    await new Promise<void>((resolve) => invalid.once("open", resolve));
    const invalidClosed = new Promise<number>((resolve) =>
      invalid.once("close", (code) => resolve(code)),
    );
    invalid.send(JSON.stringify({ type: "auth", sessionId, ticket: "wrong" }));
    expect(await invalidClosed).toBe(RELAY_CLOSE_CODES.UNAUTHORIZED);

    const expiring = connect(port);
    await new Promise<void>((resolve) => expiring.once("open", resolve));
    const expiryClosed = new Promise<number>((resolve) =>
      expiring.once("close", (code) => resolve(code)),
    );
    expiring.send(JSON.stringify({ type: "auth", sessionId, ticket: "c".repeat(43) }));
    expect(await expiryClosed).toBe(RELAY_CLOSE_CODES.EXPIRED);
    expect(revoke).toHaveBeenCalledWith(expect.objectContaining({ sessionId, reason: "expired" }));

    await gateway.stop();
  });
});
