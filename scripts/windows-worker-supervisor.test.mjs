import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const supervisor = require("./windows-worker/browser-worker-supervisor.cjs");

test("parseEnvFile handles BOM, export, quotes, comments and ignores invalid lines", () => {
  const parsed = supervisor.parseEnvFile(
    "\uFEFF# comment\r\nexport WORKER_ID=shop-pc-1\r\nWORKER_API_TOKEN=\"abc def\"\r\nWORKER_TEMP_ROOT='C:\\Worker Temp' # inline\r\nINVALID LINE\r\n2BAD=x\r\nEMPTY=\r\n",
  );
  assert.equal(parsed.WORKER_ID, "shop-pc-1");
  assert.equal(parsed.WORKER_API_TOKEN, "abc def");
  assert.equal(parsed.WORKER_TEMP_ROOT, "C:\\Worker Temp");
  assert.equal(parsed.EMPTY, "");
  assert.equal(parsed["INVALID LINE"], undefined);
  assert.equal(parsed["2BAD"], undefined);
});

test("buildWorkerEnv creates a strict allowlisted browser env and drops Render API-only secrets", () => {
  const token = "t".repeat(40);
  const result = supervisor.buildWorkerEnv(
    {
      WORKER_API_BASE_URL: "https://formpilot-api-ecor.onrender.com/",
      WORKER_API_TOKEN: token,
      WORKER_ID: "shop-pc-1",
      WORKER_POOL: "browser",
      WORKER_TEMP_ROOT: "C:\\Temp\\fp-worker",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "s".repeat(60),
      WORKER_JOB_TOKEN_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----",
      OPENROUTER_API_KEY: "sk-or-secret",
    },
    {
      scriptDir: path.join(process.cwd(), "scripts", "windows-worker"),
      runDir: path.join(process.cwd(), "scripts", "windows-worker", ".run-test"),
      baseEnv: { SystemRoot: "C:\\Windows", PATH: "C:\\Windows\\System32" },
      hostname: "SHOP-PC",
    },
  );

  assert.equal(result.env.WORKER_ID, "shop-pc-1");
  assert.equal(result.env.WORKER_POOL, "browser");
  assert.equal(result.env.WORKER_INSTANCE_ID, "SHOP-PC");
  assert.equal(result.env.WORKER_CONCURRENCY, "1");
  assert.equal(result.env.WORKER_HEALTH_HOST, "127.0.0.1");
  assert.equal(result.env.WORKER_HEALTH_PORT, "3002");
  assert.equal(result.env.WORKER_API_BASE_URL, "https://formpilot-api-ecor.onrender.com");
  assert.equal(result.env.WORKER_API_TIMEOUT_MS, "30000");
  assert.equal(result.env.BROWSER_RUNTIME_ENABLED, "true");
  assert.equal(result.env.BROWSER_HEADLESS, "true");
  assert.equal(result.env.NODE_ENV, "production");
  assert.equal(result.env.WORKER_TEMP_ROOT, "C:\\Temp\\fp-worker");
  assert.equal(result.env.WORKER_API_TOKEN_FILE, result.tokenFile);
  assert.equal(result.tokenToWrite, token);
  assert.equal(result.env.WORKER_API_TOKEN, undefined);
  assert.equal(result.env.SUPABASE_URL, undefined);
  assert.equal(result.env.SUPABASE_SERVICE_ROLE_KEY, undefined);
  assert.equal(result.env.WORKER_JOB_TOKEN_PRIVATE_KEY, undefined);
  assert.equal(result.env.OPENROUTER_API_KEY, undefined);
  assert.deepEqual(result.apiOnlyKeysIgnored, [
    "OPENROUTER_API_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_URL",
    "WORKER_JOB_TOKEN_PRIVATE_KEY",
  ]);
});

test("buildWorkerEnv fails clearly when the worker API token is missing or too short", () => {
  assert.throws(
    () =>
      supervisor.buildWorkerEnv(
        { WORKER_ID: "shop-pc-1" },
        { scriptDir: process.cwd(), runDir: path.join(process.cwd(), ".run-test") },
      ),
    /WORKER_API_TOKEN is missing/,
  );
  assert.throws(
    () =>
      supervisor.buildWorkerEnv(
        { WORKER_ID: "shop-pc-1", WORKER_API_TOKEN: "short" },
        { scriptDir: process.cwd(), runDir: path.join(process.cwd(), ".run-test") },
      ),
    /at least 32 characters/,
  );
});

test("buildWorkerEnv accepts WORKER_API_TOKEN_FILE and rejects non-local HTTP API URLs", () => {
  // Use an absolute path in the current OS format so the test behaves the same
  // on Windows PCs and the Linux CI runner (buildWorkerEnv path.resolve()s it).
  const tokenFile = path.resolve(path.parse(process.cwd()).root, "secrets", "worker-token.txt");
  const result = supervisor.buildWorkerEnv(
    {
      WORKER_ID: "shop-pc-1",
      WORKER_API_TOKEN_FILE: tokenFile,
      WORKER_API_BASE_URL: "http://127.0.0.1:8081",
      WORKER_POOL: "ai",
    },
    { scriptDir: process.cwd(), runDir: path.join(process.cwd(), ".run-test") },
  );
  assert.equal(result.env.WORKER_POOL, "browser");
  assert.equal(result.poolChanged, true);
  assert.equal(result.tokenToWrite, undefined);
  assert.equal(result.env.WORKER_API_TOKEN_FILE, tokenFile);
  assert.equal(result.env.WORKER_API_BASE_URL, "http://127.0.0.1:8081");
  assert.throws(
    () =>
      supervisor.buildWorkerEnv(
        {
          WORKER_ID: "shop-pc-1",
          WORKER_API_TOKEN: "t".repeat(40),
          WORKER_API_BASE_URL: "http://example.com",
        },
        { scriptDir: process.cwd(), runDir: path.join(process.cwd(), ".run-test") },
      ),
    /must be HTTPS/,
  );
});
