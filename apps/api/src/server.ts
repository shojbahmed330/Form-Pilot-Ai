import { buildApp } from "./app.js";
import { loadApiEnv } from "./config/env.js";
import { loadDocumentRequestDependencies } from "./document-requests/runtime.js";
import { loadDocumentAccessDependencies } from "./documents/runtime.js";
import { createLoggerOptions } from "./observability/logger.js";

const env = loadApiEnv();
const documentAccess = loadDocumentAccessDependencies(process.env);
const documentRequests = loadDocumentRequestDependencies(process.env);
const app = buildApp({
  logger: createLoggerOptions(env.logLevel),
  ...(documentAccess === undefined ? {} : { documentAccess }),
  ...(documentRequests === undefined ? {} : { documentRequests }),
});

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, "Shutting down API");

  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error(
      { errorName: error instanceof Error ? error.name : "UnknownError" },
      "API shutdown failed",
    );
    process.exit(1);
  }
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  await app.listen({ host: env.host, port: env.port });
} catch (error) {
  app.log.error(
    { errorName: error instanceof Error ? error.name : "UnknownError" },
    "API failed to start",
  );
  process.exit(1);
}
