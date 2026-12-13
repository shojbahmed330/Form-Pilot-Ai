import assert from "node:assert/strict";
import test from "node:test";
import { findBundleSecretHits } from "./check-bundle-secrets.mjs";

function jwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature-value`;
}

test("allows the public Supabase anon role JWT", () => {
  assert.deepEqual(findBundleSecretHits(jwt({ role: "anon" })), []);
});

test("rejects a service-role JWT", () => {
  assert.match(findBundleSecretHits(jwt({ role: "service_role" })).join(" "), /service_role/);
});

test("rejects explicit service-role and provider key patterns", () => {
  assert.ok(findBundleSecretHits("SUPABASE_SERVICE_ROLE_KEY=abc").length > 0);
  assert.ok(findBundleSecretHits("AI_PROVIDER_API_KEY=abc").length > 0);
});
