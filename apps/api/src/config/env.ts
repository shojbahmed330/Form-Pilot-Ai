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
  fallback: T[number],
  allowed: T,
  name: string,
): T[number] {
  const candidate = value ?? fallback;

  if (!allowed.includes(candidate as T[number])) {
    throw new Error(`${name} must be one of: ${allowed.join(", ")}.`);
  }

  return candidate as T[number];
}

export function parseApiEnv(env: Record<string, string | undefined>): ApiEnvironment {
  const nodeEnv = readEnum(env.NODE_ENV, "development", NODE_ENVIRONMENTS, "NODE_ENV");
  const logLevel = readEnum(env.LOG_LEVEL, "info", LOG_LEVELS, "LOG_LEVEL");
  const host = env.HOST?.trim() ?? "0.0.0.0";

  if (host.length === 0) {
    throw new Error("HOST must be a non-empty string.");
  }

  const rawPort = env.PORT ?? "3000";
  const port = Number(rawPort);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  return { nodeEnv, host, port, logLevel };
}

export function loadApiEnv(env: NodeJS.ProcessEnv = process.env): ApiEnvironment {
  return parseApiEnv(env);
}
