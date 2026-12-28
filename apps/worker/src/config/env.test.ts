import { hostname } from "node:os";
import { describe, expect, it } from "vitest";
import { parseWorkerEnv, prepareWorkerEnv } from "./env";

function captureError(action: () => unknown): Error {
  try {
    action();
    throw new Error("Expected an error.");
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error;
  }
}

describe("parseWorkerEnv", () => {
  it("applies deterministic defaults", () => {
    expect(parseWorkerEnv({ WORKER_ID: "worker-ai-1" }, "ai")).toEqual({
      workerId: "worker-ai-1",
      pool: "ai",
      instanceId: hostname(),
      concurrency: 1,
      healthHost: "0.0.0.0",
      healthPort: 3001,
      jobTimeoutMs: 900_000,
      logLevel: "info",
      tempRoot: expect.any(String),
    });
  });

  it("parses valid values", () => {
    expect(
      parseWorkerEnv(
        {
          WORKER_ID: "worker-ai-1",
          WORKER_POOL: "ai",
          WORKER_INSTANCE_ID: "instance-1",
          WORKER_CONCURRENCY: "2",
          WORKER_HEALTH_HOST: "127.0.0.1",
          WORKER_HEALTH_PORT: "0",
          WORKER_JOB_TIMEOUT_MS: "1000",
          LOG_LEVEL: "debug",
          WORKER_TEMP_ROOT: "C:\\temp",
        },
        "ai",
      ),
    ).toEqual({
      workerId: "worker-ai-1",
      pool: "ai",
      instanceId: "instance-1",
      concurrency: 2,
      healthHost: "127.0.0.1",
      healthPort: 0,
      jobTimeoutMs: 1000,
      logLevel: "debug",
      tempRoot: "C:\\temp",
    });
  });

  it("requires WORKER_ID", () => {
    expect(() => parseWorkerEnv({}, "ai")).toThrow(/WORKER_ID/);
  });

  it("rejects a mismatched WORKER_POOL", () => {
    expect(() => parseWorkerEnv({ WORKER_ID: "worker-1", WORKER_POOL: "browser" }, "ai")).toThrow(
      /WORKER_POOL/,
    );
  });

  it("rejects an empty WORKER_INSTANCE_ID", () => {
    expect(() =>
      parseWorkerEnv({ WORKER_ID: "worker-1", WORKER_INSTANCE_ID: "   " }, "ai"),
    ).toThrow(/WORKER_INSTANCE_ID/);
  });

  it("rejects browser concurrency above one", () => {
    expect(() =>
      parseWorkerEnv({ WORKER_ID: "worker-browser-1", WORKER_CONCURRENCY: "2" }, "browser"),
    ).toThrow(/WORKER_CONCURRENCY/);
  });

  it("allows AI concurrency above one", () => {
    expect(
      parseWorkerEnv({ WORKER_ID: "worker-ai-1", WORKER_CONCURRENCY: "2" }, "ai").concurrency,
    ).toBe(2);
  });

  it("rejects invalid health ports and timeouts", () => {
    expect(() =>
      parseWorkerEnv({ WORKER_ID: "worker-1", WORKER_HEALTH_PORT: "70000" }, "ai"),
    ).toThrow(/WORKER_HEALTH_PORT/);
    expect(() =>
      parseWorkerEnv({ WORKER_ID: "worker-1", WORKER_JOB_TIMEOUT_MS: "0" }, "ai"),
    ).toThrow(/WORKER_JOB_TIMEOUT_MS/);
    expect(() =>
      parseWorkerEnv({ WORKER_ID: "worker-1", WORKER_JOB_TIMEOUT_MS: "900001" }, "ai"),
    ).toThrow(/WORKER_JOB_TIMEOUT_MS/);
  });

  it("rejects an invalid log level", () => {
    expect(() => parseWorkerEnv({ WORKER_ID: "worker-1", LOG_LEVEL: "verbose" }, "ai")).toThrow(
      /LOG_LEVEL/,
    );
  });

  it("rejects database and Supabase credentials in both pools", () => {
    for (const pool of ["ai", "browser"] as const) {
      expect(() =>
        parseWorkerEnv({ WORKER_ID: "worker-1", SUPABASE_SERVICE_ROLE_KEY: "secret" }, pool),
      ).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
      expect(() =>
        parseWorkerEnv({ WORKER_ID: "worker-1", DATABASE_URL: "postgres://db" }, pool),
      ).toThrow(/DATABASE_URL/);
      expect(() => parseWorkerEnv({ WORKER_ID: "worker-1", PGPASSWORD: "secret" }, pool)).toThrow(
        /PGPASSWORD/,
      );
      expect(() =>
        parseWorkerEnv({ WORKER_ID: "worker-1", REDIS_URL: "redis://db" }, pool),
      ).toThrow(/REDIS_URL/);
    }
  });

  it("rejects AI provider credentials in both workers", () => {
    for (const pool of ["ai", "browser"] as const) {
      expect(() =>
        parseWorkerEnv({ WORKER_ID: "worker-1", OPENAI_API_KEY: "secret" }, pool),
      ).toThrow(/OPENAI_API_KEY/);
      expect(() =>
        parseWorkerEnv({ WORKER_ID: "worker-1", AZURE_OPENAI_API_KEY: "secret" }, pool),
      ).toThrow(/AZURE_OPENAI_API_KEY/);
      expect(() =>
        parseWorkerEnv({ WORKER_ID: "worker-1", MISTRAL_API_KEY: "secret" }, pool),
      ).toThrow(/MISTRAL_API_KEY/);
      expect(() =>
        parseWorkerEnv({ WORKER_ID: "worker-1", AWS_SECRET_ACCESS_KEY: "secret" }, pool),
      ).toThrow(/AWS_SECRET_ACCESS_KEY/);
    }
  });

  it("allows documented OpenRouter provider settings only for the AI worker", () => {
    const env: Record<string, string> = {
      WORKER_ID: "ai-worker-1",
      AI_PROVIDER_ENABLED: "true",
      AI_PROVIDER_BASE_URL: "https://openrouter.ai/api/v1",
      AI_PROVIDER_MODEL: "deepseek/deepseek-v4.1-flash-1214",
      OPENROUTER_API_KEY: "synthetic-provider-key",
      AI_PROVIDER_TIMEOUT_MS: "30000",
      AI_PROVIDER_PROMPT_VERSION: "v1",
      AI_PROVIDER_SITE_URL: "http://localhost:5173",
      AI_PROVIDER_APP_NAME: "FormPilot AI",
    };

    expect(parseWorkerEnv(env, "ai").workerId).toBe("ai-worker-1");

    for (const name of Object.keys(env).filter((key) => key !== "WORKER_ID")) {
      expect(() =>
        parseWorkerEnv({ WORKER_ID: "browser-1", [name]: env[name] }, "browser"),
      ).toThrow(new RegExp(name));
    }

    expect(() =>
      parseWorkerEnv({ WORKER_ID: "ai-worker-1", AI_PROVIDER_CUSTOM_SECRET: "x" }, "ai"),
    ).toThrow(/AI_PROVIDER_CUSTOM_SECRET/);
  });

  it("does not include secret values in credential errors", () => {
    const error = captureError(() =>
      parseWorkerEnv({ WORKER_ID: "worker-1", OPENAI_API_KEY: "super-secret-value" }, "ai"),
    );

    expect(error.message).toContain("OPENAI_API_KEY");
    expect(error.message).not.toContain("super-secret-value");
  });

  it("rejects alternate credential and connection variable names", () => {
    const names = [
      "GOOGLE_API_KEY",
      "AZURE_OPENAI_KEY",
      "OPENAI_KEY",
      "MONGO_URI",
      "MONGODB_URI",
      "REDIS_URI",
      "DATABASE_CONNECTION_STRING",
      "PG_CONNECTION_STRING",
      "openai_api_key",
      "OpenAi_Api_Key",
      "mongo_Uri",
      "database_connection_string",
      "SOMETHING_RANDOM_KEY",
    ];

    for (const name of names) {
      expect(() => parseWorkerEnv({ WORKER_ID: "worker-1", [name]: "secret" }, "browser")).toThrow(
        new RegExp(name, "i"),
      );
    }
  });

  it("rejects unrecognized environment variables by default", () => {
    expect(() =>
      parseWorkerEnv({ WORKER_ID: "worker-1", SOMETHING_RANDOM: "value" }, "ai"),
    ).toThrow(/SOMETHING_RANDOM/);
    expect(() => parseWorkerEnv({ WORKER_ID: "worker-1", GITHUB_TOKEN: "secret" }, "ai")).toThrow(
      /GITHUB_TOKEN/,
    );
    expect(() =>
      parseWorkerEnv({ WORKER_ID: "worker-1", NODE_OPTIONS: "--require bad" }, "ai"),
    ).toThrow(/NODE_OPTIONS/);
  });

  it("allows documented runtime variables", () => {
    expect(
      parseWorkerEnv(
        {
          WORKER_ID: "worker-1",
          PATH: "/usr/bin",
          HOME: "/home/worker",
          TEMP: "/tmp",
          LC_ALL: "C",
          CI: "true",
          GITHUB_ACTIONS: "true",
          PLAYWRIGHT_BROWSERS_PATH: "C:\\FormPilotTools\\ms-playwright",
        },
        "ai",
      ).workerId,
    ).toBe("worker-1");
  });

  it("removes rejected variables from the provided environment before throwing", () => {
    const env: Record<string, string | undefined> = {
      WORKER_ID: "worker-1",
      OPENAI_API_KEY: "super-secret-value",
      SOMETHING_RANDOM: "value",
      PATH: "/usr/bin",
    };

    expect(() => prepareWorkerEnv(env, "ai")).toThrow(/OPENAI_API_KEY/);
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.SOMETHING_RANDOM).toBeUndefined();
    expect(env.WORKER_ID).toBe("worker-1");
    expect(env.PATH).toBe("/usr/bin");
  });
});
