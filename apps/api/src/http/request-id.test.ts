import { describe, expect, it } from "vitest";
import { createRequestId, resolveRequestId } from "./request-id";

describe("request IDs", () => {
  it("generates a req_ prefixed identifier", () => {
    expect(createRequestId()).toMatch(/^req_[0-9a-f-]{36}$/);
  });

  it("preserves a valid client request ID", () => {
    expect(resolveRequestId("client-request-123")).toBe("client-request-123");
  });

  it("replaces an invalid client request ID", () => {
    const requestId = resolveRequestId("not a valid id");

    expect(requestId).not.toBe("not a valid id");
    expect(requestId).toMatch(/^req_/);
  });

  it("rejects CR/LF and oversized request IDs", () => {
    expect(resolveRequestId("valid-id\r\nX-Evil: 1")).toMatch(/^req_/);
    expect(resolveRequestId("a".repeat(129))).toMatch(/^req_/);
    expect(resolveRequestId("a".repeat(128))).toBe("a".repeat(128));
  });

  it("uses the first value when a header is repeated", () => {
    expect(resolveRequestId(["client-request-123", "client-request-456"])).toBe(
      "client-request-123",
    );
  });
});
