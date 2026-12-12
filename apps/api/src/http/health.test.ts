import { describe, expect, it } from "vitest";
import { buildHealthResponse, buildReadinessResponse } from "./health";

describe("health responses", () => {
  it("builds a stable health response", () => {
    expect(buildHealthResponse(new Date("2026-12-13T00:00:00.000Z"), "req_123")).toEqual({
      status: "ok",
      service: "formpilot-api",
      version: "0.1.0",
      timestamp: "2026-12-13T00:00:00.000Z",
      request_id: "req_123",
    });
  });

  it("marks readiness ready when every check is ok", () => {
    expect(buildReadinessResponse({ process: "ok" }, "req_123")).toEqual({
      status: "ready",
      checks: { process: "ok" },
      request_id: "req_123",
    });
  });

  it("marks readiness not ready when any check is degraded", () => {
    expect(buildReadinessResponse({ process: "ok", database: "degraded" }, "req_123")).toEqual({
      status: "not_ready",
      checks: { process: "ok", database: "degraded" },
      request_id: "req_123",
    });
  });
});
