import { loadWorkerEnv } from "../config/env.js";

try {
  const env = loadWorkerEnv(process.env, "browser");
  const { startWorker } = await import("../runtime/start-worker.js");
  await startWorker({ pool: "browser", mode: "health-only", env });
} catch (error) {
  console.error(
    "Browser worker failed to start:",
    error instanceof Error ? error.name : "UnknownError",
  );
  process.exit(1);
}
