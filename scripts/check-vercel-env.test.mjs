import assert from "node:assert/strict";
import test from "node:test";
import { validateVercelEnv } from "./check-vercel-env.mjs";

const validEnv = {
  VITE_APP_NAME: "FormPilot AI",
  VITE_APP_ENV: "production",
  VITE_SUPABASE_URL: "https://rpxyaemdmcxwszulzhuw.supabase.co",
  VITE_SUPABASE_ANON_KEY: `sb_publishable_${"a".repeat(32)}`,
  VITE_API_BASE_URL: "https://api.formpilot.example",
};

test("accepts a complete HTTPS Vercel environment", () => {
  assert.deepEqual(validateVercelEnv(validEnv), { errors: [] });
});

test("reports every missing required key without echoing values", () => {
  const { errors } = validateVercelEnv({});
  assert.equal(errors.filter((error) => error.includes("is missing")).length, 4);
});

test("rejects http or localhost URLs on Vercel builds", () => {
  assert.ok(
    validateVercelEnv({ ...validEnv, VITE_API_BASE_URL: "http://127.0.0.1:8081" }).errors.some(
      (error) => error.includes("VITE_API_BASE_URL"),
    ),
  );
  assert.ok(
    validateVercelEnv({ ...validEnv, VITE_API_BASE_URL: "https://localhost:8081" }).errors.some(
      (error) => error.includes("localhost"),
    ),
  );
  assert.ok(
    validateVercelEnv({ ...validEnv, VITE_API_BASE_URL: "https://api.example.com/v1" }).errors.some(
      (error) => error.includes("path"),
    ),
  );
  assert.ok(
    validateVercelEnv({ ...validEnv, VITE_SUPABASE_URL: "http://abc.supabase.co" }).errors.some(
      (error) => error.includes("https"),
    ),
  );
});

test("requires the production app environment on Vercel", () => {
  assert.ok(
    validateVercelEnv({ ...validEnv, VITE_APP_ENV: "development" }).errors.some((error) =>
      error.includes("VITE_APP_ENV"),
    ),
  );
});

test("rejects a service-role-like key in the public anon key slot", () => {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url");
  const fakeJwt = `${header}.${payload}.signature`;
  assert.ok(
    validateVercelEnv({ ...validEnv, VITE_SUPABASE_ANON_KEY: fakeJwt }).errors.some((error) =>
      error.includes("service-role"),
    ),
  );
  assert.ok(
    validateVercelEnv({
      ...validEnv,
      VITE_SUPABASE_ANON_KEY: "sb_secret_abcdefghijklmnopqrstuvwxyz",
    }).errors.some((error) => error.includes("service-role")),
  );
});

test("rejects server-secret-like VITE variable names", () => {
  assert.ok(
    validateVercelEnv({ ...validEnv, VITE_SUPABASE_SERVICE_ROLE_KEY: "x" }).errors.some((error) =>
      error.includes("Unsafe VITE_"),
    ),
  );
});
