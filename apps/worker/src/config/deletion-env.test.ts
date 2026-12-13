import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseDeletionWorkerEnv } from "./deletion-env.js";

const serviceKey = "local-service-role-key-0123456789abcdef";
const hmacKey = "local-tombstone-hmac-key-0123456789";
const ledgerPath = resolve(tmpdir(), "formpilot-deletion-ledger.jsonl");

function validEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    SUPABASE_URL: "http://127.0.0.1:54321",
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    DELETION_WORKER_ID: "deletion-worker-local",
    DELETION_TOMBSTONE_HMAC_KEY: hmacKey,
    DELETION_LEDGER_PATH: ledgerPath,
    ...overrides,
  };
}

describe("deletion worker environment", () => {
  it("parses a minimal valid environment with safe defaults", () => {
    const config = parseDeletionWorkerEnv(validEnv());

    expect(config.supabaseUrl).toBe("http://127.0.0.1:54321");
    expect(config.workerId).toBe("deletion-worker-local");
    expect(config.healthHost).toBe("127.0.0.1");
    expect(config.healthPort).toBe(3_003);
    expect(config.intervalMs).toBe(5_000);
    expect(config.maxAttempts).toBe(6);
    expect(config.dailyBackupRetentionDays).toBe(7);
    expect(config.pitrEnabled).toBe(false);
    expect(config.logLevel).toBe("info");
  });

  it("rejects missing required configuration without leaking a value", () => {
    for (const name of [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "DELETION_WORKER_ID",
      "DELETION_TOMBSTONE_HMAC_KEY",
      "DELETION_LEDGER_PATH",
    ]) {
      const env = validEnv();
      delete env[name as keyof typeof env];

      expect(() => parseDeletionWorkerEnv(env)).toThrow(new RegExp(`${name} is required`));
    }
  });

  it("rejects an insecure non-local Supabase URL", () => {
    expect(() =>
      parseDeletionWorkerEnv(validEnv({ SUPABASE_URL: "http://project.example.com" })),
    ).toThrow(/HTTPS/);
  });

  it("rejects an invalid service key without printing it", () => {
    const shortKey = "short-secret";

    expect(() => parseDeletionWorkerEnv(validEnv({ SUPABASE_SERVICE_ROLE_KEY: shortKey }))).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY is invalid/,
    );
    try {
      parseDeletionWorkerEnv(validEnv({ SUPABASE_SERVICE_ROLE_KEY: shortKey }));
    } catch (error) {
      expect((error as Error).message).not.toContain(shortKey);
    }
  });

  it("requires an absolute ledger path", () => {
    expect(() =>
      parseDeletionWorkerEnv(validEnv({ DELETION_LEDGER_PATH: "relative/ledger.jsonl" })),
    ).toThrow(/absolute path/);
  });

  it("accepts the platform-native absolute temp path", () => {
    const config = parseDeletionWorkerEnv(validEnv());

    expect(config.ledgerPath).toBe(ledgerPath);
  });

  it("validates booleans and numeric bounds", () => {
    expect(() => parseDeletionWorkerEnv(validEnv({ DELETION_PITR_ENABLED: "yes" }))).toThrow(
      /true or false/,
    );
    expect(() => parseDeletionWorkerEnv(validEnv({ DELETION_HEALTH_PORT: "70000" }))).toThrow(
      /DELETION_HEALTH_PORT/,
    );
    expect(() => parseDeletionWorkerEnv(validEnv({ DELETION_MAX_ATTEMPTS: "0" }))).toThrow(
      /DELETION_MAX_ATTEMPTS/,
    );
    expect(() =>
      parseDeletionWorkerEnv(
        validEnv({ DELETION_RETRY_BASE_MS: "1000", DELETION_RETRY_MAX_MS: "500" }),
      ),
    ).toThrow(/DELETION_RETRY_MAX_MS/);
  });

  it("keeps PITR retention only when PITR is enabled", () => {
    const disabled = parseDeletionWorkerEnv(validEnv());
    const enabled = parseDeletionWorkerEnv(
      validEnv({ DELETION_PITR_ENABLED: "true", DELETION_PITR_RETENTION_DAYS: "14" }),
    );

    expect(disabled.pitrRetentionDays).toBeUndefined();
    expect(enabled.pitrRetentionDays).toBe(14);
  });
});
