import { pathToFileURL } from "node:url";
import { findUnsafeViteKeys } from "./check-vite-env.mjs";

const REQUIRED_KEYS = ["VITE_APP_ENV", "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"];

function isLocalHost(hostname) {
  return ["localhost", "127.0.0.1", "::1", "0.0.0.0"].includes(hostname.toLowerCase());
}

function validateHttpsUrl(key, value, errors, { allowPath = true } = {}) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    errors.push(`${key} must be a valid URL.`);
    return null;
  }
  if (parsed.protocol !== "https:") {
    errors.push(`${key} must use https:// for hosted production deployments.`);
    return null;
  }
  if (isLocalHost(parsed.hostname)) {
    errors.push(`${key} must point to a public host, not localhost.`);
    return null;
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    errors.push(`${key} must not contain credentials.`);
    return null;
  }
  if (parsed.hash.length > 0 || (!allowPath && parsed.pathname !== "/" && parsed.pathname !== "")) {
    errors.push(`${key} must not contain a path or fragment.`);
    return null;
  }
  return parsed;
}

function looksLikeSupabaseServiceRoleKey(value) {
  if (value.startsWith("sb_secret_")) return true;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return (
      payload !== null &&
      typeof payload === "object" &&
      (payload.role === "service_role" || payload.role === "supabase_admin")
    );
  } catch {
    return false;
  }
}

/**
 * Validates the public build-time environment required for a Vercel deployment.
 * Returns human-readable errors that name variables only — never their values.
 */
export function validateVercelEnv(env) {
  const errors = [];
  const warnings = [];
  const unsafeKeys = findUnsafeViteKeys(Object.keys(env));
  if (unsafeKeys.length > 0) {
    errors.push(`Unsafe VITE_ variable names found: ${unsafeKeys.join(", ")}.`);
  }

  for (const key of REQUIRED_KEYS) {
    const value = String(env[key] ?? "").trim();
    if (value.length === 0) errors.push(`${key} is missing.`);
  }

  const appEnv = String(env.VITE_APP_ENV ?? "").trim();
  if (appEnv.length > 0 && appEnv !== "production") {
    errors.push("VITE_APP_ENV must be production for hosted builds.");
  }

  const supabaseUrl = String(env.VITE_SUPABASE_URL ?? "").trim();
  if (supabaseUrl.length > 0) {
    validateHttpsUrl("VITE_SUPABASE_URL", supabaseUrl, errors);
  }

  const apiBaseUrl = String(env.VITE_API_BASE_URL ?? "").trim();
  if (apiBaseUrl.length === 0) {
    warnings.push(
      "VITE_API_BASE_URL is not set. The site will build and Supabase-only pages work, but API-powered features (chat, QR Print, uploads, email routes) stay disabled until you add the public HTTPS API URL and redeploy.",
    );
  } else {
    validateHttpsUrl("VITE_API_BASE_URL", apiBaseUrl, errors, { allowPath: false });
  }

  const anonKey = String(env.VITE_SUPABASE_ANON_KEY ?? "").trim();
  if (anonKey.length > 0) {
    if (anonKey.length < 20) {
      errors.push("VITE_SUPABASE_ANON_KEY looks too short.");
    } else if (looksLikeSupabaseServiceRoleKey(anonKey)) {
      errors.push(
        "VITE_SUPABASE_ANON_KEY looks like a Supabase service-role/secret key. Use the public anon/publishable key only.",
      );
    }
  }

  return { errors, warnings };
}

function main() {
  const isVercel = process.env.VERCEL === "1" || typeof process.env.VERCEL_ENV === "string";
  if (!isVercel) {
    console.log("Not running on Vercel; skipping Vercel environment preflight.");
    return;
  }

  const { errors, warnings } = validateVercelEnv(process.env);
  if (errors.length > 0) {
    console.error("Vercel environment is not ready.");
    console.error(
      "Add these in Vercel → Project → Settings → Environment Variables (Production and Preview), then redeploy:",
    );
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }

  for (const warning of warnings) console.warn(`Warning: ${warning}`);
  console.log(
    warnings.length > 0
      ? "Vercel environment preflight passed with warnings."
      : "Vercel environment preflight passed.",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
