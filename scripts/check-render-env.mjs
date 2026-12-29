import { pathToFileURL } from "node:url";
import { validateVercelEnv } from "./check-vercel-env.mjs";

/**
 * Render static-site build preflight. Reuses the same public-env rules as the
 * Vercel preflight (required: VITE_APP_ENV, VITE_SUPABASE_URL,
 * VITE_SUPABASE_ANON_KEY; VITE_API_BASE_URL warns when missing).
 */
export function validateRenderEnv(env) {
  return validateVercelEnv(env);
}

function main() {
  const { errors, warnings } = validateRenderEnv(process.env);
  if (errors.length > 0) {
    console.error("Render environment is not ready.");
    console.error("Add these in Render → Static Site → Environment, then trigger a new deploy:");
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }

  for (const warning of warnings) console.warn(`Warning: ${warning}`);
  console.log(
    warnings.length > 0
      ? "Render environment preflight passed with warnings."
      : "Render environment preflight passed.",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
