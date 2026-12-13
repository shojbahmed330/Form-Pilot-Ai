import { describe, expect, it } from "vitest";
import { assertBrowserSafeEnv, parseAppEnv } from "./env";

describe("environment contract", () => {
  it("parses browser-safe values", () => {
    expect(
      parseAppEnv({
        VITE_APP_NAME: "FormPilot Test",
        VITE_APP_ENV: "test",
      }),
    ).toEqual({
      appName: "FormPilot Test",
      appEnv: "test",
    });
  });

  it("uses development defaults when optional values are absent", () => {
    expect(parseAppEnv({})).toEqual({
      appName: "FormPilot AI",
      appEnv: "development",
    });
  });

  it("rejects server-secret-like VITE_ variables", () => {
    expect(() =>
      assertBrowserSafeEnv({
        VITE_APP_NAME: "FormPilot AI",
        VITE_SUPABASE_SERVICE_ROLE_KEY: "must-not-leak",
      }),
    ).toThrow(/server-only variables/i);
  });

  it("accepts a paired public Supabase URL and anon key", () => {
    expect(
      parseAppEnv({
        VITE_SUPABASE_URL: "http://127.0.0.1:54321",
        VITE_SUPABASE_ANON_KEY: "local-anon-key-0123456789",
      }),
    ).toMatchObject({
      supabaseUrl: "http://127.0.0.1:54321",
      supabaseAnonKey: "local-anon-key-0123456789",
    });
  });

  it("rejects an incomplete Supabase configuration", () => {
    expect(() =>
      parseAppEnv({
        VITE_SUPABASE_URL: "http://127.0.0.1:54321",
      }),
    ).toThrow(/configured together/);
  });

  it("treats empty Supabase values as unconfigured", () => {
    expect(parseAppEnv({ VITE_SUPABASE_URL: "", VITE_SUPABASE_ANON_KEY: "" })).toEqual({
      appName: "FormPilot AI",
      appEnv: "development",
    });
  });
});
