import { describe, expect, it } from "vitest";
import {
  DELETION_STEP_ORDER,
  type CustomerDeletionJob,
  type CustomerDeletionRequest,
  type CustomerDeletionStep,
} from "@formpilot/shared/customer-deletion";
import {
  asCustomerId,
  asDeletionJobId,
  asDeletionRequestId,
  asTenantId,
} from "@formpilot/shared/domain-ids";
import { DeletionDeadlineMonitor, monitorDeletionDeadlines } from "./deadline-monitor.js";
import {
  CollectingAlertSink,
  InMemoryDeletionStore,
  MutableClock,
} from "./testing/in-memory-adapters.js";

const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");
const tenantId = asTenantId("33333333-3333-4333-8333-333333333333");
const requestedAt = "2026-12-13T10:00:00.000Z";
const deadlineAt = "2026-12-20T10:00:00.000Z";

async function seedRequest(
  store: InMemoryDeletionStore,
  options: {
    state?: CustomerDeletionRequest["state"];
    jobNextAttemptAt?: string;
    deadlineAt?: string;
  } = {},
): Promise<void> {
  const requestId = asDeletionRequestId("55555555-5555-4555-8555-555555555555");
  const jobId = asDeletionJobId("66666666-6666-4666-8666-666666666666");
  const state = options.state ?? "requested";
  const request: CustomerDeletionRequest = {
    requestId,
    customerId,
    initiatedBy: "customer",
    initiatingTenantId: tenantId,
    state,
    requestedAt,
    deadlineAt: options.deadlineAt ?? deadlineAt,
    verificationStatus: "pending",
    backupStatus: "pending",
  };
  const job: CustomerDeletionJob = {
    jobId,
    requestId,
    customerId,
    state,
    attempt: 1,
    maxAttempts: 3,
    nextAttemptAt: options.jobNextAttemptAt ?? requestedAt,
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

  await store.createRequest({
    request,
    job,
    steps,
    idempotencyKey: `customer-deletion:${customerId}`,
  });
}

describe("deletion deadline monitor", () => {
  it("raises one visible alert for an overdue deletion", async () => {
    const clock = new MutableClock(deadlineAt);
    const store = new InMemoryDeletionStore(() => clock.now());
    const alerts = new CollectingAlertSink();
    await seedRequest(store);
    clock.advanceMs(60_000);

    const monitor = new DeletionDeadlineMonitor({ store, alerts, clock });
    const first = await monitor.run();
    const second = await monitor.run();

    expect(first.alertsRaised).toBe(1);
    expect(second.alertsRaised).toBe(0);
    expect(alerts.codes()).toEqual(["deletion.deadline_breached"]);
    expect(
      (await store.getRequest(asDeletionRequestId("55555555-5555-4555-8555-555555555555")))
        ?.deadlineBreachedAt,
    ).toBeDefined();
  });

  it("alerts when a deletion requires manual attention", async () => {
    const clock = new MutableClock(requestedAt);
    const store = new InMemoryDeletionStore(() => clock.now());
    const alerts = new CollectingAlertSink();
    await seedRequest(store, { state: "requires_attention" });

    const result = await monitorDeletionDeadlines({ store, alerts, clock });

    expect(result.alertsRaised).toBe(1);
    expect(alerts.codes()).toEqual(["deletion.requires_attention"]);
  });

  it("alerts when backup expiry approaches the deadline", async () => {
    const clock = new MutableClock("2026-12-20T09:00:00.000Z");
    const store = new InMemoryDeletionStore(() => clock.now());
    const alerts = new CollectingAlertSink();
    await seedRequest(store, {
      state: "backup_expiration_pending",
      jobNextAttemptAt: "2026-12-20T09:00:00.000Z",
    });

    const result = await monitorDeletionDeadlines({ store, alerts, clock });

    expect(result.alertsRaised).toBe(1);
    expect(alerts.codes()).toEqual(["deletion.backup_deadline_approaching"]);
  });

  it("alerts on a stalled job", async () => {
    const clock = new MutableClock("2026-12-14T10:00:00.000Z");
    const store = new InMemoryDeletionStore(() => clock.now());
    const alerts = new CollectingAlertSink();
    await seedRequest(store, { jobNextAttemptAt: "2026-12-13T10:00:00.000Z" });

    const result = await monitorDeletionDeadlines({
      store,
      alerts,
      clock,
      staleAfterMs: 60_000,
    });

    expect(result.alertsRaised).toBe(1);
    expect(alerts.codes()).toEqual(["deletion.job_stalled"]);
  });
});
