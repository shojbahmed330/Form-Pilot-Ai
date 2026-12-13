import { loadWorkerEnv } from "../config/env.js";

try {
  const env = loadWorkerEnv(process.env, "ai");
  const { startWorker } = await import("../runtime/start-worker.js");
  await startWorker({ pool: "ai", mode: "health-only", env });
} catch (error) {
  console.error("AI worker failed to start:", error instanceof Error ? error.name : "UnknownError");
  process.exit(1);
}
