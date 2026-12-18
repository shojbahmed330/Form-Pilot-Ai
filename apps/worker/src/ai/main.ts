import { loadWorkerEnv } from "../config/env.js";
import { createAiWorkerConfig, createAiWorkerRuntime } from "./bootstrap.js";

try {
  const env = loadWorkerEnv(process.env, "ai");
  const runtime = createAiWorkerRuntime(createAiWorkerConfig(env));

  await runtime.start();

  let shuttingDown = false;

  const shutdown = (): void => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;

    void runtime
      .stop()
      .then(() => {
        process.exit(0);
      })
      .catch(() => {
        process.exit(1);
      });
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch (error) {
  console.error("AI worker failed to start:", error instanceof Error ? error.name : "UnknownError");
  process.exit(1);
}
