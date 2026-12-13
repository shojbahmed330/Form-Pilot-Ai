import { describe, expect, it } from "vitest";
import type {
  CustomerDeletionJob,
  CustomerDeletionRequest,
} from "@formpilot/shared/customer-deletion";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../http/errors.js";
import {
  getCustomerDeletionStatus,
  requestCustomerDeletion,
  type CustomerDeletionServiceDependencies,
  type DeletionLedgerPort,
  type DeletionRequestPort,
  type DeletionRequestRecord,
} from "./service.js";

const customerId = "11111111-1111-4111-8111-111111111111";
const otherCustomerId = "22222222-2222-4222-8222-222222222222";
const tenantId = "33333333-3333-4333-8333-333333333333";
const otherTenantId = "44444444-4444-4444-8444-444444444444";
const requestId = "55555555-5555-4555-8555-555555555555";
const jobId = "66666666-6666-4666-8666-666666666666";

const customer: Principal = {
  type: "customer",
  userId: "77777777-7777-4777-8777-777777777777",
  tenantId,
  customerId,
};

function createStore(): DeletionRequestPort & {
  requests: Map<string, CustomerDeletionRequest>;
  jobs: Map<string, CustomerDeletionJob>;
  steps: DeletionRequestRecord["steps"];
} {
  const requests = new Map<string, CustomerDeletionRequest>();
  const jobs = new Map<string, CustomerDeletionJob>();
  let steps: DeletionRequestRecord["steps"] = [];

  return {
    requests,
    jobs,
    get steps() {
      return steps;
    },
    async findActiveByCustomer(candidate) {
      return [...requests.values()].find((request) => request.customerId === candidate);
    },
    async createRequest(input) {
      const existing = [...requests.values()].find(
        (request) => request.customerId === input.request.customerId,
      );

      if (existing !== undefined) {
        const existingJob = jobs.get(existing.requestId);

        if (existingJob === undefined) {
          throw new Error("Test store is inconsistent.");
        }

        return { request: existing, job: existingJob, created: false };
      }

      requests.set(input.request.requestId, input.request);
      jobs.set(input.request.requestId, input.job);
      steps = input.steps;

      return { request: input.request, job: input.job, created: true };
    },
  };
}

function createDeps(overrides: Partial<CustomerDeletionServiceDependencies> = {}) {
  const store = createStore();
  const ledger: DeletionLedgerPort = {
    get: async () => undefined,
  };
  const enqueued: Array<{ requestId: string; customerId: string; idempotencyKey: string }> = [];
  const enqueue = {
    enqueue: async (input: { requestId: string; customerId: string; idempotencyKey: string }) => {
      enqueued.push(input);
    },
  };
  const ids = [requestId, jobId];
  let index = 0;
  const deps: CustomerDeletionServiceDependencies = {
    store,
    ledger,
    enqueue,
    now: () => new Date("2026-12-13T10:00:00.000Z"),
    idFactory: () => ids[index++] ?? "99999999-9999-4999-8999-999999999999",
    ...overrides,
  };

  return { deps, store, enqueued };
}

function expectApiError(fn: () => Promise<unknown>, code: string): Promise<void> {
  return fn().then(
    () => {
      throw new Error(`Expected API error ${code}.`);
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe(code);
    },
  );
}

describe("customer deletion API service", () => {
  it("creates an idempotent deletion request for the authenticated customer", async () => {
    const { deps, store, enqueued } = createDeps();

    const result = await requestCustomerDeletion(customer, {}, deps);

    expect(result).toMatchObject({
      requestId,
      state: "requested",
      created: true,
      enqueued: true,
    });
    expect(store.requests.get(requestId)).toMatchObject({
      customerId,
      initiatedBy: "customer",
      initiatingTenantId: tenantId,
      state: "requested",
      verificationStatus: "pending",
      backupStatus: "pending",
    });
    expect(store.requests.get(requestId)?.deadlineAt).toBe("2026-12-20T10:00:00.000Z");
    expect(store.steps.map((step) => step.step)).toEqual([
      "access_revocation",
      "auth_deletion",
      "storage_cleanup",
      "database_cleanup",
      "backup_expiration",
      "verification",
    ]);
    expect(enqueued).toEqual([
      {
        requestId,
        customerId,
        idempotencyKey: `customer-deletion:${customerId}`,
      },
    ]);
  });

  it("does not create a second destructive job for a duplicate request", async () => {
    const { deps, store, enqueued } = createDeps();

    const first = await requestCustomerDeletion(customer, {}, deps);
    const second = await requestCustomerDeletion(customer, {}, deps);

    expect(first.created).toBe(true);
    expect(second).toMatchObject({ requestId, created: false, enqueued: false });
    expect(store.requests.size).toBe(1);
    expect(enqueued).toHaveLength(1);
  });

  it("rejects unauthenticated and staff principals", async () => {
    const { deps } = createDeps();
    const staff: Principal = {
      type: "staff",
      userId: "88888888-8888-4888-8888-888888888888",
      tenantId,
      role: "admin",
    };

    await expectApiError(() => requestCustomerDeletion(null, {}, deps), "unauthenticated");
    await expectApiError(() => requestCustomerDeletion(staff, {}, deps), "forbidden");
  });

  it("rejects deletion of another customer's account", async () => {
    const { deps } = createDeps();

    await expectApiError(
      () => requestCustomerDeletion(customer, { customerId: otherCustomerId }, deps),
      "forbidden",
    );
  });

  it("rejects a tenant that does not match the authenticated context", async () => {
    const { deps } = createDeps();

    await expectApiError(
      () => requestCustomerDeletion(customer, { tenantId: otherTenantId }, deps),
      "forbidden",
    );
  });

  it("rejects a malformed customer ID", async () => {
    const { deps } = createDeps();

    await expectApiError(
      () => requestCustomerDeletion(customer, { customerId: "not-a-uuid" }, deps),
      "validation_error",
    );
  });

  it("keeps the durable request when enqueue fails and raises an alert", async () => {
    const alerts: Array<{ code: string }> = [];
    const { deps, store } = createDeps({
      enqueue: {
        enqueue: async () => {
          throw new Error("queue unavailable");
        },
      },
      alerts: {
        raise: async (alert) => {
          alerts.push({ code: alert.code });
        },
      },
    });

    const result = await requestCustomerDeletion(customer, {}, deps);

    expect(result).toMatchObject({ created: true, enqueued: false });
    expect(store.requests.size).toBe(1);
    expect(alerts.map((alert) => alert.code)).toEqual(["deletion.enqueue_failed"]);
  });

  it("returns a completed status from the external ledger after local rows are gone", async () => {
    const { deps } = createDeps({
      ledger: {
        get: async () => ({ requestId, state: "purged" }),
      },
    });

    const result = await requestCustomerDeletion(customer, {}, deps);

    expect(result).toMatchObject({
      requestId,
      state: "completed",
      created: false,
      enqueued: false,
    });
  });

  it("reports active and completed status, and rejects a missing request", async () => {
    const { deps } = createDeps();
    await requestCustomerDeletion(customer, {}, deps);

    expect((await getCustomerDeletionStatus(customer, deps)).state).toBe("requested");

    const ledgerDeps = createDeps({
      ledger: {
        get: async () => ({ requestId, state: "purged" }),
      },
    });

    expect((await getCustomerDeletionStatus(customer, ledgerDeps.deps)).state).toBe("completed");

    const empty = createDeps();
    await expectApiError(() => getCustomerDeletionStatus(customer, empty.deps), "not_found");
  });
});
