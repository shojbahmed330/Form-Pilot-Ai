import { describe, expect, it } from "vitest";
import { parseApiEnv } from "./env";

describe("parseApiEnv", () => {
  it("applies deterministic defaults", () => {
    expect(parseApiEnv({})).toEqual({
      nodeEnv: "development",
      host: "0.0.0.0",
      port: 3000,
      logLevel: "info",
    });
  });

  it("parses valid values", () => {
    expect(
      parseApiEnv({
        NODE_ENV: "test",
        HOST: "127.0.0.1",
        PORT: "8080",
        LOG_LEVEL: "debug",
      }),
    ).toEqual({
      nodeEnv: "test",
      host: "127.0.0.1",
      port: 8080,
      logLevel: "debug",
    });
  });

  it("ignores unrelated variables", () => {
    expect(
      parseApiEnv({
        PATH: "/usr/bin",
        SUPABASE_URL: "https://example.supabase.co",
        VITE_APP_NAME: "FormPilot AI",
      }),
    ).toEqual({
      nodeEnv: "development",
      host: "0.0.0.0",
      port: 3000,
      logLevel: "info",
    });
  });

  it("rejects an invalid NODE_ENV", () => {
    expect(() => parseApiEnv({ NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });

  it("rejects an invalid PORT", () => {
    expect(() => parseApiEnv({ PORT: "0" })).toThrow(/PORT/);
    expect(() => parseApiEnv({ PORT: "not-a-number" })).toThrow(/PORT/);
    expect(() => parseApiEnv({ PORT: "70000" })).toThrow(/PORT/);
  });

  it("rejects an invalid LOG_LEVEL", () => {
    expect(() => parseApiEnv({ LOG_LEVEL: "verbose" })).toThrow(/LOG_LEVEL/);
  });

  it("rejects an empty HOST", () => {
    expect(() => parseApiEnv({ HOST: " " })).toThrow(/HOST/);
  });

  it("uses safe production defaults", () => {
    expect(parseApiEnv({ NODE_ENV: "production" })).toEqual({
      nodeEnv: "production",
      host: "0.0.0.0",
      port: 3000,
      logLevel: "info",
    });
  });
});
