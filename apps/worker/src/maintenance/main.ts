import { parseMaintenanceWorkerEnv } from "../config/maintenance-env.js";
import { MaintenanceRuntime } from "./runtime.js";

try {
  const config = parseMaintenanceWorkerEnv(process.env);
  const runtime = new MaintenanceRuntime(config);
  await runtime.start();

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void runtime
      .stop()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch (error) {
  console.error(
    "Maintenance worker failed to start:",
    error instanceof Error ? error.message : "UnknownError",
  );
  process.exit(1);
}
