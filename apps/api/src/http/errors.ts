import type { ErrorCode } from "@formpilot/shared/errors";

export const API_ERROR_STATUS: Record<ErrorCode, number> = {
  validation_error: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  consent_required: 422,
  approval_required: 422,
  approval_expired: 422,
  stale_snapshot: 409,
  stale_integration: 409,
  duplicate_submission: 409,
  invalid_approval_transition: 409,
  rate_limited: 429,
  dependency_unavailable: 503,
  internal_error: 500,
};

export type ApiErrorBody = {
  error: {
    code: ErrorCode;
    message: string;
    request_id: string;
    details?: Record<string, unknown>;
  };
};

export type ApiErrorOptions = {
  status?: number;
  details?: Record<string, unknown>;
};

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = options.status ?? API_ERROR_STATUS[code] ?? 500;

    if (options.details !== undefined) {
      this.details = options.details;
    }
  }

  toBody(requestId: string): ApiErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        request_id: requestId,
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }
}

export type ApiErrorResponse = {
  statusCode: number;
  body: ApiErrorBody;
};

export function toErrorResponse(error: unknown, requestId: string): ApiErrorResponse {
  if (error instanceof ApiError) {
    return { statusCode: error.status, body: error.toBody(requestId) };
  }

  return {
    statusCode: 500,
    body: {
      error: {
        code: "internal_error",
        message: "An unexpected error occurred.",
        request_id: requestId,
      },
    },
  };
}
