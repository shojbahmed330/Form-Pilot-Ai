import { describe, expect, it } from "vitest";
import { parseRelayClientMessage, RelayProtocolError } from "./relay-protocol.js";

const sessionId = "11111111-1111-4111-8111-111111111111";
const ticket = "a".repeat(43);

describe("relay protocol allowlist", () => {
  it("accepts auth and safe pointer/keyboard messages", () => {
    expect(parseRelayClientMessage(JSON.stringify({ type: "auth", sessionId, ticket }))).toEqual({
      type: "auth",
      sessionId,
      ticket,
    });
    expect(
      parseRelayClientMessage(JSON.stringify({ type: "input.mouseMove", x: 10, y: 20 })),
    ).toEqual({ type: "input.mouseMove", x: 10, y: 20 });
    expect(
      parseRelayClientMessage(
        JSON.stringify({ type: "input.mouseClick", x: 10, y: 20, button: "left" }),
      ),
    ).toEqual({ type: "input.mouseClick", x: 10, y: 20, button: "left" });
    expect(parseRelayClientMessage(JSON.stringify({ type: "input.key", key: "Enter" }))).toEqual({
      type: "input.key",
      key: "Enter",
    });
    expect(parseRelayClientMessage(JSON.stringify({ type: "input.text", text: "hello" }))).toEqual({
      type: "input.text",
      text: "hello",
    });
  });

  it("rejects raw CDP, clipboard/paste/file/recording and unknown commands", () => {
    for (const type of [
      "cdp",
      "raw_cdp",
      "eval",
      "evaluate",
      "clipboard.read",
      "paste",
      "file.upload",
      "download",
      "record",
      "navigate",
      "devtools.send",
    ]) {
      expect(() => parseRelayClientMessage(JSON.stringify({ type }))).toThrowError(
        RelayProtocolError,
      );
      try {
        parseRelayClientMessage(JSON.stringify({ type }));
      } catch (error) {
        expect((error as RelayProtocolError).code).toBe("forbidden_command");
      }
    }
    expect(() =>
      parseRelayClientMessage(
        JSON.stringify({ type: "input.mouseClick", x: 1, y: 1, button: "right" }),
      ),
    ).toThrow(/Only left click/);
    expect(() => parseRelayClientMessage(JSON.stringify({ type: "input.key", key: "F5" }))).toThrow(
      /not allowed/,
    );
    expect(() =>
      parseRelayClientMessage(JSON.stringify({ type: "input.text", text: "line\nbreak" })),
    ).toThrow(/text input is invalid/);
    expect(() => parseRelayClientMessage("x".repeat(5000))).toThrow(/too large/);
    expect(() => parseRelayClientMessage("not-json")).toThrow(/valid JSON/);
  });

  it("validates auth ticket/session formats", () => {
    expect(() =>
      parseRelayClientMessage(JSON.stringify({ type: "auth", sessionId, ticket: "short" })),
    ).toThrow(/authentication message is invalid/);
  });
});
