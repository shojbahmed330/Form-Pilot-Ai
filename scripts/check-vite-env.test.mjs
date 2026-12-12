import assert from "node:assert/strict";
import test from "node:test";
import { findUnsafeViteKeys, parseEnvKeys } from "./check-vite-env.mjs";

test("accepts browser-safe VITE keys", () => {
  assert.deepEqual(findUnsafeViteKeys(["VITE_APP_NAME", "VITE_APP_ENV"]), []);
});

test("rejects server-secret-like VITE keys", () => {
  assert.deepEqual(
    findUnsafeViteKeys([
      "VITE_SUPABASE_SERVICE_ROLE_KEY",
      "VITE_AI_PROVIDER_API_KEY",
      "VITE_QUEUE_DATABASE_URL",
      "VITE_JOB_TOKEN_PUBLIC_KEY",
    ]),
    [
      "VITE_SUPABASE_SERVICE_ROLE_KEY",
      "VITE_AI_PROVIDER_API_KEY",
      "VITE_QUEUE_DATABASE_URL",
      "VITE_JOB_TOKEN_PUBLIC_KEY",
    ],
  );
});

test("parses keys without reading values", () => {
  assert.deepEqual(parseEnvKeys("VITE_APP_NAME=FormPilot AI\n# comment\nPORT=3000\n"), [
    "VITE_APP_NAME",
    "PORT",
  ]);
});
