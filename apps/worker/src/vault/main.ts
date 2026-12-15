import { parseVaultWorkerEnv } from "../config/vault-env.js";
import { createVaultScanRuntime } from "./bootstrap.js";

try {
  const config = parseVaultWorkerEnv(process.env);
  const runtime = createVaultScanRuntime(config);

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
  console.error(
    "Vault scan worker failed to start:",
    error instanceof Error ? error.message : "UnknownError",
  );
  process.exit(1);
}
