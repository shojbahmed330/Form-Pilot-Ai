import { describe, expect, it } from "vitest";
import {
  DELETION_STEP_ORDER,
  type CustomerDeletionJob,
  type CustomerDeletionRequest,
  type CustomerDeletionStep,
  type StorageVersioningStatus,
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
import { runNextDeletionJob } from "./runner.js";
import type { CustomerDataStore, DeletionRunnerDependencies, ResidualDataReport } from "./types.js";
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
const otherCustomerId = asCustomerId("22222222-2222-4222-8222-222222222222");
const tenantId = asTenantId("33333333-3333-4333-8333-333333333333");
const shopId = asShopId("44444444-4444-4444-8444-444444444444");
const requestId = asDeletionRequestId("55555555-5555-4555-8555-555555555555");
const jobId = asDeletionJobId("66666666-6666-4666-8666-666666666666");
const requestedAt = "2026-12-13T10:00:00.000Z";
const bucket = "customer-documents";

type Harness = {
  clock: MutableClock;
  store: InMemoryDeletionStore;
  data: InMemoryCustomerDataStore;
  auth: InMemoryAuthDeletionPort;
  storage: InMemoryStorage;
  accessBlock: InMemoryAccessBlock;
  cache: InMemoryCache;
  ledger: InMemoryDeletionLedger;
  alerts: CollectingAlertSink;
  keys: CustomerKeyRing;
  loggerLines: string[];
  deps: DeletionRunnerDependencies;
};

function buildHarness(
  options: {
    backupRetentionDays?: number;
    versioning?: StorageVersioningStatus;
    seedDocuments?: boolean;
    seedExtraObject?: boolean;
    seedAuth?: boolean;
    seedGrant?: boolean;
  } = {},
): Harness {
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
  const logger = createSafeLogger({
    service: "worker-deletion-test",
    level: "debug",
    sink: { write: (line) => loggerLines.push(line) },
  });

  const documentObjects =
    options.seedDocuments === false
      ? []
      : [
          { bucket, objectPath: `customers/${customerId}/passport.pdf` },
          { bucket, objectPath: `customers/${customerId}/nested/2026/proof.pdf` },
        ];

  data.seed({
    customerId,
    tenantId,
    shopId,
    profileVersionCount: 1,
    profileFieldCount: 2,
    ...(options.seedGrant === false ? {} : { grantPurpose: "profile.read" as const }),
    documentObjects,
    authUserIds: options.seedAuth === false ? [] : [customerId],
  });
  data.setBuckets(customerId, [bucket]);
  storage.setVersioning(bucket, options.versioning ?? "disabled");

  for (const object of documentObjects) {
    storage.seedObject(object.bucket, object.objectPath);
  }

  if (options.seedExtraObject !== false) {
    storage.seedObject(bucket, `customers/${customerId}/nested/deeper/extra.pdf`);
    storage.seedObject(bucket, `customers/${otherCustomerId}/keep.pdf`);
  }

  if (options.seedAuth !== false) {
    auth.seedUser(customerId);
  }

  cache.add(customerId, "profile:summary");
  cache.add(customerId, "application:list");

  const request: CustomerDeletionRequest = {
    requestId,
    customerId,
    initiatedBy: "customer",
    initiatingTenantId: tenantId,
    initiatingShopId: shopId,
    state: "requested",
    requestedAt,
    deadlineAt: "2026-12-20T10:00:00.000Z",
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

  void store.createRequest({
    request,
    job,
    steps,
    idempotencyKey: `customer-deletion:${customerId}`,
  });
  void ledger.record({
    customerId,
    requestId,
    requestedAt,
    deadlineAt: request.deadlineAt,
  });
  void keys.encrypt(customerId, "synthetic-profile-value");

  const deps: DeletionRunnerDependencies = {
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
    logger,
    clock,
    workerId: "deletion-worker-1",
    policy: {
      retry: { baseDelayMs: 1_000, maxDelayMs: 8_000 },
      maxAttempts: 3,
      leaseMs: 60_000,
      storagePrefix: (id) => `customers/${id}/`,
      backup: {
        dailyBackupRetentionDays: options.backupRetentionDays ?? 0,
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
    accessBlock,
    cache,
    ledger,
    alerts,
    keys,
    loggerLines,
    deps,
  };
}

async function run(harness: Harness) {
  return runNextDeletionJob(harness.deps);
}

describe("customer deletion runner", () => {
  it("revokes access, deletes auth/storage/database data, and verifies completion", async () => {
    const harness = buildHarness();

    const outcome = await run(harness);

    expect(outcome.status).toBe("completed");

    if (outcome.status !== "completed") {
      throw new Error("Expected completion.");
    }

    expect(outcome.deadlineBreached).toBe(false);
    expect(outcome.backupStatus).toBe("provider_expiry_unverified");
    expect((await harness.data.verifyNoCustomerData(customerId)).total).toBe(0);
    expect(await harness.auth.isUserAbsent(customerId)).toBe(true);
    expect(harness.storage.paths(bucket).some((path) => path.includes(customerId))).toBe(false);
    expect(harness.storage.paths(bucket)).toContain(`customers/${otherCustomerId}/keep.pdf`);
    expect(await harness.accessBlock.isBlocked(customerId)).toBe(true);
    expect(await harness.keys.hasCustomerKey(customerId)).toBe(false);
    expect(await harness.ledger.get(customerId)).toMatchObject({ state: "purged" });

    const tombstone = await harness.store.getTombstone(requestId);
    expect(tombstone).toBeDefined();
    expect(tombstone?.customerReferenceHash).toHaveLength(64);
    expect(tombstone && "customerId" in tombstone).toBe(false);

    const events = harness.store.auditEvents().map((event) => event.event);
    expect(events.indexOf("access_revoked")).toBeLessThan(
      events.indexOf("database_cleanup_completed"),
    );
    expect(events).toContain("storage_cleanup_completed");
    expect(events).toContain("deletion_completed");
    expect(harness.alerts.codes()).toContain("deletion.backup_expiry_unverified");
  });

  it("is idempotent for duplicate deletion requests", async () => {
    const harness = buildHarness();
    const secondRequestId = asDeletionRequestId("77777777-7777-4777-8777-777777777777");
    const result = await harness.store.createRequest({
      request: {
        requestId: secondRequestId,
        customerId,
        initiatedBy: "customer",
        state: "requested",
        requestedAt,
        deadlineAt: "2026-12-20T10:00:00.000Z",
        verificationStatus: "pending",
        backupStatus: "pending",
      },
      job: {
        jobId: asDeletionJobId("88888888-8888-4888-8888-888888888888"),
        requestId: secondRequestId,
        customerId,
        state: "requested",
        attempt: 1,
        maxAttempts: 3,
        nextAttemptAt: requestedAt,
        createdAt: requestedAt,
        updatedAt: requestedAt,
      },
      steps: DELETION_STEP_ORDER.map((step) => ({
        requestId: secondRequestId,
        step,
        status: "pending",
        attempt: 1,
        updatedAt: requestedAt,
      })),
      idempotencyKey: `customer-deletion:${customerId}`,
    });

    expect(result.created).toBe(false);
    expect(result.request.requestId).toBe(requestId);
  });

  it("revokes shop access even when auth deletion fails", async () => {
    const harness = buildHarness();
    harness.auth.failNextDeletes(1);

    const outcome = await run(harness);

    expect(outcome.status).toBe("retry_scheduled");
    expect(harness.data.getSeededCustomer(customerId)?.grantPurpose).toBeUndefined();
    expect(await harness.store.getRequest(requestId)).toMatchObject({ state: "access_revoked" });
    expect(await harness.auth.isUserAbsent(customerId)).toBe(false);
  });

  it("retries a partial storage failure and deletes only the failed object on retry", async () => {
    const harness = buildHarness();
    const failedPath = `customers/${customerId}/nested/2026/proof.pdf`;
    harness.storage.failPath(failedPath);

    const first = await run(harness);

    expect(first.status).toBe("retry_scheduled");
    expect(await harness.storage.exists({ bucket, path: failedPath })).toBe(true);

    const callsAfterFirst = harness.storage.removeCalls.length;
    harness.storage.clearFailures();
    harness.clock.advanceMs(2_000);

    const second = await run(harness);

    expect(second.status).toBe("completed");
    expect(await harness.storage.exists({ bucket, path: failedPath })).toBe(false);

    const retryCalls = harness.storage.removeCalls.slice(callsAfterFirst);
    expect(retryCalls).toHaveLength(1);
    expect(retryCalls[0]?.paths).toEqual([failedPath]);
  });

  it("removes nested folders and leaves other customers untouched", async () => {
    const harness = buildHarness();

    await run(harness);

    const remaining = harness.storage.paths(bucket);
    expect(remaining).toEqual([`customers/${otherCustomerId}/keep.pdf`]);
    expect(harness.storage.removeCalls.some((call) => call.paths.length > 0)).toBe(true);
  });

  it("recovers after a worker restart", async () => {
    const harness = buildHarness();
    harness.auth.failNextDeletes(1);

    expect((await run(harness)).status).toBe("retry_scheduled");
    harness.clock.advanceMs(2_000);
    harness.storage.setVersioning(bucket, "disabled");

    const restarted: Harness = {
      ...harness,
      deps: {
        ...harness.deps,
        workerId: "deletion-worker-2",
      },
    };
    const outcome = await runNextDeletionJob(restarted.deps);

    expect(outcome.status).toBe("completed");
  });

  it("does not complete while auth deletion continues to fail", async () => {
    const harness = buildHarness();
    harness.auth.failNextDeletes(10);

    for (const delay of [0, 2_000, 4_000]) {
      harness.clock.advanceMs(delay);
      const outcome = await run(harness);
      expect(outcome.status).not.toBe("completed");
    }

    expect(await harness.store.getTombstone(requestId)).toBeUndefined();
    expect(await harness.ledger.get(customerId)).toMatchObject({ state: "recorded" });
    expect(harness.alerts.codes()).toContain("deletion.requires_attention");
  });

  it("detects deadline breaches and records them without claiming compliance", async () => {
    const harness = buildHarness();
    harness.auth.failNextDeletes(1);
    harness.clock.advanceMs(8 * 24 * 60 * 60 * 1000);

    const first = await run(harness);

    expect(first.status).toBe("retry_scheduled");
    expect(harness.alerts.codes()).toContain("deletion.deadline_breached");
    expect((await harness.store.getRequest(requestId))?.deadlineBreachedAt).toBeDefined();

    harness.clock.advanceMs(2_000);
    const second = await run(harness);

    expect(second.status).toBe("completed");

    if (second.status !== "completed") {
      throw new Error("Expected completion.");
    }

    expect(second.deadlineBreached).toBe(true);
    expect((await harness.store.getTombstone(requestId))?.deadlineBreached).toBe(true);
  });

  it("does not complete when backup retention exceeds the seven-day deadline", async () => {
    const harness = buildHarness({ backupRetentionDays: 14, seedDocuments: false });

    const outcome = await run(harness);

    expect(outcome.status).toBe("requires_attention");
    expect(await harness.store.getTombstone(requestId)).toBeUndefined();
    expect(await harness.ledger.get(customerId)).toMatchObject({ state: "recorded" });
    expect(harness.alerts.codes()).toContain("deletion.backup_deletion_not_guaranteed");
  });

  it("does not complete when storage versioning could retain object versions", async () => {
    const harness = buildHarness({
      versioning: "enabled",
      seedDocuments: false,
      seedExtraObject: false,
    });

    const outcome = await run(harness);

    expect(outcome.status).toBe("requires_attention");
    expect(harness.alerts.codes()).toContain("deletion.backup_deletion_not_guaranteed");
    expect(await harness.store.getTombstone(requestId)).toBeUndefined();
  });

  it("waits for managed backup expiry instead of completing early", async () => {
    const harness = buildHarness({ backupRetentionDays: 7, seedDocuments: false });

    const outcome = await run(harness);

    expect(outcome.status).toBe("retry_scheduled");

    if (outcome.status !== "retry_scheduled") {
      throw new Error("Expected a retry schedule.");
    }

    expect(outcome.nextAttemptAt).toBe("2026-12-20T10:00:00.000Z");
    expect(await harness.store.getRequest(requestId)).toMatchObject({
      state: "backup_expiration_pending",
    });
    expect(await harness.store.getTombstone(requestId)).toBeUndefined();
  });

  it("allows only one worker to lease a deletion job at a time", async () => {
    const harness = buildHarness();
    harness.auth.failNextDeletes(1);

    const first = await run(harness);
    const second = await runNextDeletionJob({ ...harness.deps, workerId: "deletion-worker-2" });

    expect(first.status).toBe("retry_scheduled");
    expect(second.status).toBe("idle");
  });

  it("does not leak customer identifiers, storage paths, or content into logs", async () => {
    const harness = buildHarness();

    await run(harness);

    const output = harness.loggerLines.join("\n");
    expect(output.length).toBeGreaterThan(0);
    expect(output).not.toContain(customerId);
    expect(output).not.toContain(`customers/${customerId}`);
    expect(output).not.toContain("synthetic-profile-value");
    expect(output).not.toContain("passport.pdf");
  });

  it("keeps completion when only the post-finalize duplicate audit fails", async () => {
    const harness = buildHarness();
    const failingStore = Object.assign(
      Object.create(Object.getPrototypeOf(harness.store)),
      harness.store,
      {
        recordAudit: async (event: { event: string }) => {
          if (event.event === "deletion_completed") {
            throw new Error("audit store unavailable");
          }

          return harness.store.recordAudit(event as never);
        },
      },
    ) as typeof harness.store;

    const outcome = await runNextDeletionJob({
      ...harness.deps,
      store: failingStore,
    });

    expect(outcome.status).toBe("completed");
    expect(await harness.store.getTombstone(requestId)).toBeDefined();
    expect(harness.alerts.codes()).toContain("deletion.audit_append_failed");
  });

  it("never marks completion when residual data remains", async () => {
    const harness = buildHarness();
    let verifyCalls = 0;
    const residualData: CustomerDataStore = {
      revokeShopAccess: (id) => harness.data.revokeShopAccess(id),
      listAuthUserIds: (id) => harness.data.listAuthUserIds(id),
      listStorageBuckets: (id) => harness.data.listStorageBuckets(id),
      listStorageTargets: (id) => harness.data.listStorageTargets(id),
      purgeCustomerData: (id) => harness.data.purgeCustomerData(id),
      verifyNoCustomerData: async (): Promise<ResidualDataReport> => {
        verifyCalls += 1;

        if (verifyCalls === 1) {
          return {
            profileFields: 0,
            profileVersions: 0,
            grants: 0,
            links: 0,
            identities: 0,
            documents: 0,
            total: 0,
          };
        }

        return {
          profileFields: 1,
          profileVersions: 1,
          grants: 0,
          links: 0,
          identities: 0,
          documents: 0,
          total: 2,
        };
      },
    };
    const outcome = await runNextDeletionJob({
      ...harness.deps,
      customerData: residualData,
    });

    expect(outcome.status).toBe("requires_attention");
    expect(await harness.store.getTombstone(requestId)).toBeUndefined();
    expect(harness.alerts.codes()).toContain("deletion.verification_failed");
  });
});
