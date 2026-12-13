export const NODE_ENVIRONMENTS = ["development", "test", "production"] as const;
export type NodeEnvironment = (typeof NODE_ENVIRONMENTS)[number];

export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type ApiEnvironment = {
  nodeEnv: NodeEnvironment;
  host: string;
  port: number;
  logLevel: LogLevel;
};

function readEnum<T extends readonly string[]>(
  value: string | undefined,
  allowed: T,
  name: string,
): T[number] {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${name} is required.`);
  }

  const candidate = value.trim();

  if (!allowed.includes(candidate as T[number])) {
    throw new Error(`${name} must be one of: ${allowed.join(", ")}.`);
  }

  return candidate as T[number];
}

export function parseApiEnv(env: Record<string, string | undefined>): ApiEnvironment {
  const nodeEnv = readEnum(env.NODE_ENV, NODE_ENVIRONMENTS, "NODE_ENV");
  const logLevel = readEnum(env.LOG_LEVEL, LOG_LEVELS, "LOG_LEVEL");
  const host = env.HOST?.trim();

  if (host === undefined || host.length === 0) {
    throw new Error("HOST is required.");
  }

  const rawPort = env.PORT?.trim();

  if (rawPort === undefined || rawPort.length === 0) {
    throw new Error("PORT is required.");
  }

  const port = Number(rawPort);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  return { nodeEnv, host, port, logLevel };
}

export function loadApiEnv(env: NodeJS.ProcessEnv = process.env): ApiEnvironment {
  return parseApiEnv(env);
}
