import { hostname, tmpdir } from "node:os";
import type { WorkerPool } from "@formpilot/shared/job-token";

export const WORKER_LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type WorkerLogLevel = (typeof WORKER_LOG_LEVELS)[number];

const WORKER_CONFIG_ENV = [
  "WORKER_ID",
  "WORKER_POOL",
  "WORKER_INSTANCE_ID",
  "WORKER_CONCURRENCY",
  "WORKER_HEALTH_HOST",
  "WORKER_HEALTH_PORT",
  "WORKER_JOB_TIMEOUT_MS",
  "WORKER_TEMP_ROOT",
  "WORKER_API_BASE_URL",
  "WORKER_API_TOKEN_FILE",
  "WORKER_API_TIMEOUT_MS",
  "BROWSER_RUNTIME_ENABLED",
  "BROWSER_HEADLESS",
  "BROWSER_NAVIGATION_TIMEOUT_MS",
  "BROWSER_ACTION_TIMEOUT_MS",
  "BROWSER_SUBMIT_TIMEOUT_MS",
  "LOG_LEVEL",
  "NODE_ENV",
].map((name) => name.toUpperCase());

// AI worker only: provider configuration consumed by the local OpenRouter
// adapter (ZDR-routed). Browser workers still reject all of these variables.
const AI_WORKER_PROVIDER_ENV = [
  "AI_PROVIDER_ENABLED",
  "AI_PROVIDER_BASE_URL",
  "AI_PROVIDER_MODEL",
  "AI_PROVIDER_API_KEY",
  "OPENROUTER_API_KEY",
  "AI_PROVIDER_TIMEOUT_MS",
  "AI_PROVIDER_PROMPT_VERSION",
  "AI_PROVIDER_SITE_URL",
  "AI_PROVIDER_APP_NAME",
  "AI_PROVIDER_MAX_RESPONSE_BYTES",
  "AI_PROVIDER_ALLOWED_PROVIDERS",
].map((name) => name.toUpperCase());

const RUNTIME_ENV = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "LC_CTYPE",
  "LC_MESSAGES",
  "TZ",
  "HOSTNAME",
  "PWD",
  "OLDPWD",
  "SHLVL",
  "_",
  "TERM",
  "COLORTERM",
  "NO_COLOR",
  "FORCE_COLOR",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "PROGRAMDATA",
  "APPDATA",
  "LOCALAPPDATA",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "USERNAME",
  "USERDOMAIN",
  "USERDNSDOMAIN",
  "COMPUTERNAME",
  "LOGONSERVER",
  "SESSIONNAME",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "PROCESSOR_IDENTIFIER",
  "PROCESSOR_LEVEL",
  "PROCESSOR_REVISION",
  "OS",
  "PUBLIC",
  "ALLUSERSPROFILE",
  "COMMONPROGRAMFILES",
  "COMMONPROGRAMFILES(X86)",
  "COMMONPROGRAMW6432",
  "DRIVERDATA",
  "PSMODULEPATH",
  "CI",
  "GITHUB_ACTIONS",
  "GITHUB_ACTOR",
  "GITHUB_REPOSITORY",
  "GITHUB_WORKFLOW",
  "GITHUB_RUN_ID",
  "GITHUB_RUN_NUMBER",
  "GITHUB_SHA",
  "GITHUB_REF",
  "GITHUB_WORKSPACE",
  "RUNNER_OS",
  "RUNNER_ARCH",
  "RUNNER_TEMP",
  "RUNNER_TOOL_CACHE",
  "RUNNER_NAME",
  "RUNNER_WORKSPACE",
  "PNPM_HOME",
  "PLAYWRIGHT_BROWSERS_PATH",
].map((name) => name.toUpperCase());

const FORBIDDEN_DB_ENV = [
  "DATABASE_URL",
  "DIRECT_URL",
  "SUPABASE_DB_URL",
  "SUPABASE_DB_PASSWORD",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_JWT_SECRET",
  "SUPABASE_ACCESS_TOKEN",
  "SUPABASE_ANON_KEY",
  "PGPASSWORD",
  "PGUSER",
  "PGHOST",
  "PGDATABASE",
  "PGPORT",
  "MYSQL_PWD",
  "REDIS_URL",
  "MONGO_URL",
].map((name) => name.toUpperCase());

const FORBIDDEN_AI_ENV = [
  "AI_PROVIDER_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_AI_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "AZURE_CLIENT_SECRET",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "MISTRAL_API_KEY",
  "COHERE_API_KEY",
  "HUGGINGFACE_API_KEY",
  "HF_TOKEN",
  "REPLICATE_API_TOKEN",
  "TOGETHER_API_KEY",
  "FIREWORKS_API_KEY",
  "GROQ_API_KEY",
  "PERPLEXITY_API_KEY",
  "DEEPSEEK_API_KEY",
  "XAI_API_KEY",
  "OPENROUTER_API_KEY",
  "DATABRICKS_TOKEN",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
].map((name) => name.toUpperCase());

const FORBIDDEN_DB_PATTERNS = [
  /^(DATABASE|DB|POSTGRES|PG|MYSQL|MONGO|MONGODB|REDIS|SUPABASE|SNOWFLAKE|CLICKHOUSE|MSSQL|ORACLE).*(URL|URI|HOST|PORT|USER|PASSWORD|SECRET|KEY|TOKEN|DSN|CONNECTION_STRING)$/i,
] as const;

const FORBIDDEN_AI_PATTERNS = [
  /(OPENAI|ANTHROPIC|GEMINI|GOOGLE|AZURE|MISTRAL|COHERE|HUGGINGFACE|HF|REPLICATE|TOGETHER|FIREWORKS|GROQ|PERPLEXITY|DEEPSEEK|XAI|OPENROUTER|DATABRICKS).*(API_?KEY|KEY|TOKEN|SECRET|URI|URL|DSN|CONNECTION_STRING|PASSWORD)$/i,
  /^(AI_|LLM_|MODEL_).*(KEY|TOKEN|SECRET|URI|URL|DSN|CONNECTION_STRING|PASSWORD)$/i,
] as const;

const GENERIC_SECRET_PATTERN =
  /(?:^|_)(KEY|TOKEN|SECRET|PASSWORD|PASSWD|URI|DSN|CONNECTION_STRING|CREDENTIALS|PRIVATE_KEY)$/i;

const ALLOWED_ENV = new Set([...WORKER_CONFIG_ENV, ...RUNTIME_ENV]);

export type WorkerEnvironment = {
  workerId: string;
  pool: WorkerPool;
  instanceId: string;
  concurrency: number;
  healthHost: string;
  healthPort: number;
  jobTimeoutMs: number;
  logLevel: WorkerLogLevel;
  tempRoot: string;
};

function isAllowedRuntimeVariable(name: string): boolean {
  const upper = name.toUpperCase();

  return ALLOWED_ENV.has(upper) || upper.startsWith("LC_");
}

function isForbiddenVariable(name: string): boolean {
  const upper = name.toUpperCase();

  return (
    FORBIDDEN_DB_ENV.includes(upper) ||
    FORBIDDEN_AI_ENV.includes(upper) ||
    FORBIDDEN_DB_PATTERNS.some((pattern) => pattern.test(name)) ||
    FORBIDDEN_AI_PATTERNS.some((pattern) => pattern.test(name)) ||
    GENERIC_SECRET_PATTERN.test(name)
  );
}

export function findEnvironmentViolations(
  env: Record<string, string | undefined>,
  pool?: WorkerPool,
): string[] {
  const violations = new Set<string>();

  for (const [name, value] of Object.entries(env)) {
    if ((value ?? "").trim().length === 0) {
      continue;
    }

    if (pool === "ai" && AI_WORKER_PROVIDER_ENV.includes(name.toUpperCase())) {
      continue;
    }

    if (isForbiddenVariable(name) || !isAllowedRuntimeVariable(name)) {
      violations.add(name);
    }
  }

  return [...violations].sort();
}

function rejectEnvironmentViolations(
  env: Record<string, string | undefined>,
  pool: WorkerPool,
): void {
  const violations = findEnvironmentViolations(env, pool);

  if (violations.length > 0) {
    throw new Error(`${pool} worker rejected environment variables: ${violations.join(", ")}.`);
  }
}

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

function parseInteger(value: string | undefined, fallback: number, name: string): number {
  const candidate = value ?? String(fallback);
  const parsed = Number(candidate);

  if (!Number.isInteger(parsed)) {
    throw new Error(`${name} must be an integer.`);
  }

  return parsed;
}

export function parseWorkerEnv(
  env: Record<string, string | undefined>,
  expectedPool: WorkerPool,
): WorkerEnvironment {
  rejectEnvironmentViolations(env, expectedPool);

  const workerId = env.WORKER_ID?.trim();

  if (workerId === undefined || workerId.length === 0) {
    throw new Error("WORKER_ID is required.");
  }

  const configuredPool = env.WORKER_POOL?.trim();

  if (configuredPool !== undefined && configuredPool !== expectedPool) {
    throw new Error(`WORKER_POOL must be ${expectedPool} for this entrypoint.`);
  }

  const instanceId = env.WORKER_INSTANCE_ID?.trim() ?? hostname();

  if (instanceId.length === 0) {
    throw new Error("WORKER_INSTANCE_ID must be a non-empty string.");
  }

  const concurrency = parseInteger(env.WORKER_CONCURRENCY, 1, "WORKER_CONCURRENCY");

  if (concurrency < 1) {
    throw new Error("WORKER_CONCURRENCY must be positive.");
  }

  if (expectedPool === "browser" && concurrency !== 1) {
    throw new Error("WORKER_CONCURRENCY must be 1 for the Browser Worker.");
  }

  const healthHost = env.WORKER_HEALTH_HOST?.trim() ?? "0.0.0.0";

  if (healthHost.length === 0) {
    throw new Error("WORKER_HEALTH_HOST must be a non-empty string.");
  }

  const healthPort = parseInteger(env.WORKER_HEALTH_PORT, 3001, "WORKER_HEALTH_PORT");

  if (healthPort < 0 || healthPort > 65535) {
    throw new Error("WORKER_HEALTH_PORT must be between 0 and 65535.");
  }

  const jobTimeoutMs = parseInteger(env.WORKER_JOB_TIMEOUT_MS, 900_000, "WORKER_JOB_TIMEOUT_MS");

  if (jobTimeoutMs < 1 || jobTimeoutMs > 900_000) {
    throw new Error("WORKER_JOB_TIMEOUT_MS must be between 1 and 900000.");
  }

  const logLevel = readEnum(env.LOG_LEVEL, "info", WORKER_LOG_LEVELS, "LOG_LEVEL");
  const tempRoot = env.WORKER_TEMP_ROOT?.trim() ?? tmpdir();

  if (tempRoot.length === 0) {
    throw new Error("WORKER_TEMP_ROOT must be a non-empty string.");
  }

  return {
    workerId,
    pool: expectedPool,
    instanceId,
    concurrency,
    healthHost,
    healthPort,
    jobTimeoutMs,
    logLevel,
    tempRoot,
  };
}

/**
 * Validate and remove rejected variables from the provided environment object
 * before application modules are loaded.
 *
 * Removing variables from this object does not prove operating-system-level
 * process isolation. The current entrypoints pass process.env.
 */
export function prepareWorkerEnv(
  env: Record<string, string | undefined>,
  expectedPool: WorkerPool,
): WorkerEnvironment {
  const violations = findEnvironmentViolations(env, expectedPool);

  for (const name of violations) {
    delete env[name];
  }

  if (violations.length > 0) {
    throw new Error(
      `${expectedPool} worker rejected environment variables: ${violations.join(", ")}.`,
    );
  }

  return parseWorkerEnv(env, expectedPool);
}

export function loadWorkerEnv(
  env: NodeJS.ProcessEnv = process.env,
  expectedPool: WorkerPool,
): WorkerEnvironment {
  return prepareWorkerEnv(env, expectedPool);
}
