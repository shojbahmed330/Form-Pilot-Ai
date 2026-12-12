import type { FastifyServerOptions } from "fastify";
import { REDACT_CENSOR, REDACT_PATHS, redactSensitiveLogObject } from "./redact.js";

export function createLoggerOptions(level: string): NonNullable<FastifyServerOptions["logger"]> {
  return {
    level,
    redact: {
      paths: [...REDACT_PATHS],
      censor: REDACT_CENSOR,
    },
    formatters: {
      log: redactSensitiveLogObject,
    },
  };
}
