import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseWorkerEnv } from "../config/env";
import { createSafeLogger } from "../observability/logger";
import { startWorker } from "./start-worker";

let bases: string[] = [];

afterEach(async () => {
  await Promise.all(bases.map((base) => rm(base, { recursive: true, force: true })));
  bases = [];
});

describe("worker runtime", () => {
  it("starts health, exposes identity, and cleans up on shutdown", async () => {
    const base = await mkdtemp(join(tmpdir(), "formpilot-worker-runtime-"));
    bases.push(base);
    const lines: string[] = [];
    const logger = createSafeLogger({
      service: "worker-ai",
      level: "debug",
      sink: { write: (line) => lines.push(line) },
    });
    const env = parseWorkerEnv(
      {
        WORKER_ID: "worker-ai-test",
        WORKER_HEALTH_HOST: "127.0.0.1",
        WORKER_HEALTH_PORT: "0",
        WORKER_TEMP_ROOT: base,
      },
      "ai",
    );
    const runtime = await startWorker({
      pool: "ai",
      mode: "health-only",
      env,
      logger,
      installSignalHandlers: false,
    });

    try {
      expect(runtime.identity).toMatchObject({
        workerId: "worker-ai-test",
        pool: "ai",
        version: "0.1.0",
      });
      expect(runtime.concurrency.maxConcurrency()).toBe(1);
      expect(await readdir(runtime.tempRoot)).toEqual([]);

      const health = await fetch(`http://127.0.0.1:${runtime.healthAddress.port}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toMatchObject({
        status: "ok",
        worker_id: "worker-ai-test",
        pool: "ai",
      });
    } finally {
      await Promise.all([runtime.shutdown("SIGTERM"), runtime.shutdown("SIGTERM")]);
    }

    expect(runtime.lifecycle.isShuttingDown()).toBe(true);
    await expect(access(runtime.tempRoot)).rejects.toBeDefined();
    expect(lines.join("")).toContain("worker.started");
    expect(lines.join("")).toContain("worker.stopped");
  });

  it("fails closed when job execution lacks authenticated dependencies", async () => {
    const env = parseWorkerEnv(
      {
        WORKER_ID: "worker-ai-test",
        WORKER_HEALTH_HOST: "127.0.0.1",
        WORKER_HEALTH_PORT: "0",
      },
      "ai",
    );

    await expect(
      startWorker({ pool: "ai", mode: "job-execution", env, installSignalHandlers: false }),
    ).rejects.toThrow(/Authenticated identity resolver, API client, and context boundary/);
  });
});
