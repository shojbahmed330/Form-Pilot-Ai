import {
  validateAiProviderConfig,
  type AiOperation,
  type AiProviderAdapterResponse,
  type AiProviderConfig,
} from "@formpilot/shared/ai";
import { AiWorkerError } from "./errors.js";

export type AiProviderRequest = {
  operation: AiOperation;
  prompt: string;
  timeoutMs: number;
  signal: AbortSignal;
};

export type AiProviderInvocation = {
  operation: AiOperation;
  prompt: string;
  signal?: AbortSignal;
};

/**
 * Provider-neutral adapter boundary. A real external provider is disabled by
 * default until owner/legal provider configuration (U-02 / OD-06) is approved.
 */
export type AiProviderAdapter = {
  readonly config: AiProviderConfig;
  invoke(request: AiProviderRequest): Promise<AiProviderAdapterResponse>;
};

export function createDisabledAiProviderAdapter(): AiProviderAdapter {
  const config = validateAiProviderConfig({
    provider: "disabled",
    model: "disabled",
    promptVersion: "disabled",
    enabled: false,
    timeoutMs: 1_000,
    maxCostCents: 0,
  });

  return {
    config,
    async invoke() {
      throw new AiWorkerError("provider_disabled", "No external AI provider is enabled.", {
        retryable: false,
      });
    },
  };
}

export function resolveEnabledProviderConfig(adapter: AiProviderAdapter): AiProviderConfig {
  let config: AiProviderConfig;

  try {
    config = validateAiProviderConfig(adapter.config);
  } catch {
    throw new AiWorkerError("invalid_provider_config", "AI provider configuration is invalid.", {
      retryable: false,
    });
  }

  if (!config.enabled) {
    throw new AiWorkerError("provider_disabled", "No external AI provider is enabled.", {
      retryable: false,
    });
  }

  return config;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validateProviderResponse(
  response: unknown,
  config: AiProviderConfig,
): AiProviderAdapterResponse {
  if (!isRecord(response)) {
    throw new AiWorkerError("invalid_provider_output", "AI provider response is invalid.", {
      retryable: false,
    });
  }

  if (response.provider !== config.provider || response.model !== config.model) {
    throw new AiWorkerError(
      "invalid_provider_output",
      "AI provider identity does not match config.",
      {
        retryable: false,
      },
    );
  }

  if (
    typeof response.output === "undefined" ||
    typeof response.durationMs !== "number" ||
    !Number.isFinite(response.durationMs) ||
    response.durationMs < 0
  ) {
    throw new AiWorkerError("invalid_provider_output", "AI provider response is invalid.", {
      retryable: false,
    });
  }

  for (const optionalNumber of ["tokenCount", "costCents"] as const) {
    const value = response[optionalNumber];

    if (
      value !== undefined &&
      (typeof value !== "number" || !Number.isInteger(value) || value < 0)
    ) {
      throw new AiWorkerError("invalid_provider_output", "AI provider response is invalid.", {
        retryable: false,
      });
    }
  }

  if (typeof response.costCents === "number" && response.costCents > config.maxCostCents) {
    throw new AiWorkerError("provider_budget_exceeded", "AI provider cost budget was exceeded.", {
      retryable: false,
    });
  }

  if (config.maxLatencyMs !== undefined && response.durationMs > config.maxLatencyMs) {
    throw new AiWorkerError(
      "provider_budget_exceeded",
      "AI provider latency budget was exceeded.",
      {
        retryable: false,
      },
    );
  }

  return response as AiProviderAdapterResponse;
}

export async function invokeAiProvider(
  adapter: AiProviderAdapter,
  invocation: AiProviderInvocation,
): Promise<AiProviderAdapterResponse> {
  const config = resolveEnabledProviderConfig(adapter);

  if (invocation.signal?.aborted) {
    throw new AiWorkerError("job_timeout", "AI job timed out.", { retryable: true });
  }

  const controller = new AbortController();
  const onOuterAbort = (): void => {
    controller.abort();
  };
  invocation.signal?.addEventListener("abort", onOuterAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(
        new AiWorkerError("provider_timeout", "AI provider request timed out.", {
          retryable: true,
        }),
      );
    }, config.timeoutMs);
  });

  try {
    const response = await Promise.race([
      adapter.invoke({
        operation: invocation.operation,
        prompt: invocation.prompt,
        timeoutMs: config.timeoutMs,
        signal: controller.signal,
      }),
      timeoutPromise,
    ]);

    if (invocation.signal?.aborted) {
      throw new AiWorkerError("job_timeout", "AI job timed out.", { retryable: true });
    }

    return validateProviderResponse(response, config);
  } catch (error) {
    if (error instanceof AiWorkerError) {
      throw error;
    }

    if (invocation.signal?.aborted) {
      throw new AiWorkerError("job_timeout", "AI job timed out.", { retryable: true });
    }

    if (controller.signal.aborted) {
      throw new AiWorkerError("provider_timeout", "AI provider request timed out.", {
        retryable: true,
      });
    }

    throw new AiWorkerError("provider_failed", "AI provider request failed.", {
      retryable: true,
    });
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }

    invocation.signal?.removeEventListener("abort", onOuterAbort);
  }
}
