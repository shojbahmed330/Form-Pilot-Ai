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
  asShopId,
  asTenantId,
} from "@formpilot/shared/domain-ids";
import { createSafeLogger } from "../observability/logger.js";
import { CustomerKeyRing } from "./crypto-erasure.js";
import { isRestoredCustomerBlocked, replayDeletionLedger } from "./restore-protection.js";
import { runNextDeletionJob } from "./runner.js";
import {
  CollectingAlertSink,
  HmacCustomerReferenceHasher,
  InMemoryAccessBlock,
  InMemoryAuthDeletionPort,
  InMemoryCache,
  InMemoryCustomerDataStore,
  InMemoryDeletionLedger,
  InMemoryDeletionStore,
  InMemoryStorage,
  MutableClock,
} from "./testing/in-memory-adapters.js";

const customerId = asCustomerId("11111111-1111-4111-8111-111111111111");
const tenantId = asTenantId("33333333-3333-4333-8333-333333333333");
const shopId = asShopId("44444444-4444-4444-8444-444444444444");
const requestId = asDeletionRequestId("55555555-5555-4555-8555-555555555555");
const jobId = asDeletionJobId("66666666-6666-4666-8666-666666666666");
const requestedAt = "2026-12-13T10:00:00.000Z";
const deadlineAt = "2026-12-20T10:00:00.000Z";
const bucket = "customer-documents";
const objectPath = `customers/${customerId}/passport.pdf`;

function createHarness() {
  const clock = new MutableClock(requestedAt);
  const store = new InMemoryDeletionStore(() => clock.now());
  const data = new InMemoryCustomerDataStore();
  const auth = new InMemoryAuthDeletionPort();
  const storage = new InMemoryStorage();
  const accessBlock = new InMemoryAccessBlock();
  const cache = new InMemoryCache();
  const ledger = new InMemoryDeletionLedger();
  const alerts = new CollectingAlertSink();
  const keys = new CustomerKeyRing();
  const loggerLines: string[] = [];

  data.seed({
    customerId,
    tenantId,
    shopId,
    profileVersionCount: 1,
    profileFieldCount: 3,
    grantPurpose: "profile.read",
    documentObjects: [{ bucket, objectPath }],
    authUserIds: [customerId],
  });
  data.setBuckets(customerId, [bucket]);
  storage.seedObject(bucket, objectPath);
  auth.seedUser(customerId);
  cache.add(customerId, "profile:summary");

  const request: CustomerDeletionRequest = {
    requestId,
    customerId,
    initiatedBy: "customer",
    initiatingTenantId: tenantId,
    state: "requested",
    requestedAt,
    deadlineAt,
    verificationStatus: "pending",
    backupStatus: "pending",
  };
  const job: CustomerDeletionJob = {
    jobId,
    requestId,
    customerId,
    state: "requested",
    attempt: 1,
    maxAttempts: 3,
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

  const deps = {
    store,
    customerData: data,
    auth,
    storage,
    accessBlock,
    cache,
    keys,
    hasher: new HmacCustomerReferenceHasher("test-tombstone-hmac-key-32-bytes!!"),
    ledger,
    alerts,
    logger: createSafeLogger({
      service: "restore-test",
      level: "debug",
      sink: { write: (line) => loggerLines.push(line) },
    }),
    clock,
    workerId: "deletion-worker-restore",
    policy: {
      retry: { baseDelayMs: 1_000, maxDelayMs: 8_000 },
      maxAttempts: 3,
      leaseMs: 60_000,
      storagePrefix: (id: string) => `customers/${id}/`,
      backup: {
        dailyBackupRetentionDays: 0,
        pitrEnabled: false,
        managedBackupSelectiveDelete: false,
      },
      requireAuthAbsence: true,
    },
  };

  return {
    clock,
    store,
    data,
    auth,
    storage,
    ledger,
    alerts,
    deps,
    bootstrap: async () => {
      await store.createRequest({
        request,
        job,
        steps,
        idempotencyKey: `customer-deletion:${customerId}`,
      });
      await ledger.record({ customerId, requestId, requestedAt, deadlineAt });
    },
  };
}

describe("restore protection", () => {
  it("re-purges restored data and keeps the customer blocked", async () => {
    const harness = createHarness();
    await harness.bootstrap();
    const storeSnapshot = harness.store.snapshot();
    const dataSnapshot = harness.data.snapshot();

    expect((await runNextDeletionJob(harness.deps)).status).toBe("completed");
    expect((await harness.data.verifyNoCustomerData(customerId)).total).toBe(0);

    harness.store.restore(storeSnapshot);
    harness.data.restore(dataSnapshot);
    harness.auth.seedUser(customerId);

    expect((await harness.data.verifyNoCustomerData(customerId)).total).toBeGreaterThan(0);
    expect(await harness.auth.isUserAbsent(customerId)).toBe(false);
    expect(await isRestoredCustomerBlocked(harness.ledger, customerId)).toBe(true);

    const replay = await replayDeletionLedger({
      ledger: harness.ledger,
      store: harness.store,
      customerData: harness.data,
      auth: harness.auth,
      alerts: harness.alerts,
      clock: harness.clock,
    });

    expect(replay).toMatchObject({ scanned: 1, purged: 1, failed: [] });
    expect((await harness.data.verifyNoCustomerData(customerId)).total).toBe(0);
    expect(await harness.auth.isUserAbsent(customerId)).toBe(true);
    expect(await harness.ledger.get(customerId)).toMatchObject({ state: "purged" });
    expect(await harness.store.findRequestByCustomer(customerId)).toMatchObject({
      state: "requested",
    });
  });

  it("keeps access blocked and alerts when restore replay cannot delete Auth", async () => {
    const harness = createHarness();
    await harness.bootstrap();
    harness.auth.failNextDeletes(5);

    const replay = await replayDeletionLedger({
      ledger: harness.ledger,
      store: harness.store,
      customerData: harness.data,
      auth: harness.auth,
      alerts: harness.alerts,
      clock: harness.clock,
    });

    expect(replay.failed).toHaveLength(1);
    expect(replay.failed[0]?.errorCode).toContain("auth_delete_failed");
    expect(replay.purged).toBe(0);
    expect(await harness.ledger.get(customerId)).toMatchObject({ state: "recorded" });
    expect(await harness.store.findRequestByCustomer(customerId)).toBeDefined();
    expect(harness.alerts.codes()).toContain("restore.deletion_replay_failed");
  });

  it("treats an unknown customer as not blocked by the external ledger", async () => {
    const harness = createHarness();

    expect(await isRestoredCustomerBlocked(harness.ledger, customerId)).toBe(false);
  });
});
