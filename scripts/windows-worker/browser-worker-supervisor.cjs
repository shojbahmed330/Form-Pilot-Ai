#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/*
 * Windows Browser Worker supervisor.
 *
 * - Loads `scripts/windows-worker/.env` (never printed, never committed).
 * - Converts WORKER_API_TOKEN into a local token file so the strict worker env
 *   loader does not receive secrets through its environment.
 * - Passes only the allowlisted worker configuration to the child process:
 *   Render API-only secrets (SUPABASE_*, WORKER_JOB_TOKEN_PRIVATE_KEY, ...)
 *   are ignored and never forwarded.
 * - Restarts the worker automatically if it exits or crashes.
 */
"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DEFAULT_API_BASE_URL = "https://formpilot-api-ecor.onrender.com";
const DEFAULT_WORKER_ID = "shop-pc-1";
const SUPERVISOR_VERSION = "1.0.0";

// Environment variables that may be inherited by the worker process. This
// mirrors the worker's own strict allowlist plus harmless Windows runtime vars.
const SAFE_RUNTIME_ENV_KEYS = [
  "SystemRoot",
  "windir",
  "SystemDrive",
  "ComSpec",
  "PATHEXT",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "HOMEDRIVE",
  "HOMEPATH",
  "USERNAME",
  "USERDOMAIN",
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
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "COMMONPROGRAMFILES",
  "COMMONPROGRAMFILES(X86)",
  "COMMONPROGRAMW6432",
  "TZ",
  "LANG",
  "LC_ALL",
];

// Render API secrets that owners often copy along; the browser worker does
// not need them (it only calls the API with the worker token) and they are
// intentionally dropped instead of being passed to the child environment.
const IGNORED_API_ONLY_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "WORKER_JOB_TOKEN_PRIVATE_KEY",
  "WORKER_JOB_TOKEN_KID",
  "WORKER_JOB_TOKEN_TTL_SECONDS",
  "OPENROUTER_API_KEY",
  "AI_PROVIDER_API_KEY",
  "QRPRINT_ADMIN_TOKEN",
  "QRPRINT_STORAGE_KEY",
  "EMAIL_API_KEY",
  "RESEND_API_KEY",
  "SMS_BANGLADESH_PASSWORD",
];

function parseEnvFile(text) {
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

function valueOr(fileEnv, key, fallback) {
  const raw = fileEnv[key];
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : fallback;
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && typeof error === "object" && error.code === "EPERM";
  }
}

/**
 * Builds the strict child environment from `.env` values. Pure-ish helper
 * exported for tests; token writing is done separately by `writeTokenFile`.
 */
function buildWorkerEnv(fileEnv, options = {}) {
  const scriptDir = options.scriptDir ?? __dirname;
  const runDir = options.runDir ?? path.join(scriptDir, ".run");
  const baseEnv = options.baseEnv ?? process.env;
  const hostname = options.hostname ?? os.hostname();
  const tokenFileConfigured = valueOr(fileEnv, "WORKER_API_TOKEN_FILE", "");
  const rawToken = valueOr(fileEnv, "WORKER_API_TOKEN", "");
  const tokenFile = tokenFileConfigured
    ? path.resolve(tokenFileConfigured)
    : path.join(runDir, "worker-api-token.txt");

  if (tokenFileConfigured.length === 0) {
    if (rawToken.length === 0) {
      throw new Error(
        "WORKER_API_TOKEN is missing in scripts/windows-worker/.env. Copy it from the Render formpilot-api Environment page (or set WORKER_API_TOKEN_FILE).",
      );
    }
    if (rawToken.length < 32 || /\s/.test(rawToken)) {
      throw new Error("WORKER_API_TOKEN must be at least 32 characters without spaces.");
    }
  }

  const env = {};
  for (const key of SAFE_RUNTIME_ENV_KEYS) {
    if (typeof baseEnv[key] === "string" && baseEnv[key].length > 0) env[key] = baseEnv[key];
  }
  const nodeDir = path.dirname(process.execPath);
  env.PATH = [nodeDir, baseEnv.PATH].filter(Boolean).join(";");
  env.PATHEXT = baseEnv.PATHEXT || ".COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC";
  env.TEMP = valueOr(fileEnv, "WORKER_TEMP_ROOT", env.TEMP || os.tmpdir());
  env.TMP = env.TEMP;

  const apiBaseUrl = valueOr(fileEnv, "WORKER_API_BASE_URL", DEFAULT_API_BASE_URL).replace(
    /\/+$/,
    "",
  );
  if (
    !/^https:\/\//i.test(apiBaseUrl) &&
    !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(apiBaseUrl)
  ) {
    throw new Error(
      "WORKER_API_BASE_URL must be HTTPS (localhost HTTP is allowed for local tests).",
    );
  }

  const requestedPool = valueOr(fileEnv, "WORKER_POOL", "browser");
  const tempRoot = valueOr(
    fileEnv,
    "WORKER_TEMP_ROOT",
    path.join(env.LOCALAPPDATA || os.tmpdir(), "FormPilotWorker", "temp"),
  );
  env.WORKER_ID = valueOr(fileEnv, "WORKER_ID", DEFAULT_WORKER_ID);
  env.WORKER_POOL = "browser";
  env.WORKER_INSTANCE_ID = valueOr(
    fileEnv,
    "WORKER_INSTANCE_ID",
    hostname || env.COMPUTERNAME || "unknown-host",
  );
  env.WORKER_CONCURRENCY = "1";
  env.WORKER_HEALTH_HOST = valueOr(fileEnv, "WORKER_HEALTH_HOST", "127.0.0.1");
  env.WORKER_HEALTH_PORT = valueOr(fileEnv, "WORKER_HEALTH_PORT", "3002");
  env.WORKER_JOB_TIMEOUT_MS = valueOr(fileEnv, "WORKER_JOB_TIMEOUT_MS", "900000");
  env.WORKER_TEMP_ROOT = tempRoot;
  env.LOG_LEVEL = valueOr(fileEnv, "LOG_LEVEL", "info");
  env.WORKER_API_BASE_URL = apiBaseUrl;
  env.WORKER_API_TOKEN_FILE = tokenFile;
  env.WORKER_API_TIMEOUT_MS = valueOr(fileEnv, "WORKER_API_TIMEOUT_MS", "30000");
  env.BROWSER_RUNTIME_ENABLED = valueOr(fileEnv, "BROWSER_RUNTIME_ENABLED", "true");
  env.BROWSER_HEADLESS = valueOr(fileEnv, "BROWSER_HEADLESS", "true");
  env.BROWSER_NAVIGATION_TIMEOUT_MS = valueOr(fileEnv, "BROWSER_NAVIGATION_TIMEOUT_MS", "25000");
  env.BROWSER_ACTION_TIMEOUT_MS = valueOr(fileEnv, "BROWSER_ACTION_TIMEOUT_MS", "20000");
  env.BROWSER_SUBMIT_TIMEOUT_MS = valueOr(fileEnv, "BROWSER_SUBMIT_TIMEOUT_MS", "30000");
  env.NODE_ENV = "production";
  const playwrightPath = valueOr(
    fileEnv,
    "PLAYWRIGHT_BROWSERS_PATH",
    typeof baseEnv.PLAYWRIGHT_BROWSERS_PATH === "string" ? baseEnv.PLAYWRIGHT_BROWSERS_PATH : "",
  );
  if (playwrightPath.length > 0) env.PLAYWRIGHT_BROWSERS_PATH = playwrightPath;

  const consumedKeys = new Set([
    "WORKER_API_TOKEN",
    "WORKER_API_TOKEN_FILE",
    "WORKER_API_BASE_URL",
    "WORKER_ID",
    "WORKER_POOL",
    "WORKER_INSTANCE_ID",
    "WORKER_CONCURRENCY",
    "WORKER_HEALTH_HOST",
    "WORKER_HEALTH_PORT",
    "WORKER_JOB_TIMEOUT_MS",
    "WORKER_TEMP_ROOT",
    "LOG_LEVEL",
    "WORKER_API_TIMEOUT_MS",
    "BROWSER_RUNTIME_ENABLED",
    "BROWSER_HEADLESS",
    "BROWSER_NAVIGATION_TIMEOUT_MS",
    "BROWSER_ACTION_TIMEOUT_MS",
    "BROWSER_SUBMIT_TIMEOUT_MS",
    "PLAYWRIGHT_BROWSERS_PATH",
  ]);
  const ignoredKeys = Object.keys(fileEnv).filter(
    (key) => !consumedKeys.has(key) && fileEnv[key] !== undefined,
  );
  const apiOnlyKeysIgnored = ignoredKeys.filter((key) => IGNORED_API_ONLY_KEYS.includes(key));

  return {
    env,
    tokenFile,
    tokenToWrite: tokenFileConfigured.length === 0 ? rawToken : undefined,
    ignoredKeys: ignoredKeys.sort(),
    apiOnlyKeysIgnored: apiOnlyKeysIgnored.sort(),
    poolChanged: requestedPool !== "browser",
    workerId: env.WORKER_ID,
    apiBaseUrl: env.WORKER_API_BASE_URL,
  };
}

function writeTokenFile(tokenFile, token) {
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  fs.writeFileSync(tokenFile, token, { encoding: "utf8", mode: 0o600 });
}

function isMain() {
  return require.main === module;
}

function runSupervisor(argv) {
  const args = argv.slice(2);
  let envPath = path.join(__dirname, ".env");
  let checkOnly = false;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--env" && args[index + 1]) {
      envPath = path.resolve(args[index + 1]);
      index += 1;
    } else if (args[index] === "--check") {
      checkOnly = true;
    }
  }

  // Two supported layouts:
  // - Repo dev layout: scripts/windows-worker/<this file> -> apps/worker/dist
  // - Sold package layout: <package>/browser-worker-supervisor.cjs + app/dist
  const isPackaged = fs.existsSync(path.join(__dirname, "app", "package.json"));
  const repoRoot = path.resolve(__dirname, "..", "..");
  const workerDir = isPackaged
    ? path.join(__dirname, "app")
    : path.join(repoRoot, "apps", "worker");
  const entry = path.join(workerDir, "dist", "browser", "main.js");
  const runDir = path.join(__dirname, ".run");
  const logsDir = path.join(__dirname, "logs");
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });

  const logPath = path.join(logsDir, "browser-worker.log");
  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 10 * 1024 * 1024) {
      fs.renameSync(logPath, `${logPath}.1`);
    }
  } catch {
    // Log rotation is best effort.
  }
  const logStream = fs.createWriteStream(logPath, { flags: "a" });
  function writeConsole(line) {
    try {
      process.stdout.write(`${line}\n`);
    } catch {
      // Hidden scheduled-task hosts may not have writable stdio.
    }
  }
  function log(message, fields = {}) {
    const line = JSON.stringify({
      time: new Date().toISOString(),
      source: "windows-supervisor",
      message,
      ...fields,
    });
    logStream.write(`${line}\n`);
    writeConsole(line);
  }

  if (!fs.existsSync(envPath)) {
    console.error(
      `Missing ${envPath}. Run setup-worker.bat, then copy .env.example to .env and fill WORKER_API_TOKEN yourself.`,
    );
    process.exitCode = 1;
    return;
  }

  let config;
  try {
    config = buildWorkerEnv(parseEnvFile(fs.readFileSync(envPath, "utf8")), {
      scriptDir: __dirname,
      runDir,
    });
  } catch (error) {
    console.error(
      `Worker configuration error: ${error instanceof Error ? error.message : "invalid .env"}`,
    );
    process.exitCode = 1;
    return;
  }

  if (config.tokenToWrite !== undefined) {
    writeTokenFile(config.tokenFile, config.tokenToWrite);
  } else if (!fs.existsSync(config.tokenFile)) {
    console.error(`WORKER_API_TOKEN_FILE was set but the file does not exist: ${config.tokenFile}`);
    process.exitCode = 1;
    return;
  }
  fs.mkdirSync(config.env.WORKER_TEMP_ROOT, { recursive: true });

  log("worker.supervisor.config", {
    version: SUPERVISOR_VERSION,
    workerId: config.workerId,
    pool: config.env.WORKER_POOL,
    instanceId: config.env.WORKER_INSTANCE_ID,
    apiBaseUrl: config.apiBaseUrl,
    tokenFile: config.tokenFile,
    envFile: envPath,
    ...(config.poolChanged ? { warning: "WORKER_POOL was forced to browser" } : {}),
    ...(config.ignoredKeys.length > 0 ? { ignoredEnvKeys: config.ignoredKeys } : {}),
    ...(config.apiOnlyKeysIgnored.length > 0
      ? { note: "API-only Render secrets are ignored on the worker PC" }
      : {}),
  });

  if (checkOnly) {
    if (!fs.existsSync(entry)) {
      console.error(`Worker build missing: ${entry}. Run setup-worker.bat first.`);
      process.exitCode = 1;
      return;
    }
    log("worker.supervisor.check_ok", { entry });
    logStream.end();
    return;
  }

  if (!fs.existsSync(entry)) {
    console.error(`Worker build missing: ${entry}. Run setup-worker.bat first.`);
    log("worker.supervisor.entry_missing", { entry });
    logStream.end();
    process.exitCode = 1;
    return;
  }

  // Single-instance lock. A second manual start (or duplicate task trigger)
  // exits quietly with code 0 instead of spawning a competing worker.
  const lockPath = path.join(runDir, "supervisor.pid");
  const workerPidPath = path.join(runDir, "worker.pid");
  if (fs.existsSync(lockPath)) {
    const existingPid = Number(fs.readFileSync(lockPath, "utf8").trim());
    if (existingPid !== process.pid && isProcessAlive(existingPid)) {
      console.log(`FormPilot Browser Worker supervisor is already running (pid ${existingPid}).`);
      logStream.end();
      return;
    }
  }
  fs.writeFileSync(lockPath, String(process.pid), "utf8");
  if (fs.existsSync(workerPidPath)) {
    const staleWorkerPid = Number(fs.readFileSync(workerPidPath, "utf8").trim());
    if (staleWorkerPid !== process.pid && isProcessAlive(staleWorkerPid)) {
      try {
        process.kill(staleWorkerPid);
        log("worker.supervisor.stale_worker_stopped", { pid: staleWorkerPid });
      } catch {
        // Best effort cleanup of a previous process.
      }
    }
  }

  let stopping = false;
  let child = null;
  let restartTimer = null;
  let restartDelayMs = 2_000;
  let childStartedAt = 0;

  function removePidFiles() {
    for (const file of [lockPath, workerPidPath]) {
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  function forward(stream, label) {
    stream.on("data", (chunk) => {
      const text = String(chunk);
      logStream.write(text);
      try {
        process.stdout.write(label === "stderr" ? "" : text);
        if (label === "stderr") process.stderr.write(text);
      } catch {
        // Hidden process may not have writable stdio.
      }
    });
  }

  function startChild() {
    if (stopping) return;
    const args = [entry];
    log("worker.spawn", { entry, workerId: config.workerId });
    try {
      child = spawn(process.execPath, args, {
        cwd: workerDir,
        env: config.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      log("worker.spawn_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      scheduleRestart();
      return;
    }
    childStartedAt = Date.now();
    if (typeof child.pid === "number") fs.writeFileSync(workerPidPath, String(child.pid), "utf8");
    forward(child.stdout, "stdout");
    forward(child.stderr, "stderr");
    child.on("error", (error) => {
      log("worker.process_error", { errorName: error.name });
    });
    child.on("exit", (code, signal) => {
      const uptimeMs = Date.now() - childStartedAt;
      log("worker.exit", {
        code: code === null ? null : code,
        signal: signal === null ? null : signal,
        uptimeMs,
      });
      child = null;
      try {
        if (fs.existsSync(workerPidPath)) fs.unlinkSync(workerPidPath);
      } catch {
        // Ignore cleanup errors.
      }
      if (stopping) return;
      if (uptimeMs > 60_000) restartDelayMs = 2_000;
      scheduleRestart();
    });
  }

  function scheduleRestart() {
    if (stopping) return;
    const delay = restartDelayMs;
    restartDelayMs = Math.min(restartDelayMs * 2, 30_000);
    log("worker.restart_scheduled", { delayMs: delay });
    // Keep this timer referenced so the supervisor process stays alive while
    // waiting to restart the worker (no other active handles exist after exit).
    restartTimer = setTimeout(() => {
      restartTimer = null;
      startChild();
    }, delay);
  }

  function stop(signal) {
    if (stopping) return;
    stopping = true;
    log("worker.supervisor.stopping", { signal });
    if (restartTimer !== null) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (child !== null) {
      try {
        child.kill();
      } catch {
        // Ignore kill errors.
      }
      const force = setTimeout(() => {
        try {
          child?.kill("SIGKILL");
        } catch {
          // Ignore kill errors.
        }
        removePidFiles();
        logStream.end();
        process.exit(0);
      }, 10_000);
      force.unref?.();
      child.once("exit", () => {
        removePidFiles();
        log("worker.supervisor.stopped");
        logStream.end();
        process.exit(0);
      });
    } else {
      removePidFiles();
      log("worker.supervisor.stopped");
      logStream.end();
      process.exit(0);
    }
  }

  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
  process.once("SIGHUP", () => stop("SIGHUP"));
  process.on("exit", removePidFiles);

  log("worker.supervisor.started", { pid: process.pid, version: SUPERVISOR_VERSION });
  startChild();
}

if (isMain()) {
  try {
    runSupervisor(process.argv);
  } catch (error) {
    console.error(
      `FormPilot Browser Worker supervisor failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    process.exitCode = 1;
  }
}

module.exports = {
  parseEnvFile,
  buildWorkerEnv,
  parseEnvFileForTests: parseEnvFile,
  SUPERVISOR_VERSION,
};
