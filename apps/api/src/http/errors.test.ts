import { describe, expect, it } from "vitest";
import { ApiError, toErrorResponse } from "./errors";

describe("ApiError", () => {
  it("serializes the approved error envelope", () => {
    const error = new ApiError("forbidden", "Staff access is required.", {
      details: { reason: "principal_type" },
    });

    expect(error.status).toBe(403);
    expect(error.toBody("req_123")).toEqual({
      error: {
        code: "forbidden",
        message: "Staff access is required.",
        request_id: "req_123",
        details: { reason: "principal_type" },
      },
    });
  });

  it("maps validation errors to 400", () => {
    expect(new ApiError("validation_error", "Request validation failed.").status).toBe(400);
  });

  it("does not leak unknown error details", () => {
    const response = toErrorResponse(
      new Error("SUPABASE_SERVICE_ROLE_KEY=secret-value"),
      "req_456",
    );

    expect(response.statusCode).toBe(500);
    expect(response.body).toEqual({
      error: {
        code: "internal_error",
        message: "An unexpected error occurred.",
        request_id: "req_456",
      },
    });
    expect(JSON.stringify(response.body)).not.toContain("secret-value");
  });
});
