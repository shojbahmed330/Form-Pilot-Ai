import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const APP_DIR = path.join(PACKAGE_ROOT, "app");
export const ENV_PATH = path.join(PACKAGE_ROOT, ".env");
export const RUN_DIR = path.join(PACKAGE_ROOT, ".run");
export const LOGS_DIR = path.join(PACKAGE_ROOT, "logs");
export const LOG_PATH = path.join(LOGS_DIR, "browser-worker.log");
export const GUIDE_PATH = path.join(PACKAGE_ROOT, "guide-bn.txt");
export const SUPERVISOR_PATH = path.join(PACKAGE_ROOT, "browser-worker-supervisor.cjs");
export const TOOLS_DIR = path.join(PACKAGE_ROOT, "tools");
export const DEFAULT_API_BASE_URL = "https://formpilot-api-ecor.onrender.com";
export const DEFAULT_WORKER_ID = "shop-pc-1";
export const DEFAULT_HEALTH_PORT = "3002";

export function parseEnvText(text) {
  const result = {};
  const source = String(text ?? "").replace(/^\uFEFF/, "");
  for (const rawLine of source.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    let line = trimmed;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const equals = line.indexOf("=");
    if (equals <= 0) continue;
    const key = line.slice(0, equals).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(equals + 1).trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      const closing = value.indexOf(quote, 1);
      value = closing > 0 ? value.slice(1, closing) : value.slice(1);
    } else {
      const comment = value.indexOf(" #");
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    result[key] = value;
  }
  return result;
}

export function readEnvFile() {
  if (!existsSync(ENV_PATH)) return {};
  try {
    return parseEnvText(readFileSync(ENV_PATH, "utf8"));
  } catch {
    return {};
  }
}

/**
 * Line-preserving .env update: existing keys are replaced in place, comments
 * and unrelated lines (including ignored Render API-only values) are kept, and
 * missing keys are appended.
 */
export function updateEnvFile(updates) {
  const existingText = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8") : "";
  const lines = existingText.replace(/^\uFEFF/, "").split(/\r?\n/);
  const pending = new Map(Object.entries(updates));
  const out = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      out.push(raw);
      continue;
    }
    const exportPrefix = trimmed.startsWith("export ") ? "export " : "";
    const body = trimmed.slice(exportPrefix.length);
    const equals = body.indexOf("=");
    if (equals <= 0) {
      out.push(raw);
      continue;
    }
    const key = body.slice(0, equals).trim();
    if (pending.has(key)) {
      out.push(`${key}=${String(pending.get(key)).replace(/\r?\n/g, " ")}`);
      pending.delete(key);
    } else {
      out.push(raw);
    }
  }
  for (const [key, value] of pending) {
    out.push(`${key}=${String(value).replace(/\r?\n/g, " ")}`);
  }
  const text = `${out.join("\n").replace(/\n+$/, "")}\n`;
  mkdirSync(PACKAGE_ROOT, { recursive: true });
  const temp = `${ENV_PATH}.tmp`;
  writeFileSync(temp, text, { encoding: "utf8" });
  try {
    renameSync(temp, ENV_PATH);
  } catch {
    writeFileSync(ENV_PATH, text, { encoding: "utf8" });
    try {
      rmSync(temp, { force: true });
    } catch {
      // Best effort cleanup.
    }
  }
}

export function isValidWorkerToken(value) {
  return typeof value === "string" && value.length >= 32 && !/\s/.test(value);
}

export function healthPort(env = readEnvFile()) {
  const raw = env.WORKER_HEALTH_PORT?.trim();
  return raw && /^\d+$/.test(raw) ? raw : DEFAULT_HEALTH_PORT;
}

export function healthUrl(env = readEnvFile()) {
  return `http://127.0.0.1:${healthPort(env)}/health`;
}

export async function checkHealth(env = readEnvFile(), timeoutMs = 1500) {
  try {
    const response = await fetch(healthUrl(env), { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const body = await response.json();
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForHealth(env, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const health = await checkHealth(env, 1500);
    if (health !== null) return health;
    await sleep(500);
  }
  return null;
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && typeof error === "object" && error.code === "EPERM");
  }
}

export function stopWorker() {
  const stopped = [];
  for (const name of ["worker.pid", "supervisor.pid"]) {
    const file = path.join(RUN_DIR, name);
    if (!existsSync(file)) continue;
    const pid = Number(readFileSync(file, "utf8").trim());
    if (Number.isInteger(pid) && pid > 0 && isAlive(pid)) {
      try {
        process.kill(pid);
        stopped.push(pid);
      } catch {
        // Process may have exited between check and kill.
      }
    }
    try {
      rmSync(file, { force: true });
    } catch {
      // Best effort cleanup.
    }
  }
  return stopped;
}

export function spawnSupervisor() {
  mkdirSync(RUN_DIR, { recursive: true });
  mkdirSync(LOGS_DIR, { recursive: true });
  const child = spawn(process.execPath, [SUPERVISOR_PATH, "--env", ".env"], {
    cwd: PACKAGE_ROOT,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: process.env,
  });
  child.unref();
  return child.pid;
}

export function installChromium({ silent = false } = {}) {
  const result = spawnSync("cmd.exe", ["/d", "/s", "/c", "npx playwright install chromium"], {
    cwd: APP_DIR,
    stdio: silent ? "ignore" : "inherit",
    windowsHide: true,
    env: { ...process.env, npm_config_update_notifier: "false" },
  });
  return result.status === 0;
}

export function runPowerShell(scriptName, extraArgs = []) {
  const scriptPath = path.join(TOOLS_DIR, scriptName);
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      scriptPath,
      "-PackageRoot",
      PACKAGE_ROOT,
      ...extraArgs,
    ],
    { cwd: PACKAGE_ROOT, stdio: "inherit", windowsHide: true },
  );
  return result.status === 0;
}
