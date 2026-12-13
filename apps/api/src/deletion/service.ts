import { randomUUID } from "node:crypto";
import {
  DELETION_STEP_ORDER,
  computeDeletionDeadline,
  deletionIdempotencyKey,
  type CustomerDeletionJob,
  type CustomerDeletionRequest,
  type CustomerDeletionState,
  type CustomerDeletionStep,
} from "@formpilot/shared/customer-deletion";
import {
  asCustomerId,
  asDeletionJobId,
  asDeletionRequestId,
  asTenantId,
} from "@formpilot/shared/domain-ids";
import { isUuid } from "@formpilot/shared/ids";
import { ApiError } from "../http/errors.js";
import { requireCustomer } from "../auth/guards.js";
import type { Principal } from "../auth/principal.js";

export type CustomerDeletionRequestInput = {
  customerId?: string;
  tenantId?: string;
};

export type DeletionRequestRecord = {
  request: CustomerDeletionRequest;
  job: CustomerDeletionJob;
  steps: CustomerDeletionStep[];
  idempotencyKey: string;
};

export type DeletionRequestPort = {
  findActiveByCustomer(
    customerId: CustomerDeletionRequest["customerId"],
  ): Promise<CustomerDeletionRequest | undefined>;
  createRequest(input: DeletionRequestRecord): Promise<{
    request: CustomerDeletionRequest;
    job: CustomerDeletionJob;
    created: boolean;
  }>;
};

export type DeletionLedgerPort = {
  get(customerId: CustomerDeletionRequest["customerId"]): Promise<
    | {
        requestId: string;
        state: "recorded" | "purged";
      }
    | undefined
  >;
};

export type DeletionEnqueuePort = {
  enqueue(input: { requestId: string; customerId: string; idempotencyKey: string }): Promise<void>;
};

export type DeletionAlertPort = {
  raise(input: {
    code: string;
    severity: "warning" | "critical";
    message: string;
    requestId: string;
    detailCode?: string;
  }): Promise<void>;
};

export type CustomerDeletionServiceDependencies = {
  store: DeletionRequestPort;
  ledger: DeletionLedgerPort;
  enqueue: DeletionEnqueuePort;
  alerts?: DeletionAlertPort;
  now?: () => Date;
  idFactory?: () => string;
  maxAttempts?: number;
};

export type CustomerDeletionResult = {
  requestId: string;
  state: CustomerDeletionState;
  created: boolean;
  enqueued: boolean;
};

/**
 * A customer may delete only their own permanent identity. Staff principals are
 * rejected, a supplied customer ID must match the authenticated principal, and
 * a supplied tenant must match the active tenant context. The deletion itself
 * is global across shops; it never accepts a tenant-scoped destructive target.
 */
export function assertCustomerDeletionScope(
  principal: Principal | null,
  input: CustomerDeletionRequestInput,
): { customerId: CustomerDeletionRequest["customerId"]; tenantId: string } {
  const customer = requireCustomer(principal);

  if (input.customerId !== undefined && !isUuid(input.customerId)) {
    throw new ApiError("validation_error", "Customer ID must be a UUID.");
  }

  const customerId = asCustomerId(input.customerId ?? customer.customerId);

  if (customerId !== customer.customerId) {
    throw new ApiError("forbidden", "A customer may delete only their own account.");
  }

  if (input.tenantId !== undefined && input.tenantId !== customer.tenantId) {
    throw new ApiError(
      "forbidden",
      "The supplied tenant does not match the authenticated context.",
    );
  }

  return { customerId, tenantId: customer.tenantId };
}

export async function requestCustomerDeletion(
  principal: Principal | null,
  input: CustomerDeletionRequestInput,
  deps: CustomerDeletionServiceDependencies,
): Promise<CustomerDeletionResult> {
  const scope = assertCustomerDeletionScope(principal, input);
  const existing = await deps.store.findActiveByCustomer(scope.customerId);

  if (existing !== undefined) {
    return {
      requestId: existing.requestId,
      state: existing.state,
      created: false,
      enqueued: false,
    };
  }

  const ledgerEntry = await deps.ledger.get(scope.customerId);

  if (ledgerEntry !== undefined) {
    return {
      requestId: ledgerEntry.requestId,
      state: ledgerEntry.state === "purged" ? "completed" : "requested",
      created: false,
      enqueued: false,
    };
  }

  const now = deps.now === undefined ? new Date() : deps.now();
  const idFactory = deps.idFactory ?? randomUUID;
  const requestId = asDeletionRequestId(idFactory());
  const jobId = asDeletionJobId(idFactory());
  const requestedAt = now.toISOString();
  const idempotencyKey = deletionIdempotencyKey(scope.customerId);
  const request: CustomerDeletionRequest = {
    requestId,
    customerId: scope.customerId,
    initiatedBy: "customer",
    initiatingTenantId: asTenantId(scope.tenantId),
    state: "requested",
    requestedAt,
    deadlineAt: computeDeletionDeadline(now),
    verificationStatus: "pending",
    backupStatus: "pending",
  };
  const job: CustomerDeletionJob = {
    jobId,
    requestId,
    customerId: scope.customerId,
    state: "requested",
    attempt: 1,
    maxAttempts: deps.maxAttempts ?? 6,
    nextAttemptAt: requestedAt,
    createdAt: requestedAt,
    updatedAt: requestedAt,
  };
  const steps: CustomerDeletionStep[] = DELETION_STEP_ORDER.map((step) => ({
    requestId,
    step,
    status: "pending",
    attempt: 1,
    updatedAt: requestedAt,
  }));

  const created = await deps.store.createRequest({
    request,
    job,
    steps,
    idempotencyKey,
  });

  if (!created.created) {
    return {
      requestId: created.request.requestId,
      state: created.request.state,
      created: false,
      enqueued: false,
    };
  }

  let enqueued = true;

  try {
    await deps.enqueue.enqueue({
      requestId,
      customerId: scope.customerId,
      idempotencyKey,
    });
  } catch {
    enqueued = false;
    await deps.alerts?.raise({
      code: "deletion.enqueue_failed",
      severity: "critical",
      message:
        "Deletion request was persisted but could not be enqueued; durable retry is required.",
      requestId,
      detailCode: "enqueue_failed",
    });
  }

  return {
    requestId,
    state: "requested",
    created: true,
    enqueued,
  };
}

export async function getCustomerDeletionStatus(
  principal: Principal | null,
  deps: Pick<CustomerDeletionServiceDependencies, "store" | "ledger">,
): Promise<CustomerDeletionResult> {
  const customer = requireCustomer(principal);
  const customerId = asCustomerId(customer.customerId);
  const existing = await deps.store.findActiveByCustomer(customerId);

  if (existing !== undefined) {
    return {
      requestId: existing.requestId,
      state: existing.state,
      created: false,
      enqueued: false,
    };
  }

  const ledgerEntry = await deps.ledger.get(customerId);

  if (ledgerEntry !== undefined) {
    return {
      requestId: ledgerEntry.requestId,
      state: ledgerEntry.state === "purged" ? "completed" : "requested",
      created: false,
      enqueued: false,
    };
  }

  throw new ApiError("not_found", "No deletion request exists for this customer.");
}
