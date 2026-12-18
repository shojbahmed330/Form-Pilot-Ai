export type AiWorkerErrorCode =
  | "provider_disabled"
  | "provider_timeout"
  | "provider_failed"
  | "provider_budget_exceeded"
  | "invalid_provider_config"
  | "invalid_provider_output"
  | "invalid_ai_output"
  | "consent_required"
  | "consent_unavailable"
  | "document_unavailable"
  | "source_port_failed"
  | "invalid_mapping_inputs"
  | "audit_unavailable"
  | "worker_api_unavailable"
  | "invalid_context"
  | "context_invalid"
  | "unauthorized_source"
  | "job_timeout"
  | "job_failed";

export type AiWorkerErrorOptions = {
  retryable?: boolean;
};

/**
 * Safe worker error carrying a stable machine code. Messages must never
 * include raw document content, personal data, or provider error text.
 */
export class AiWorkerError extends Error {
  readonly code: AiWorkerErrorCode;
  readonly retryable: boolean;

  constructor(code: AiWorkerErrorCode, message: string, options: AiWorkerErrorOptions = {}) {
    super(message);
    this.name = "AiWorkerError";
    this.code = code;
    this.retryable = options.retryable ?? false;
  }
}

export function toAiWorkerError(
  error: unknown,
  fallbackCode: AiWorkerErrorCode = "job_failed",
  retryable = true,
): AiWorkerError {
  if (error instanceof AiWorkerError) {
    return error;
  }

  return new AiWorkerError(fallbackCode, "AI worker operation failed.", { retryable });
}

const SAFE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Convert an unknown error into a stable, redacted code suitable for logs.
 * Never returns arbitrary error messages because they may contain PII.
 */
export function safeErrorCode(error: unknown, fallback = "unexpected_error"): string {
  if (error instanceof AiWorkerError) {
    return error.code;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    const code = (error as { code: string }).code;

    if (SAFE_CODE_PATTERN.test(code)) {
      return code;
    }
  }

  return fallback;
}
