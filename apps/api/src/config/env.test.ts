import { describe, expect, it } from "vitest";
import { loadApiEnv, parseApiEnv } from "./env";

const validEnv: Record<string, string | undefined> = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8080",
  LOG_LEVEL: "debug",
};

describe("parseApiEnv", () => {
  it("parses valid values", () => {
    expect(parseApiEnv(validEnv)).toEqual({
      nodeEnv: "test",
      host: "127.0.0.1",
      port: 8080,
      logLevel: "debug",
    });
  });

  it("ignores unrelated variables", () => {
    expect(
      parseApiEnv({
        ...validEnv,
        PATH: "/usr/bin",
        SUPABASE_URL: "https://example.supabase.co",
        VITE_APP_NAME: "FormPilot AI",
      }),
    ).toEqual({
      nodeEnv: "test",
      host: "127.0.0.1",
      port: 8080,
      logLevel: "debug",
    });
  });

  it.each(["NODE_ENV", "HOST", "PORT", "LOG_LEVEL"])("rejects a missing %s", (field) => {
    const env = { ...validEnv };
    delete env[field];

    expect(() => parseApiEnv(env)).toThrow(new RegExp(field));
  });

  it.each([
    ["NODE_ENV", "staging"],
    ["NODE_ENV", ""],
    ["HOST", ""],
    ["HOST", "   "],
    ["PORT", ""],
    ["PORT", "0"],
    ["PORT", "not-a-number"],
    ["PORT", "70000"],
    ["LOG_LEVEL", "verbose"],
    ["LOG_LEVEL", ""],
  ])("rejects an invalid %s value", (field, value) => {
    expect(() => parseApiEnv({ ...validEnv, [field]: value })).toThrow(new RegExp(field));
  });

  it("fails startup env loading when a required variable is missing", () => {
    expect(() =>
      loadApiEnv({
        NODE_ENV: "test",
        HOST: "127.0.0.1",
        PORT: "8080",
      }),
    ).toThrow(/LOG_LEVEL/);
  });
});
