export const ERROR_CODES = [
  "validation_error",
  "unauthenticated",
  "forbidden",
  "not_found",
  "conflict",
  "consent_required",
  "approval_required",
  "approval_expired",
  "stale_snapshot",
  "stale_integration",
  "duplicate_submission",
  "invalid_approval_transition",
  "rate_limited",
  "dependency_unavailable",
  "internal_error",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

const STATUS_BY_CODE: Record<ErrorCode, number> = {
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

export type SerializedError = {
  error: {
    code: ErrorCode;
    message: string;
    request_id?: string;
    details?: Record<string, unknown>;
  };
};

export type AppErrorOptions = {
  status?: number;
  details?: Record<string, unknown>;
  requestId?: string;
  cause?: unknown;
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.status = options.status ?? STATUS_BY_CODE[code];
    if (options.details !== undefined) this.details = options.details;
    if (options.requestId !== undefined) this.requestId = options.requestId;
  }

  toJSON(): SerializedError {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.requestId === undefined ? {} : { request_id: this.requestId }),
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }
}

export function serializeError(error: unknown, requestId?: string): SerializedError {
  if (error instanceof AppError) {
    const serialized = error.toJSON();
    if (requestId !== undefined && serialized.error.request_id === undefined) {
      serialized.error.request_id = requestId;
    }
    return serialized;
  }

  return {
    error: {
      code: "internal_error",
      message: "An unexpected error occurred.",
      ...(requestId === undefined ? {} : { request_id: requestId }),
    },
  };
}
