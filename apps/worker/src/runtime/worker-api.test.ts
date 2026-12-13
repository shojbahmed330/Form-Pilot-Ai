import { describe, expect, it } from "vitest";
import { createMockWorkerApiClient } from "../testing/mock-worker-api";

describe("mock worker API boundary", () => {
  it("provides safe mock claim, heartbeat, completion, failure, and cancellation", async () => {
    const client = createMockWorkerApiClient();
    const worker = {
      workerId: "worker-ai-1",
      pool: "ai" as const,
      instanceId: "instance-1",
      version: "0.1.0",
    };

    expect(await client.claim(worker)).toBeNull();
    expect(
      await client.heartbeat({
        leaseId: "lease-1",
        jobId: "job-1",
        workerId: worker.workerId,
        instanceId: worker.instanceId,
        attempt: 1,
        expiresAt: "2026-12-13T00:00:00.000Z",
      }),
    ).toMatchObject({ leaseId: "lease-1" });
    await expect(
      client.complete({
        leaseId: "lease-1",
        jobId: "job-1",
        workerId: worker.workerId,
        instanceId: worker.instanceId,
        attempt: 1,
        expiresAt: "2026-12-13T00:00:00.000Z",
      }),
    ).resolves.toBeUndefined();
    await expect(
      client.fail(
        {
          leaseId: "lease-1",
          jobId: "job-1",
          workerId: worker.workerId,
          instanceId: worker.instanceId,
          attempt: 1,
          expiresAt: "2026-12-13T00:00:00.000Z",
        },
        "mock failure",
      ),
    ).resolves.toBeUndefined();
    await expect(
      client.cancel({
        leaseId: "lease-1",
        jobId: "job-1",
        workerId: worker.workerId,
        instanceId: worker.instanceId,
        attempt: 1,
        expiresAt: "2026-12-13T00:00:00.000Z",
      }),
    ).resolves.toBeUndefined();
  });
});
