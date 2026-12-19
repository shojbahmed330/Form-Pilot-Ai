export type BrowserRuntimeConfig = {
  enabled: boolean;
  headless: boolean;
  navigationTimeoutMs: number;
  actionTimeoutMs: number;
  submitTimeoutMs: number;
};

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim().length === 0) return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error("BROWSER_RUNTIME boolean configuration is invalid.");
}

function parseTimeout(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw.length === 0) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 500 || value > 120_000) {
    throw new Error(`${name} must be an integer between 500 and 120000.`);
  }
  return value;
}

/**
 * Playwright browser runtime is approved for the browser worker; it is enabled
 * by default for this pool and can be explicitly disabled with
 * BROWSER_RUNTIME_ENABLED=false. Binary/launch failures still fail closed.
 */
export function parseBrowserRuntimeConfig(
  env: Record<string, string | undefined>,
): BrowserRuntimeConfig {
  return {
    enabled: parseBoolean(env.BROWSER_RUNTIME_ENABLED, true),
    headless: parseBoolean(env.BROWSER_HEADLESS, true),
    navigationTimeoutMs: parseTimeout(env, "BROWSER_NAVIGATION_TIMEOUT_MS", 20_000),
    actionTimeoutMs: parseTimeout(env, "BROWSER_ACTION_TIMEOUT_MS", 20_000),
    submitTimeoutMs: parseTimeout(env, "BROWSER_SUBMIT_TIMEOUT_MS", 30_000),
  };
}
