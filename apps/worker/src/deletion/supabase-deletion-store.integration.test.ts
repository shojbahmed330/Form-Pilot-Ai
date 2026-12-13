import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DELETION_STEP_ORDER,
  computeDeletionDeadline,
  type CustomerDeletionJob,
  type CustomerDeletionRequest,
  type CustomerDeletionStep,
} from "@formpilot/shared/customer-deletion";
import { asCustomerId, asDeletionJobId, asDeletionRequestId } from "@formpilot/shared/domain-ids";
import { DeletionStoreError, SupabaseDeletionStore } from "./supabase-deletion-store.js";

const localUrl = process.env.SUPABASE_LOCAL_URL;
const serviceRoleKey = process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY;
const canRunLocal = Boolean(localUrl && serviceRoleKey);

describe.skipIf(!canRunLocal)("local Supabase deletion store integration", () => {
  const baseUrl = localUrl ?? "";
  const serviceKey = serviceRoleKey ?? "";

  function headers(): Headers {
    const value = new Headers();
    value.set("apikey", serviceKey);
    value.set("Authorization", `Bearer ${serviceKey}`);
    return value;
  }

  async function cleanup(requestId: string): Promise<void> {
    await fetch(`${baseUrl}/rest/v1/customer_deletion_audit?request_id=eq.${requestId}`, {
      method: "DELETE",
      headers: headers(),
    });
    await fetch(`${baseUrl}/rest/v1/customer_deletion_requests?id=eq.${requestId}`, {
      method: "DELETE",
      headers: headers(),
    });
  }

  it("persists requests, leases, steps, targets, audit, and tombstones", async () => {
    const requestId = asDeletionRequestId(randomUUID());
    const jobId = asDeletionJobId(randomUUID());
    const customerId = asCustomerId(randomUUID());
    const requestedAt = new Date().toISOString();
    const deadlineAt = computeDeletionDeadline(requestedAt);
    const request: CustomerDeletionRequest = {
      requestId,
      customerId,
      initiatedBy: "customer",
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

    const store = new SupabaseDeletionStore({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });

    try {
      const created = await store.createRequest({
        request,
        job,
        steps,
        idempotencyKey: `deletion-it:${customerId}`,
      });
      expect(created.created).toBe(true);
      expect(created.request.requestId).toBe(requestId);

      const duplicate = await store.createRequest({
        request: {
          ...request,
          requestId: asDeletionRequestId(randomUUID()),
        },
        job: {
          ...job,
          jobId: asDeletionJobId(randomUUID()),
          requestId: asDeletionRequestId(randomUUID()),
        },
        steps,
        idempotencyKey: `deletion-it-duplicate:${customerId}`,
      });
      expect(duplicate.created).toBe(false);
      expect(duplicate.request.requestId).toBe(requestId);

      expect(await store.findRequestByCustomer(customerId)).toMatchObject({ requestId });

      const claimed = await store.claimNextJob({
        workerId: "deletion-it-worker",
        now: new Date(),
        leaseMs: 60_000,
      });
      expect(claimed?.requestId).toBe(requestId);
      expect(claimed?.jobId).toBe(jobId);

      expect(
        await store.renewJobLease({
          jobId,
          workerId: "deletion-it-worker",
          now: new Date(),
          leaseMs: 60_000,
        }),
      ).toBe(true);

      const step = await store.setStep(requestId, "access_revocation", {
        status: "completed",
        attempt: 1,
      });
      expect(step.status).toBe("completed");
      expect((await store.getSteps(requestId)).length).toBe(6);

      const targets = await store.upsertStorageTargets(requestId, [
        { bucket: "deletion-it-bucket", objectPath: "customers/a.pdf" },
        { bucket: "deletion-it-bucket", objectPath: "customers/b.pdf" },
      ]);
      expect(targets).toHaveLength(2);

      const firstTarget = targets[0];

      if (firstTarget === undefined) {
        throw new Error("Expected a storage target.");
      }

      const secondTarget = targets[1];

      if (secondTarget === undefined) {
        throw new Error("Expected a second storage target.");
      }

      await store.markStorageTarget({
        targetId: firstTarget.targetId,
        status: "deleted",
        attempt: 1,
      });
      await store.markStorageTarget({
        targetId: secondTarget.targetId,
        status: "deleted",
        attempt: 1,
      });
      expect(await store.listStorageTargets(requestId, ["deleted"])).toHaveLength(2);

      await store.recordAudit({
        requestId,
        customerReferenceHash: "a".repeat(64),
        event: "deletion_it_audit",
        occurredAt: new Date().toISOString(),
      });

      const updated = await store.updateRequest(requestId, {
        state: "access_revoked",
      });
      expect(updated.state).toBe("access_revoked");

      await store.releaseJob({
        jobId,
        workerId: "deletion-it-worker",
        now: new Date(),
        attempt: 1,
        nextAttemptAt: new Date().toISOString(),
        state: "access_revoked",
      });

      expect((await store.getJob(requestId))?.state).toBe("access_revoked");
      expect((await store.listActiveRequests()).some((item) => item.requestId === requestId)).toBe(
        true,
      );

      await store.updateRequest(requestId, { state: "processing" });
      await store.updateRequest(requestId, { state: "storage_cleanup_pending" });
      await store.updateRequest(requestId, { state: "database_cleanup_pending" });
      await store.updateRequest(requestId, {
        state: "verification_pending",
        verificationStatus: "verified",
      });

      const tombstone = await store.finalizeRequest({
        requestId,
        completedAt: new Date().toISOString(),
        customerReferenceHash: "a".repeat(64),
        verificationStatus: "verified",
        backupStatus: "provider_expiry_unverified",
        deadlineBreached: false,
      });
      expect(tombstone.customerReferenceHash).toHaveLength(64);
      expect(await store.getTombstone(requestId)).toMatchObject({
        requestId,
        backupStatus: "provider_expiry_unverified",
      });
      expect(await store.getJob(requestId)).toBeUndefined();
      expect(await store.findRequestByCustomer(customerId)).toBeUndefined();

      const reinstalled = await store.reinstallDeletionBlock({
        customerId,
        requestId: asDeletionRequestId(randomUUID()),
        requestedAt,
        deadlineAt,
        idempotencyKey: `restore:${customerId}`,
      });
      expect(reinstalled.created).toBe(true);
    } finally {
      await cleanup(requestId);

      const reinstalledRows = await fetch(
        `${baseUrl}/rest/v1/customer_deletion_requests?customer_id=eq.${customerId}&select=id`,
        { headers: headers() },
      );

      if (reinstalledRows.ok) {
        const rows = (await reinstalledRows.json()) as Array<{ id: string }>;

        for (const row of rows) {
          await cleanup(row.id);
        }
      }
    }
  }, 60_000);

  it("refuses finalization before verification or with pending storage cleanup", async () => {
    const requestId = asDeletionRequestId(randomUUID());
    const jobId = asDeletionJobId(randomUUID());
    const customerId = asCustomerId(randomUUID());
    const requestedAt = new Date().toISOString();
    const deadlineAt = computeDeletionDeadline(requestedAt);
    const request: CustomerDeletionRequest = {
      requestId,
      customerId,
      initiatedBy: "customer",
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
    const store = new SupabaseDeletionStore({
      url: baseUrl,
      serviceRoleKey: serviceKey,
    });
    const finalize = () =>
      store.finalizeRequest({
        requestId,
        completedAt: new Date().toISOString(),
        customerReferenceHash: "b".repeat(64),
        verificationStatus: "verified",
        backupStatus: "provider_expiry_unverified",
        deadlineBreached: false,
      });

    try {
      await store.createRequest({
        request,
        job,
        steps,
        idempotencyKey: `finalize-guard:${customerId}`,
      });

      await expect(finalize()).rejects.toBeInstanceOf(DeletionStoreError);

      await store.updateRequest(requestId, { state: "access_revoked" });
      await store.updateRequest(requestId, { state: "processing" });
      await store.updateRequest(requestId, { state: "storage_cleanup_pending" });
      await store.updateRequest(requestId, { state: "database_cleanup_pending" });
      await store.updateRequest(requestId, {
        state: "verification_pending",
        verificationStatus: "verified",
      });

      const targets = await store.upsertStorageTargets(requestId, [
        { bucket: "finalize-guard", objectPath: "customers/a.pdf" },
      ]);
      const target = targets[0];

      if (target === undefined) {
        throw new Error("Expected a storage target.");
      }

      await expect(finalize()).rejects.toBeInstanceOf(DeletionStoreError);

      await store.markStorageTarget({
        targetId: target.targetId,
        status: "deleted",
        attempt: 1,
      });
      await expect(finalize()).resolves.toMatchObject({
        requestId,
        customerReferenceHash: "b".repeat(64),
      });
    } finally {
      await cleanup(requestId);
    }
  }, 60_000);
});
