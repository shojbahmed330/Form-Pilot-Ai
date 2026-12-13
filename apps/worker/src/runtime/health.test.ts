import { describe, expect, it } from "vitest";
import { createWorkerHealthServer, type WorkerHealthState } from "./health";

describe("worker health server", () => {
  it("serves health and readiness", async () => {
    const state: WorkerHealthState = {
      status: "ready",
      workerId: "worker-ai-1",
      pool: "ai",
      activeJobs: 0,
      startedAt: new Date("2026-12-13T00:00:00.000Z"),
    };
    const server = createWorkerHealthServer(state);
    const address = await server.start("127.0.0.1", 0);

    try {
      const health = await fetch(`http://127.0.0.1:${address.port}/health`);
      const ready = await fetch(`http://127.0.0.1:${address.port}/ready`);
      const missing = await fetch(`http://127.0.0.1:${address.port}/missing`);

      expect(health.status).toBe(200);
      expect(await health.json()).toMatchObject({
        status: "ok",
        worker_id: "worker-ai-1",
        pool: "ai",
        active_jobs: 0,
      });
      expect(ready.status).toBe(200);
      expect(await ready.json()).toMatchObject({
        status: "ready",
        worker_id: "worker-ai-1",
      });
      expect(missing.status).toBe(404);
    } finally {
      await server.stop();
    }
  });

  it("returns 503 when not ready", async () => {
    const state: WorkerHealthState = {
      status: "starting",
      workerId: "worker-ai-1",
      pool: "ai",
      activeJobs: 0,
      startedAt: new Date("2026-12-13T00:00:00.000Z"),
    };
    const server = createWorkerHealthServer(state);
    const address = await server.start("127.0.0.1", 0);

    try {
      const ready = await fetch(`http://127.0.0.1:${address.port}/ready`);
      expect(ready.status).toBe(503);
      expect(await ready.json()).toMatchObject({ status: "not_ready" });
    } finally {
      await server.stop();
    }
  });

  it("reports liveness but not readiness while stopping", async () => {
    const state: WorkerHealthState = {
      status: "stopping",
      workerId: "worker-ai-1",
      pool: "ai",
      activeJobs: 0,
      startedAt: new Date("2026-12-13T00:00:00.000Z"),
    };
    const server = createWorkerHealthServer(state);
    const address = await server.start("127.0.0.1", 0);

    try {
      const health = await fetch(`http://127.0.0.1:${address.port}/health`);
      const ready = await fetch(`http://127.0.0.1:${address.port}/ready`);

      expect(health.status).toBe(200);
      expect(ready.status).toBe(503);
      expect(await ready.json()).toMatchObject({ status: "not_ready" });
    } finally {
      await server.stop();
    }
  });
});
