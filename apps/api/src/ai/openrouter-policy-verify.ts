import { parseOpenRouterEnv } from "./openrouter-provider.js";
import {
  parsePolicyAttestationEnv,
  resolveAllowedProvidersFromEnv,
  verifyOpenRouterPolicyLive,
} from "./openrouter-policy.js";

/**
 * Local verification command for OpenRouter provider/privacy readiness.
 * Prints only the sanitized evidence report; never prints the API key.
 * Exit code 0 means all technical/dashboard/contractual checks passed.
 */
async function main(): Promise<void> {
  const config = parseOpenRouterEnv(process.env);
  if (config.apiKey === undefined) {
    console.error(
      JSON.stringify({
        error: "openrouter_api_key_missing",
        message: "AI_PROVIDER_API_KEY or OPENROUTER_API_KEY is required.",
      }),
    );
    process.exitCode = 1;
    return;
  }

  const report = await verifyOpenRouterPolicyLive({
    apiKey: config.apiKey,
    model: config.model,
    baseUrl: config.baseUrl,
    allowedProviders: resolveAllowedProvidersFromEnv(process.env),
    attestations: parsePolicyAttestationEnv(process.env),
  });

  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.readyForCustomerDocuments ? 0 : 2;
}

try {
  await main();
} catch (error) {
  console.error(
    JSON.stringify({
      error: "openrouter_policy_verification_failed",
      message: error instanceof Error ? error.message : "Unknown verification failure.",
    }),
  );
  process.exitCode = 1;
}
