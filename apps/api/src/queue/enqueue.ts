import { isUuid } from "@formpilot/shared/ids";
import { JOB_TYPES, type JobType } from "@formpilot/shared/job-token";
import {
  QueueError,
  type EnqueueJobRequest,
  type EnqueuedJob,
  type QueueProducer,
} from "@formpilot/shared/jobs";

const ALLOWED_FIELDS = new Set(["jobType", "tenantId", "payloadRef", "idempotencyKey"]);
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type JobEnqueuer = {
  enqueueJob(input: EnqueueJobRequest): Promise<EnqueuedJob>;
};

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new QueueError("invalid_request", `Queue request field ${field} is required.`);
  }

  return value;
}

export function validateEnqueueJobRequest(input: EnqueueJobRequest): EnqueueJobRequest {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new QueueError("invalid_request", "Queue request must be an object.");
  }

  const unknownFields = Object.keys(input).filter((field) => !ALLOWED_FIELDS.has(field));

  if (unknownFields.length > 0) {
    throw new QueueError("invalid_request", "Queue request contains unsupported fields.");
  }

  const jobType = requireNonEmptyString(input.jobType, "jobType");

  if (!JOB_TYPES.includes(jobType as JobType)) {
    throw new QueueError("invalid_job_type", "Queue request job type is not allowed.");
  }

  const tenantId = requireNonEmptyString(input.tenantId, "tenantId");

  if (!isUuid(tenantId)) {
    throw new QueueError("invalid_tenant", "Queue request tenant ID must be a UUID.");
  }

  const payloadRef = requireNonEmptyString(input.payloadRef, "payloadRef");

  if (!isUuid(payloadRef)) {
    throw new QueueError(
      "invalid_payload_ref",
      "Queue request payload reference must be an opaque UUID.",
    );
  }

  const idempotencyKey = requireNonEmptyString(input.idempotencyKey, "idempotencyKey");

  if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    throw new QueueError(
      "invalid_idempotency_key",
      "Queue request idempotency key must be a bounded opaque token.",
    );
  }

  return {
    jobType: jobType as JobType,
    tenantId,
    payloadRef,
    idempotencyKey,
  };
}

export async function enqueueJob(
  producer: QueueProducer,
  input: EnqueueJobRequest,
): Promise<EnqueuedJob> {
  return producer.enqueue(validateEnqueueJobRequest(input));
}

export function createJobEnqueuer(producer: QueueProducer): JobEnqueuer {
  if (producer === null || typeof producer !== "object" || typeof producer.enqueue !== "function") {
    throw new Error("A queue producer is required.");
  }

  return {
    enqueueJob: (input) => enqueueJob(producer, input),
  };
}
