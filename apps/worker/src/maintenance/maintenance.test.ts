import { describe, expect, it, vi } from "vitest";
import { parseMaintenanceWorkerEnv } from "../config/maintenance-env.js";
import { createSafeLogger } from "../observability/logger.js";
import { MaintenanceRuntime } from "./runtime.js";
import { SupabaseMaintenanceStore, type MaintenanceStore } from "./supabase-maintenance-store.js";

const validEnv = {
  SUPABASE_URL: "https://project.supabase.test",
  SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key-123456",
  MAINTENANCE_WORKER_ID: "maintenance-1",
  MAINTENANCE_HEALTH_HOST: "127.0.0.1",
  MAINTENANCE_HEALTH_PORT: "0",
  MAINTENANCE_INTERVAL_MS: "5000",
  LOG_LEVEL: "debug",
};

describe("maintenance worker", () => {
  it("parses strict config and rejects incomplete/unsafe values", () => {
    expect(parseMaintenanceWorkerEnv(validEnv)).toMatchObject({
      workerId: "maintenance-1",
      healthHost: "127.0.0.1",
      healthPort: 0,
      intervalMs: 5000,
      evidencePurgeLimit: 100,
      logLevel: "debug",
    });
    expect(() =>
      parseMaintenanceWorkerEnv({ ...validEnv, MAINTENANCE_WORKER_ID: "bad id" }),
    ).toThrow(/MAINTENANCE_WORKER_ID/);
    expect(() =>
      parseMaintenanceWorkerEnv({ ...validEnv, SUPABASE_URL: "http://project.supabase.test" }),
    ).toThrow(/HTTPS/i);
    expect(() =>
      parseMaintenanceWorkerEnv({ ...validEnv, MAINTENANCE_EVIDENCE_PURGE_LIMIT: "0" }),
    ).toThrow(/MAINTENANCE_EVIDENCE_PURGE_LIMIT/);
  });

  it("calls trusted expiry/retention RPCs with service-role headers and never leaks secrets", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith("/human_handoff_expire_due")) {
        return new Response(JSON.stringify({ ok: true, expired: 2 }), { status: 200 });
      }
      if (url.endsWith("/submit_authorization_expire_due")) {
        return new Response(JSON.stringify({ ok: true, expired: 1 }), { status: 200 });
      }
      if (url.endsWith("/submission_evidence_purge_due")) {
        return new Response(JSON.stringify({ ok: true, purged: 3 }), { status: 200 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const store = new SupabaseMaintenanceStore({
      url: validEnv.SUPABASE_URL,
      serviceRoleKey: validEnv.SUPABASE_SERVICE_ROLE_KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(store.expireHandoffs("2026-12-19T10:00:00.000Z")).resolves.toBe(2);
    await expect(store.expireSubmitAuthorizations("2026-12-19T10:00:00.000Z")).resolves.toBe(1);
    await expect(store.purgeDueEvidence("2026-12-19T10:00:00.000Z", 25)).resolves.toBe(3);

    expect(calls).toHaveLength(3);
    for (const call of calls) {
      const headers = call.init?.headers as Record<string, string>;
      expect(headers.apikey).toBe(validEnv.SUPABASE_SERVICE_ROLE_KEY);
      expect(call.url).not.toContain(validEnv.SUPABASE_SERVICE_ROLE_KEY);
    }
    const purgeBody = JSON.parse(String(calls[2]?.init?.body)) as Record<string, unknown>;
    expect(purgeBody).toEqual({
      p_limit: 25,
      p_now: "2026-12-19T10:00:00.000Z",
    });
  });

  it("runs a maintenance cycle, logs counts, and serves readiness/health", async () => {
    const store: MaintenanceStore = {
      expireHandoffs: vi.fn(async () => 2),
      expireSubmitAuthorizations: vi.fn(async () => 1),
      purgeDueEvidence: vi.fn(async () => 3),
    };
    const lines: string[] = [];
    const logger = createSafeLogger({
      service: "worker-maintenance",
      level: "debug",
      sink: { write: (line) => lines.push(line) },
    });
    const runtime = new MaintenanceRuntime(parseMaintenanceWorkerEnv(validEnv), {
      store,
      logger,
      now: () => new Date("2026-12-19T10:00:00.000Z"),
    });

    await runtime.start();
    try {
      const address = runtime.getHealthAddress();
      expect(address?.port).toBeGreaterThan(0);
      const health = await fetch(`http://127.0.0.1:${address!.port}/health`);
      expect(await health.json()).toMatchObject({ status: "ok", pool: "maintenance" });
      const ready = await fetch(`http://127.0.0.1:${address!.port}/ready`);
      expect(ready.status).toBe(200);

      await expect(runtime.runOnce()).resolves.toEqual({
        expiredHandoffs: 2,
        expiredAuthorizations: 1,
        purgedEvidence: 3,
      });
      expect(store.purgeDueEvidence).toHaveBeenCalledWith("2026-12-19T10:00:00.000Z", 100);
      expect(lines.join("")).toContain("maintenance.cycle.completed");
    } finally {
      await runtime.stop();
    }
  });
});
