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
});
