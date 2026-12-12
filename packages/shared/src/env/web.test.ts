import { describe, expect, it } from "vitest";
import { parseWebEnv } from "./web";

describe("web environment schema", () => {
  it("parses browser-safe values and ignores non-VITE keys", () => {
    expect(
      parseWebEnv({
        VITE_APP_NAME: "FormPilot Test",
        VITE_APP_ENV: "test",
        MODE: "test",
      }),
    ).toEqual({ appName: "FormPilot Test", appEnv: "test" });
  });

  it("rejects server-secret-like VITE variables", () => {
    expect(() =>
      parseWebEnv({
        VITE_APP_NAME: "FormPilot AI",
        VITE_SUPABASE_SERVICE_ROLE_KEY: "must-not-leak",
      }),
    ).toThrow(/server-only variables/i);
  });

  it("rejects unknown VITE keys", () => {
    expect(() => parseWebEnv({ VITE_UNKNOWN: "value" })).toThrow();
  });
});
