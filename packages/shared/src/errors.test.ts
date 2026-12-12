import { describe, expect, it } from "vitest";
import { AppError, serializeError } from "./errors";

describe("AppError", () => {
  it("serializes the approved error envelope", () => {
    const error = new AppError("consent_required", "Consent is required.", {
      requestId: "req_123",
      details: { purpose: "ai_extraction" },
    });

    expect(error.status).toBe(422);
    expect(error.toJSON()).toEqual({
      error: {
        code: "consent_required",
        message: "Consent is required.",
        request_id: "req_123",
        details: { purpose: "ai_extraction" },
      },
    });
  });

  it("does not leak unknown errors", () => {
    expect(serializeError(new Error("database password leaked"), "req_456")).toEqual({
      error: {
        code: "internal_error",
        message: "An unexpected error occurred.",
        request_id: "req_456",
      },
    });
  });
});
