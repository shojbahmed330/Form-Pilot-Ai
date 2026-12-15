import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseVaultWorkerEnv } from "./vault-env.js";

const serviceKey = "local-service-role-key-0123456789abcdef";
const tempRoot = resolve(tmpdir(), "formpilot-vault-scan");

function validEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    SUPABASE_URL: "http://127.0.0.1:54321",
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    VAULT_WORKER_ID: "vault-worker-local",
    VAULT_SCAN_TEMP_DIR: tempRoot,
    ...overrides,
  };
}

describe("vault worker environment", () => {
  it("parses a minimal valid environment with safe defaults", () => {
    const config = parseVaultWorkerEnv(validEnv());

    expect(config.supabaseUrl).toBe("http://127.0.0.1:54321");
    expect(config.workerId).toBe("vault-worker-local");
    expect(config.tempRoot).toBe(tempRoot);
    expect(config.healthHost).toBe("127.0.0.1");
    expect(config.healthPort).toBe(3_004);
    expect(config.intervalMs).toBe(3_000);
    expect(config.maxJobsPerCycle).toBe(2);
    expect(config.leaseMs).toBe(120_000);
    expect(config.clamavBinary).toBe("clamscan");
    expect(config.scanTimeoutMs).toBe(60_000);
    expect(config.retryBaseMs).toBe(2_000);
    expect(config.retryMaxMs).toBe(300_000);
    expect(config.logLevel).toBe("info");
  });

  it("rejects missing required configuration without leaking a value", () => {
    for (const name of [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "VAULT_WORKER_ID",
      "VAULT_SCAN_TEMP_DIR",
    ]) {
      const env = validEnv();
      delete env[name as keyof typeof env];

      expect(() => parseVaultWorkerEnv(env)).toThrow(new RegExp(`${name} is required`));
    }
  });

  it("rejects an insecure non-local Supabase URL", () => {
    expect(() =>
      parseVaultWorkerEnv(validEnv({ SUPABASE_URL: "http://project.example.com" })),
    ).toThrow(/HTTPS/);
  });

  it("rejects an invalid service key without printing it", () => {
    const shortKey = "short-secret";

    expect(() => parseVaultWorkerEnv(validEnv({ SUPABASE_SERVICE_ROLE_KEY: shortKey }))).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY is invalid/,
    );

    try {
      parseVaultWorkerEnv(validEnv({ SUPABASE_SERVICE_ROLE_KEY: shortKey }));
    } catch (error) {
      expect((error as Error).message).not.toContain(shortKey);
    }
  });

  it("requires an absolute temp root", () => {
    expect(() => parseVaultWorkerEnv(validEnv({ VAULT_SCAN_TEMP_DIR: "relative/tmp" }))).toThrow(
      /absolute path/,
    );
  });

  it("rejects an unsafe worker id", () => {
    expect(() => parseVaultWorkerEnv(validEnv({ VAULT_WORKER_ID: "worker with spaces" }))).toThrow(
      /VAULT_WORKER_ID/,
    );
  });

  it("rejects out-of-range integers", () => {
    expect(() => parseVaultWorkerEnv(validEnv({ VAULT_SCAN_BATCH_SIZE: "0" }))).toThrow(
      /VAULT_SCAN_BATCH_SIZE/,
    );
    expect(() => parseVaultWorkerEnv(validEnv({ VAULT_SCAN_INTERVAL_MS: "0" }))).toThrow(
      /VAULT_SCAN_INTERVAL_MS/,
    );
    expect(() => parseVaultWorkerEnv(validEnv({ VAULT_SCAN_LEASE_MS: "10" }))).toThrow(
      /VAULT_SCAN_LEASE_MS/,
    );
  });

  it("requires the retry maximum to be at least the base delay", () => {
    expect(() =>
      parseVaultWorkerEnv(
        validEnv({ VAULT_SCAN_RETRY_BASE_MS: "5000", VAULT_SCAN_RETRY_MAX_MS: "1000" }),
      ),
    ).toThrow(/VAULT_SCAN_RETRY_MAX_MS/);
  });

  it("rejects an empty ClamAV binary", () => {
    expect(() => parseVaultWorkerEnv(validEnv({ CLAMAV_BINARY: "   " }))).toThrow(/CLAMAV_BINARY/);
  });

  it("rejects an unknown log level", () => {
    expect(() => parseVaultWorkerEnv(validEnv({ LOG_LEVEL: "verbose" }))).toThrow(/LOG_LEVEL/);
  });
});
