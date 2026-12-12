export type HealthResponse = {
  status: "ok";
  service: "formpilot-api";
  version: "0.1.0";
  timestamp: string;
  request_id: string;
};

export type ReadinessCheckStatus = "ok" | "degraded";
export type ReadinessChecks = Record<string, ReadinessCheckStatus>;

export type ReadinessResponse = {
  status: "ready" | "not_ready";
  checks: ReadinessChecks;
  request_id: string;
};

export function buildHealthResponse(now: Date, requestId: string): HealthResponse {
  return {
    status: "ok",
    service: "formpilot-api",
    version: "0.1.0",
    timestamp: now.toISOString(),
    request_id: requestId,
  };
}

export function buildReadinessResponse(
  checks: ReadinessChecks,
  requestId: string,
): ReadinessResponse {
  const ready = Object.values(checks).every((status) => status === "ok");

  return {
    status: ready ? "ready" : "not_ready",
    checks,
    request_id: requestId,
  };
}
