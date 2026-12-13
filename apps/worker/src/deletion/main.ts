import { parseDeletionWorkerEnv } from "../config/deletion-env.js";
import { createDeletionRuntime } from "./bootstrap.js";

try {
  const config = parseDeletionWorkerEnv(process.env);
  const runtime = createDeletionRuntime(config);

  await runtime.start();

  let shuttingDown = false;

  const shutdown = (signal: string): void => {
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
    void signal;
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
} catch (error) {
  console.error(
    "Deletion worker failed to start:",
    error instanceof Error ? error.message : "UnknownError",
  );
  process.exit(1);
}
