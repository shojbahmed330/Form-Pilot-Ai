import { parseBrowserRuntimeConfig } from "../config/browser-env.js";
import { loadWorkerEnv } from "../config/env.js";
import { createBrowserWorkerConfig, createBrowserWorkerRuntime } from "./bootstrap.js";

try {
  const env = loadWorkerEnv(process.env, "browser");
  const browserRuntime = parseBrowserRuntimeConfig(process.env);
  const runtime = createBrowserWorkerRuntime(createBrowserWorkerConfig(env), {
    browserRuntime,
  });

  await runtime.start();

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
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
    "Browser worker failed to start:",
    error instanceof Error ? error.name : "UnknownError",
  );
  process.exit(1);
}
