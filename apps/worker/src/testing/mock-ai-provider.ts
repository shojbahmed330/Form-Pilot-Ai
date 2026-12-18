import {
  validateAiProviderConfig,
  type AiProviderAdapterResponse,
  type AiProviderConfig,
} from "@formpilot/shared/ai";
import type { AiProviderAdapter, AiProviderRequest } from "../ai/provider.js";

export type MockAiProviderResult = {
  output: unknown;
  provider?: string;
  model?: string;
  durationMs?: number;
  tokenCount?: number;
  costCents?: number;
};

export type MockAiProviderStep =
  | MockAiProviderResult
  | { error: Error; durationMs?: number }
  | { waitForAbort: true }
  | ((
      request: AiProviderRequest,
    ) =>
      | Promise<MockAiProviderResult | { error: Error }>
      | MockAiProviderResult
      | { error: Error });

export type MockAiProviderOptions = {
  config?: Partial<AiProviderConfig>;
  steps?: MockAiProviderStep[];
  handler?: (
    request: AiProviderRequest,
  ) => Promise<MockAiProviderResult | { error: Error }> | MockAiProviderResult | { error: Error };
};

export type MockAiProvider = {
  adapter: AiProviderAdapter;
  calls: AiProviderRequest[];
  config: AiProviderConfig;
};

/**
 * Test-only deterministic provider adapter. It never performs network calls.
 */
export function createMockAiProviderAdapter(options: MockAiProviderOptions = {}): MockAiProvider {
  const config = validateAiProviderConfig({
    provider: "mock",
    model: "mock-v1",
    promptVersion: "p1",
    enabled: true,
    timeoutMs: 5_000,
    maxCostCents: 25,
    maxLatencyMs: 10_000,
    ...options.config,
  });
  const calls: AiProviderRequest[] = [];
  const steps = [...(options.steps ?? [])];

  const adapter: AiProviderAdapter = {
    config,
    async invoke(request) {
      calls.push(request);

      let step: MockAiProviderStep | undefined;

      if (options.handler !== undefined) {
        step = await options.handler(request);
      } else {
        const next = steps.shift();
        step = typeof next === "function" ? await next(request) : next;
      }

      const resolved = step ?? { output: { fields: [], mappings: [], suggestions: [] } };

      if ("error" in resolved) {
        throw resolved.error;
      }

      if ("waitForAbort" in resolved) {
        return new Promise<AiProviderAdapterResponse>((_, reject) => {
          if (request.signal.aborted) {
            reject(new Error("aborted"));
            return;
          }

          request.signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
      }

      return {
        provider: resolved.provider ?? config.provider,
        model: resolved.model ?? config.model,
        output: resolved.output,
        durationMs: resolved.durationMs ?? 1,
        ...(resolved.tokenCount === undefined ? {} : { tokenCount: resolved.tokenCount }),
        ...(resolved.costCents === undefined ? {} : { costCents: resolved.costCents }),
      };
    },
  };

  return { adapter, calls, config };
}
