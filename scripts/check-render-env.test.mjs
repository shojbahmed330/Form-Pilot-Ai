import assert from "node:assert/strict";
import test from "node:test";
import { validateRenderEnv } from "./check-render-env.mjs";

const validEnv = {
  VITE_APP_NAME: "FormPilot AI",
  VITE_APP_ENV: "production",
  VITE_SUPABASE_URL: "https://rpxyaemdmcxwszulzhuw.supabase.co",
  VITE_SUPABASE_ANON_KEY: `sb_publishable_${"a".repeat(32)}`,
  VITE_API_BASE_URL: "https://formpilot-api.onrender.com",
};

test("Render preflight accepts a complete HTTPS environment", () => {
  assert.deepEqual(validateRenderEnv(validEnv), { errors: [], warnings: [] });
});

test("Render preflight reports missing required keys and keeps API URL a warning", () => {
  const { errors, warnings } = validateRenderEnv({});
  assert.equal(errors.filter((error) => error.includes("is missing")).length, 3);
  assert.ok(warnings.some((warning) => warning.includes("VITE_API_BASE_URL")));
});
