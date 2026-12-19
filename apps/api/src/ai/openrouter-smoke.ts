import {
  createOpenRouterProvider,
  OpenRouterError,
  parseOpenRouterEnv,
} from "./openrouter-provider.js";

/**
 * Local-only OpenRouter connectivity smoke test. It sends one synthetic
 * non-PII prompt and prints only metadata (provider/model/latency/hash). The
 * API key is read only from server-side environment variables and is never
 * printed.
 */
async function main(): Promise<void> {
  const config = parseOpenRouterEnv(process.env);

  if (!config.enabled) {
    console.error("AI_PROVIDER_ENABLED is not true; OpenRouter is disabled.");
    process.exitCode = 1;
    return;
  }

  const provider = createOpenRouterProvider(config);
  const result = await provider.invoke({
    operation: "suggest_requirements",
    prompt:
      'Return exactly this JSON object and nothing else: {"ok":true,"note":"synthetic-smoke"}',
  });

  console.log(
    JSON.stringify({
      ok: true,
      provider: result.provider,
      model: result.model,
      durationMs: result.durationMs,
      ...(result.tokenCount === undefined ? {} : { tokenCount: result.tokenCount }),
      responseHash: result.responseHash,
    }),
  );
}

try {
  await main();
} catch (error) {
  if (error instanceof OpenRouterError) {
    console.error(JSON.stringify({ ok: false, code: error.code, retryable: error.retryable }));
  } else {
    console.error(JSON.stringify({ ok: false, code: "smoke_failed" }));
  }
  process.exitCode = 1;
}
